import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agendaDefaults, type AgendaPreferences, type BusyInterval } from "@/domain/phase2/outing-agenda";

const scopes = ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events"].map(name => `https://www.googleapis.com/auth/${name}`);
const googleRoot = "https://www.googleapis.com/calendar/v3";
const tokenUrl = "https://oauth2.googleapis.com/token";
const requestTimeout = 6500;
export const agendaCallback = "/api/agenda/google-callback";
export const calendarKey = (id: string) => createHash("sha256").update(id).digest("hex");
export const agendaEventId = (id: string) => "budget" + id.replaceAll("-", "");
export class AgendaError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const unavailable = () => new AgendaError("Google Agenda est momentanément indisponible.", 503);

export function googleAgendaConfig() {
  const { GOOGLE_AGENDA_CLIENT_ID: id, GOOGLE_AGENDA_CLIENT_SECRET: secret, GOOGLE_AGENDA_ORIGIN: origin,
    GOOGLE_AGENDA_ENCRYPTION_KEY: encryptionKey } = process.env;
  if (!id || !secret || !origin || !encryptionKey) return null;
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return null; }
  if (!(parsed.protocol === "https:" || parsed.protocol === "http:" && parsed.hostname === "localhost")
    || parsed.origin !== origin || !/^[0-9a-f]{64}$/iu.test(encryptionKey)) return null;
  return { id, secret, origin, key: Buffer.from(encryptionKey, "hex"), callback: origin + agendaCallback };
}
function config() {
  const value = googleAgendaConfig();
  if (!value) throw new AgendaError("La connexion Google Agenda reste à configurer.", 503);
  return value;
}

function seal(value: unknown, purpose: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", config().key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}
function unseal<T>(value: string, purpose: string): T {
  const bytes = Buffer.from(value, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", config().key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(purpose));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8")) as T;
}

export type GoogleCalendar = { id: string; key: string; label: string; writable: boolean; primary: boolean };
type Tokens = { refresh_token?: string; access_token?: string; scope?: string };
type Connection = { refresh: string; calendars: GoogleCalendar[]; preferences: AgendaPreferences };
export function agendaConnectionStore(client: SupabaseClient, user: string) {
  const table = () => client.from("phase2_google_agenda_connections");
  return {
    async read(): Promise<Connection | null> {
      const { data, error } = await table().select("encrypted_connection").eq("user_id", user).maybeSingle();
      if (error) throw error;
      return data ? unseal<Connection>(data.encrypted_connection, "google-agenda:" + user) : null;
    },
    async write(record: Connection) {
      const { error } = await table().upsert({ user_id: user, encrypted_connection: seal(record, "google-agenda:" + user),
        updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) throw error;
    },
    async disconnect() {
      const { error } = await table().delete().eq("user_id", user);
      if (error) throw error;
    },
  };
}
export function startGoogleConsent(user: string, returnTo: string) {
  const state = randomBytes(24).toString("base64url"), verifier = randomBytes(48).toString("base64url"), settings = config();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: settings.id, redirect_uri: settings.callback, response_type: "code", state,
    scope: scopes.join(" "), access_type: "offline", prompt: "consent", code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
  return { url, cookie: seal({ user, state, verifier, returnTo, expires: Date.now() + 10 * 60_000 }, "google-agenda-consent") };
}

async function tokens(params: Record<string, string>, transport: typeof fetch = fetch) {
  const { id, secret } = config();
  const result = await transport(tokenUrl, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(requestTimeout),
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }) }).catch(() => { throw unavailable(); });
  if (!result.ok) throw result.status >= 500 || result.status === 429 ? unavailable()
    : new AgendaError("Reconnecte Google Agenda pour renouveler l’autorisation.", 401);
  return await result.json() as Tokens;
}
export async function finishGoogleConsent(client: SupabaseClient, user: string, cookie: string, state: string, code: string) {
  const saved = unseal<{ user: string; state: string; verifier: string; returnTo: string; expires: number }>(cookie, "google-agenda-consent");
  if (saved.user !== user || saved.state !== state || saved.expires < Date.now()) throw new AgendaError("Cette autorisation a expiré.", 403);
  const response = await tokens({ code, grant_type: "authorization_code", code_verifier: saved.verifier, redirect_uri: config().callback });
  if (!response.refresh_token || !response.access_token || !scopes.every(scope => response.scope?.split(" ").includes(scope)))
    throw new AgendaError("Sélectionne les autorisations Agenda pour terminer la connexion.", 403);
  const remote = googleAgendaProvider(response.access_token);
  const calendars = await remote.calendars();
  const store = agendaConnectionStore(client, user);
  const previous = await store.read();
  await store.write({ refresh: response.refresh_token, calendars, preferences: previous?.preferences ?? agendaDefaults });
  return saved.returnTo;
}

