import "server-only";
import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agendaDate, agendaLinkSchema, agendaTimes, suggestAgendaSlots, type AgendaAction, type AgendaLink } from "@/domain/phase2/outing-agenda";
import { mobilePaymentState, originalTotal } from "@/domain/phase2/mobile-payment";
import type { PlannedExpenseDraft } from "@/domain/phase2/planned-contract";
import { agendaBudgetSlice, agendaPaymentMonths } from "./agenda-budget-slices";
import { agendaEventId, AgendaError, type AgendaConnection, type AgendaProvider } from "./google-agenda";
import { paymentLineId } from "./mobile-payment-reconciliation";
import { grossPlannedExpenseCost, requireExpense, writePlannedAgenda, type PlannedExpense } from "./planned-expenses";
import { presentBudgetJourney } from "./forecast-budget-presentation";
import { projectPlannedExpenseCards } from "./planned-expense-cards";
import type { allocationContext } from "./month-allocation-context";

type MonthScope = NonNullable<Awaited<ReturnType<typeof allocationContext>>["cardScope"]>;
type Context = { client: SupabaseClient; household: string; user: string; zone: string; origin: string; now: string;
  month: (month: string) => Promise<MonthScope>; connection: AgendaConnection | null; provider: () => Promise<AgendaProvider> };
type Booking = Extract<AgendaAction, { action: "preview" | "save" }>;
type Change = Booking | Extract<AgendaAction, { action: "preview-cancel" | "cancel" }>;
const conflict = (message = "Cette carte ou sa prévision a changé. Vérifie à nouveau l’impact.") => new AgendaError(message, 409);
const cents = (value: string | null) => value === null ? null : Math.round(Number(value) * 100);
const editing = new Set(["outing", "activity", "food"]);
const draft = (card: PlannedExpense): PlannedExpenseDraft => ({ familyKey: card.familyKey, subtypeKey: card.subtypeKey,
  title: card.title, plannedDate: card.plannedDate, costItems: card.costItems, context: card.context });
const activeLease = (agenda?: AgendaLink) => !!agenda?.lease && Date.parse(agenda.lease) > Date.now();
const canBook = (card: PlannedExpense) => editing.has(card.familyKey) && !card.context.realityLink && !card.context.noExpense
  && !card.context.route && !card.context.endDate && !card.context.visitTiming && !card.context.project && !card.context.savingsFunding
  && !card.context.mobilePayment?.origin && (card.status !== "DECLARED_REALIZED" || !!card.context.mobilePayment);

