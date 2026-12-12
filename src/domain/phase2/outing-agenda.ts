import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { isForecastDate } from "./forecast-trial";
import { uuidSchema } from "./mobile-payment";

export const agendaIntent = z.enum(["evening", "lunch", "weekend"]);
export const agendaDay = z.string().refine(isForecastDate);
const calendarKey = z.string().regex(/^[0-9a-f]{64}$/u);
const instant = z.iso.datetime();
export const agendaDuration = z.number().int().min(30).max(360).multipleOf(15);
export const placeLink = z.url({ protocol: /^https$/u }).max(1500).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password;
});

export const agendaLinkSchema = z.object({ calendar: calendarKey, start: instant, end: instant,
  command: uuidSchema, status: z.enum(["pending", "synced"]), cancelled: z.boolean(),
  lease: instant.optional(), eventUrl: z.url({ protocol: /^https$/u }).refine(value => {
    const url = new URL(value);
    return url.origin === "https://calendar.google.com" || url.origin === "https://www.google.com" && url.pathname.startsWith("/calendar/");
  }).optional(),
  paymentMonths: z.array(z.string().regex(/^\d{4}-\d{2}$/u)).max(25),
});
export type AgendaLink = z.infer<typeof agendaLinkSchema>;
export const agendaPreferencesSchema = z.object({ busy: z.array(calendarKey).max(10),
  intent: agendaIntent, duration: agendaDuration, weekendDay: z.enum(["any", "saturday", "sunday"]) });
export type AgendaPreferences = z.infer<typeof agendaPreferencesSchema>;
export const agendaDefaults: AgendaPreferences = { busy: [], intent: "evening", duration: 120, weekendDay: "any" };

const cardCommand = { card: uuidSchema };
const booking = { ...cardCommand, date: agendaDay, time: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/u),
  duration: agendaDuration, calendar: calendarKey, place: z.string().trim().min(1).max(120).optional() };
export const agendaActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preferences"), preferences: agendaPreferencesSchema }),
  z.object({ action: z.literal("disconnect") }),
  z.object({ action: z.literal("slots"), ...cardCommand, from: agendaDay, to: agendaDay, intent: agendaIntent,
    duration: agendaDuration, calendars: z.array(calendarKey).min(1).max(10), destination: calendarKey.optional(),
    weekendDay: agendaPreferencesSchema.shape.weekendDay.default("any") }),
  z.object({ action: z.literal("preview"), ...booking }),
  z.object({ action: z.literal("preview-cancel"), ...cardCommand }),
  z.object({ action: z.literal("save"), ...booking, command: uuidSchema, confirmation: z.string().length(64) }),
  z.object({ action: z.literal("cancel"), ...cardCommand, command: uuidSchema, confirmation: z.string().length(64) }),
  z.object({ action: z.literal("retry"), ...cardCommand }),
]);
export type AgendaAction = z.infer<typeof agendaActionSchema>;

export const agendaDate = (value: string, zone: string) => Temporal.Instant.from(value).toZonedDateTimeISO(zone).toPlainDate().toString();
export function agendaTimes(date: string, time: string, duration: number, zone: string) {
  const local = Temporal.PlainDateTime.from(`${date}T${time}`);
  const start = local.toZonedDateTime(zone, { disambiguation: "reject" }).toInstant();
  return { start: start.toString(), end: start.add({ minutes: duration }).toString() };
}

export type BusyInterval = { start: string; end: string };
export function suggestAgendaSlots(input: { from: string; to: string; duration: number; intent: z.infer<typeof agendaIntent>;
  weekendDay: AgendaPreferences["weekendDay"]; zone: string; now: string; busy: readonly BusyInterval[] }) {
  const to = Temporal.PlainDate.from(input.to), from = Temporal.PlainDate.from(input.from);
  if (Temporal.PlainDate.compare(to, from) < 0 || from.until(to).days > 31) throw new RangeError("AGENDA_RANGE_INVALID");
  const busy = input.busy.map(row => [Date.parse(row.start), Date.parse(row.end)]);
  const now = Date.parse(input.now);
  const slots = [];
  for (let day = from; Temporal.PlainDate.compare(day, to) <= 0 && slots.length < 4; day = day.add({ days: 1 })) {
    if (input.intent === "weekend" && (day.dayOfWeek < 6 || input.weekendDay === "saturday" && day.dayOfWeek !== 6
      || input.weekendDay === "sunday" && day.dayOfWeek !== 7)) continue;
    const [opening, closing] = input.intent === "evening" ? [18 * 60, 24 * 60] : input.intent === "lunch" ? [11 * 60 + 30, 15 * 60] : [11 * 60, 22 * 60];
    for (let minute = opening; minute + input.duration <= closing; minute += 30) {
      const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      const slot = agendaTimes(day.toString(), time, input.duration, input.zone);
      const start = Date.parse(slot.start), end = Date.parse(slot.end);
      if (start < now || busy.some(([a, b]) => start < b! && end > a!)) continue;
      slots.push({ ...slot, date: day.toString(), time });
      break;
    }
  }
  return slots;
}