export async function disconnectGoogleAgenda(store: ReturnType<typeof agendaConnectionStore>, record: Connection) {
  const result = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", cache: "no-store",
    signal: AbortSignal.timeout(requestTimeout), body: new URLSearchParams({ token: record.refresh }) }).catch(() => { throw unavailable(); });
  if (!result.ok && result.status !== 400) throw unavailable();
  await store.disconnect();
}

export type AgendaEvent = { id: string; htmlLink?: string; status?: string; etag?: string; summary?: string; location?: string; description?: string;
  extendedProperties?: { private?: Record<string, string> }; start?: { dateTime?: string }; end?: { dateTime?: string } };
type EventDraft = { summary: string; location?: string; description: string;
  start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string };
  extendedProperties: { private: { budgetCard: string } } };
export function googleAgendaProvider(access: string, transport: typeof fetch = fetch) {
  async function send<T>(path: string, method = "GET", body?: unknown, etag?: string): Promise<{ status: number; body: T }> {
    const result = await transport(googleRoot + path, { method, cache: "no-store", signal: AbortSignal.timeout(requestTimeout),
      headers: { Authorization: `Bearer ${access}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(etag ? { "If-Match": etag } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => { throw unavailable(); });
    if (!result.ok && ![404, 409, 410, 412].includes(result.status)) throw result.status >= 500 || result.status === 429 ? unavailable()
      : new AgendaError("Vérifie les autorisations de ce calendrier Google.", result.status);
    return { status: result.status, body: result.ok && result.status !== 204 ? await result.json() as T : undefined as T };
  }
  const events = (id: string) => `/calendars/${encodeURIComponent(id)}/events`;
  return {
    async calendars() {
      const calendars: GoogleCalendar[] = [];
      let nextPageToken: string | undefined;
      do {
        type Item = { id: string; summary: string; summaryOverride?: string; primary?: boolean; accessRole: string };
        const query = new URLSearchParams({ maxResults: "250", ...(nextPageToken ? { pageToken: nextPageToken } : {}) });
        const { body } = await send<{ items?: Item[]; nextPageToken?: string }>("/users/me/calendarList?" + query);
        if (!body) throw unavailable();
        calendars.push(...(body.items ?? []).map(row => ({ id: row.id, key: calendarKey(row.id),
          label: row.summaryOverride ?? row.summary, primary: !!row.primary, writable: ["owner", "writer"].includes(row.accessRole) })));
        nextPageToken = body.nextPageToken;
      } while (nextPageToken && calendars.length < 1000);
      return calendars;
    },
    async busy(ids: readonly string[], start: string, end: string, timeZone: string) {
      const { body } = await send<{ calendars: Record<string, { errors?: unknown[]; busy?: BusyInterval[] }> }>("/freeBusy", "POST",
        { timeMin: start, timeMax: end, timeZone, items: ids.map(id => ({ id })) });
      if (!body || ids.some(id => !body.calendars[id] || body.calendars[id]?.errors?.length))
        throw new AgendaError("Google n’a pas donné les disponibilités de tous les calendriers sélectionnés.", 422);
      return ids.flatMap(id => (body.calendars[id]?.busy ?? []).map(row => ({ ...row, calendar: id })));
    },
    async event(cal: string, id: string) { return send<AgendaEvent>(`${events(cal)}/${id}`); },
    async create(cal: string, id: string, event: EventDraft) { return send<AgendaEvent>(events(cal), "POST", { ...event, id }); },
    async update(cal: string, id: string, event: EventDraft, etag: string) { return send<AgendaEvent>(`${events(cal)}/${id}`, "PATCH", event, etag); },
    async remove(cal: string, id: string, etag: string) { return send(`${events(cal)}/${id}`, "DELETE", undefined, etag); },
  };
}

export async function connectToGoogleAgenda(connection: Connection) {
  const result = await tokens({ grant_type: "refresh_token", refresh_token: connection.refresh });
  if (!result.access_token) throw unavailable();
  return googleAgendaProvider(result.access_token);
}
export type AgendaProvider = ReturnType<typeof googleAgendaProvider>;
export type AgendaConnection = Connection;