function show(card: PlannedExpense, zone: string) {
  const ledger = card.context.mobilePayment;
  const paid = ledger ? mobilePaymentState(ledger).paid : 0;
  const planned = ledger ? originalTotal(ledger) : cents(grossPlannedExpenseCost(card))!;
  const link = card.context.agenda;
  return { id: card.id, title: card.title, month: card.targetMonth, date: card.plannedDate, version: card.updatedAt,
    place: card.context.place?.kind === "TEXT" ? card.context.place.label : null, sharedPlaceLink: card.context.sharedPlaceLink,
    planned, paid, remaining: link?.cancelled ? 0 : ledger ? mobilePaymentState(ledger).remaining : planned,
    editable: canBook(card) && !card.context.cancelledAt && !link?.cancelled,
    agenda: link ? { calendar: link.calendar, start: link.start, end: link.end, date: agendaDate(link.start, zone),
      cancelled: link.cancelled, status: link.status, eventUrl: link.cancelled ? undefined : link.eventUrl } : null };
}
export const agendaCardView = show;
export const agendaHref = (card?: string) => "/agenda" + (card ? "?carte=" + encodeURIComponent(card) : "");
const validLink = (value?: string) => {
  const parsed = agendaLinkSchema.shape.eventUrl.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

export async function publishAgendaEvent(provider: AgendaProvider, calendarId: string, card: PlannedExpense, context: Pick<Context, "zone" | "origin">) {
  const agenda = card.context.agenda!;
  const id = agendaEventId(card.id);
  const existing = await provider.event(calendarId, id);
  if (![200, 404, 410].includes(existing.status)) throw conflict();
  const found = existing.status === 200 && existing.body?.status !== "cancelled" ? existing.body : null;
  if (found && found.extendedProperties?.private?.budgetCard !== card.id) throw conflict("Cet événement existe déjà avec une autre référence.");
  if (agenda.cancelled) {
    if (!found) return undefined;
    if (!found.etag) throw conflict();
    const deleted = await provider.remove(calendarId, id, found.etag);
    if (![204, 404, 410].includes(deleted.status)) throw conflict();
    return undefined;
  }
  const target = show(card, context.zone);
  const body = { summary: card.title, location: target.place ?? target.sharedPlaceLink,
    description: [context.origin + agendaHref(card.id), target.sharedPlaceLink].filter(Boolean).join("\n"),
    start: { dateTime: agenda.start, timeZone: context.zone }, end: { dateTime: agenda.end, timeZone: context.zone },
    extendedProperties: { private: { budgetCard: card.id } } };
  if (found) {
    if (Date.parse(found.start?.dateTime ?? "") === Date.parse(agenda.start) && Date.parse(found.end?.dateTime ?? "") === Date.parse(agenda.end)
      && found.summary === body.summary && found.description === body.description && found.location === body.location)
      return validLink(found.htmlLink);
    if (!found.etag) throw conflict();
    const updated = await provider.update(calendarId, id, body, found.etag);
    if (updated.status !== 200) throw conflict();
    return validLink(updated.body.htmlLink);
  }
  if (![404, 410].includes(existing.status)) throw conflict("L’événement a été annulé dans Google Agenda.");
  const created = await provider.create(calendarId, id, body);
  if (![200, 201].includes(created.status)) throw conflict("Vérifie l’événement existant puis relance la synchronisation.");
  return validLink(created.body.htmlLink);
}

function buildChange(card: PlannedExpense, action: Change, zone: string, command: string): PlannedExpense {
  const prior = card.context.agenda;
  const cancelling = action.action === "cancel" || action.action === "preview-cancel";
  if (!canBook(card) || card.context.cancelledAt || prior?.cancelled || activeLease(prior)) throw conflict();
  if (cancelling && !prior) throw conflict();
  if (!cancelling && prior && action.calendar !== prior.calendar) throw conflict("Conserve le calendrier où la sortie a été créée.");
  const slot = cancelling ? { start: prior!.start, end: prior!.end } : agendaTimes(action.date, action.time, action.duration, zone);
  const month = cancelling ? card.targetMonth : action.date.slice(0, 7);
  const paid = card.context.mobilePayment ? mobilePaymentState(card.context.mobilePayment).paid : 0;
  const retained = cancelling && paid ? card.costItems.filter(row => row.id !== paymentLineId("remaining", 0)) : card.costItems;
  const funding = card.context.budgetFunding;
  return { ...card, costItems: retained, targetMonth: month, plannedDate: cancelling ? card.plannedDate : action.date,
    status: cancelling && paid ? "DECLARED_REALIZED" : card.status,
    context: { ...card.context,
      ...(funding && (month !== card.targetMonth || cancelling) ? { budgetFunding: { ...funding, transfers: [],
        lines: funding.lines.filter(row => retained.some(item => item.id === row.id)) } } : {}),
      ...(cancelling && !paid ? { cancelledAt: new Date().toISOString() } : {}),
      ...(!cancelling && action.place ? { place: { kind: "TEXT" as const, label: action.place } } : {}),
      agenda: { ...slot, calendar: cancelling ? prior!.calendar : action.calendar, command, status: "pending", cancelled: cancelling,
        paymentMonths: agendaPaymentMonths(card.context.mobilePayment), eventUrl: prior?.eventUrl },
    } };
}

async function preview(context: Context, card: PlannedExpense, action: Change) {
  if ("date" in action && agendaDate(context.now, context.zone) > action.date) throw conflict("Choisis un créneau à venir.");
  if ("date" in action && Date.parse(agendaTimes(action.date, action.time, action.duration, context.zone).start) < Date.parse(context.now))
    throw conflict("Choisis un créneau à venir.");
  if ("calendar" in action && !context.connection?.calendars.some(calendar => calendar.key === action.calendar && calendar.writable))
    throw new AgendaError("Choisis un calendrier Google dans lequel tu peux écrire.", 422);
  const proposal = buildChange(card, action, context.zone, card.context.agenda?.command ?? card.id);
  const affected = [...new Set([card.targetMonth, proposal.targetMonth])];
  const scopes = await Promise.all(affected.map(context.month));
  const margins = affected.map((month, i) => {
    const scope = scopes[i]!;
    scope.assertIndependent(card.id);
    if (!card.context.mobilePayment && scope.evaluate().scenario.observationMatches.some(row => row.plannedExpenseId === card.id))
      throw conflict("Cette carte a déjà été rapprochée avec une dépense.");
    const slice = agendaBudgetSlice(proposal, month);
    const rows = [...scope.expenses.filter(row => row.id !== card.id), ...(slice && !slice.context.cancelledAt ? [slice] : [])];
    const measure = (expenses: readonly PlannedExpense[]) => {
      const { scenario, economicKnown } = scope.evaluate(scope.inputs, expenses);
      return economicKnown ? cents(presentBudgetJourney(scenario, scope.forecast.referencePlan,
        projectPlannedExpenseCards(expenses, scope.asOf, scenario.observationMatches)).amounts.margin) : null;
    };
    const before = measure(scope.expenses), after = measure(rows);
    return { month, before, after, effect: before === null || after === null ? null : after - before };
  });
  const { action: _kind, ...identity } = action;
  const commands = { ...identity, command: undefined, confirmation: undefined };
  const confirmation = createHash("sha256").update(JSON.stringify([context.user, card.updatedAt, commands, margins])).digest("hex");
  return { proposal, margins, confirmation, assertCurrent: () => Promise.all(scopes.map(scope => scope.assertCurrent())) };
}

export async function syncAgendaCard(context: Context, card: PlannedExpense) {
  const agenda = card.context.agenda;
  if (!agenda || agenda.status === "synced" || activeLease(agenda)) return show(card, context.zone);
  const calendar = context.connection?.calendars.find(row => row.key === agenda.calendar && row.writable);
  if (!calendar) return show(card, context.zone);
  const write = (base: PlannedExpense, link: AgendaLink) => writePlannedAgenda(context.client, base, context.user,
    { ...draft(base), context: { ...base.context, agenda: link } }, base.targetMonth, base.status);
  let running: PlannedExpense;
  try { running = await write(card, { ...agenda, lease: new Date(Date.now() + 45_000).toISOString() }); }
  catch { return show(await requireExpense(context.client, context.household, card.id), context.zone); }
  try {
    const eventUrl = await publishAgendaEvent(await context.provider(), calendar.id, running, context);
    return show(await write(running, { ...agenda, lease: undefined, status: "synced", eventUrl }), context.zone);
  } catch {
    try { return show(await write(running, { ...agenda, lease: undefined }), context.zone); }
    catch { return show(await requireExpense(context.client, context.household, card.id), context.zone); }
  }
}

export async function runAgendaAction(context: Context, action: Exclude<AgendaAction, { action: "preferences" | "disconnect" }>) {
  const card = await requireExpense(context.client, context.household, action.card);
  if (action.action === "retry") return { card: await syncAgendaCard(context, card) };
  if (action.action === "slots") {
    if (!canBook(card) || card.context.cancelledAt || card.context.agenda?.cancelled) throw conflict();
    const keys = [...new Set([...action.calendars, ...(action.destination ? [action.destination] : [])])];
    const calendars = keys.flatMap(key => context.connection?.calendars.filter(row => row.key === key) ?? []);
    if (calendars.length !== keys.length) throw new AgendaError("Sélectionne les calendriers autorisés.", 422);
    const end = Temporal.PlainDate.from(action.to).add({ days: 1 });
    if (Temporal.PlainDate.from(action.from).until(end).days > 32 || Temporal.PlainDate.compare(action.from, end) >= 0)
      throw new AgendaError("Cherche sur une période de 32 jours maximum.", 422);
    const startBoundary = agendaTimes(action.from, "00:00", 30, context.zone).start;
    const endBoundary = agendaTimes(end.toString(), "00:00", 30, context.zone).start;
    const provider = await context.provider();
    let consulted = calendars;
    let unavailableCalendars: string[] = [];
    const readBusy = (ids: string[]) => provider.busy(ids, startBoundary, endBoundary, context.zone);
    let busy: Awaited<ReturnType<typeof readBusy>>;
    try { busy = await readBusy(calendars.map(row => row.id)); }
    catch (error) {
      if (!(error instanceof AgendaError) || error.status !== 422 || calendars.length < 2) throw error;
      const individual = await Promise.allSettled(calendars.map(row => readBusy([row.id])));
      consulted = calendars.filter((_, index) => individual[index]?.status === "fulfilled");
      if (!consulted.length) throw error;
      unavailableCalendars = calendars.filter((_, index) => individual[index]?.status === "rejected").map(row => row.label);
      busy = individual.flatMap(result => result.status === "fulfilled" ? result.value : []);
    }
    return { slots: suggestAgendaSlots({ ...action, zone: context.zone, now: context.now, busy }), card: show(card, context.zone),
      calendars: consulted.map(({ key, label }) => ({ key, label })), unavailableCalendars };
  }
  if ("command" in action && card.context.agenda?.command === action.command) return { card: await syncAgendaCard(context, card) };
  const reading = await preview(context, card, action);
  if (action.action !== "save" && action.action !== "cancel") return { margins: reading.margins, confirmation: reading.confirmation,
    card: show(card, context.zone), date: reading.proposal.plannedDate };
  if (reading.confirmation !== action.confirmation) throw conflict();
  await reading.assertCurrent();
  const proposal = reading.proposal;
  const saved = await writePlannedAgenda(context.client, card, context.user, { ...draft(proposal), context: {
    ...proposal.context, agenda: { ...proposal.context.agenda!, command: action.command },
  } }, proposal.targetMonth, proposal.status);
  return { card: await syncAgendaCard(context, saved), margins: reading.margins };
}
