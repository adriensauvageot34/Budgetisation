import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, parseLocalDate, parseYearMonth } from "@/core/time";
import { isArchivedRealizedMonth, isImportedRealizedMonth, JULY_PILOT_DATE, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { getBootstrapContext } from "@/server/bootstrap/context";
import type { BootstrapHousehold } from "@/server/bootstrap/types";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readMonthInputs } from "@/server/phase2/month-inputs";
import { readPlannedExpenses } from "@/server/phase2/planned-expenses";
import { goalPostForCard } from "@/server/phase2/month-goals";
import { forecastPlanContexts } from "@/server/phase2/forecast-plan-contexts";
import { createPlanRepository } from "@/server/phase2/planner/repository";
import { assertRevisionEvidence } from "@/server/phase2/planner/revision-evidence";
import type { CompiledSemanticPlanV1 } from "@/domain/phase2/planner/compiler-contract";
import { readPlanningMonthForecast } from "@/server/phase2/month-planning-read";
import { projectFixedForecastSchedule } from "@/server/phase2/month-scenario";
import type { MonthSourceCache } from "@/server/phase2/month-source-cache";
import { planningDate } from "@/server/phase2/planning-date";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";
import { readRealizedCalendarSource, type RealizedCalendarSource } from "@/server/phase2/planner/realized-month";
import { archivedComposerCalendar } from "@/server/phase2/planner/realized-snapshots";
import { commerceBadgeImages } from "@/ui/media/commerce-illustrations";
import { composerCalendarArtwork } from "../../calendar-artwork";
import { calendarMetadata } from "../../calendar-metadata";
import { calendarDaySummary, calendarItemsOnDate, calendarRibbonWeeks, orderCalendarItems } from "../../calendar-presentation";
import { projectFixedCalendarItem, projectMonthCalendar, projectPlannedExpenseCards, type CalendarEntry, type CalendarItem } from "../../planned-expenses-projection";

type Bootstrap = Awaited<ReturnType<typeof getBootstrapContext>>;
type CalendarRead =
  | { mode: "realized"; context: Bootstrap; cache: MonthSourceCache }
  | { mode: "pilot"; context: Bootstrap; supabase: SupabaseClient }
  | { mode: "forecast"; household: BootstrapHousehold; supabase: SupabaseClient; cache: MonthSourceCache };
const categories = "/planned-visuals/commerce/categories";

export function observedCalendarItems(board: RealizedCalendarSource, pilot: boolean): CalendarItem[] {
  const imported = isImportedRealizedMonth(board.month);
  const first = `${board.month}-01`;
  const last = new Date(Date.UTC(Number(board.month.slice(0, 4)), Number(board.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return board.cards.flatMap(card => {
    if (card.section === "flows" || pilot && card.pilotStatus === "planned") return [];
    const link = realizedComposerHref(board.month, card.id);
    const participants = card.participant ? [card.participant] : card.work ? [card.work.name] : undefined;
    const status = pilot && card.pilotStatus !== "confirmed" ? "pending" : "confirmed";
    const payments: CalendarItem[] = status === "confirmed" ? card.payments.filter(payment => payment.flow === "expense").map(payment => ({
      key: payment.id,
      date: imported && payment.activityDate?.startsWith(board.month) ? payment.activityDate : payment.date,
      label: payment.label, amount: payment.amount.replace(/^-/, ""),
      artwork: composerCalendarArtwork({ label: payment.label, art: payment.art ?? card.art, badge: payment.badge, category: payment.category }),
      nature: card.section === "fixed" ? "CERTAIN_OUTFLOW" : "DECLARED_REALIZED", composerStatus: status,
      dateCertainty: "DECLARED", participants: payment.participant ? [payment.participant] : participants, composerHref: link,
    })) : [];
    const moments = card.occurrences?.length ? card.occurrences : (card.section === "events" || !payments.length) && (card.date || !card.payments.length)
      ? [{ id: card.id, label: card.label, date: card.date, endDate: card.endDate }] : [];
    const events: CalendarItem[] = moments.flatMap(moment => {
      if (moment.date && (moment.date > last || (moment.endDate ?? moment.date) < first)) return [];
      return [{
        key: `moment:${moment.id}`, label: moment.label, date: moment.date ?? null,
        endDate: pilot && moment.endDate && moment.endDate > JULY_PILOT_DATE ? JULY_PILOT_DATE : moment.endDate,
        amount: null, dateCertainty: moment.date ? "DECLARED" : "UNKNOWN",
        nature: "PLAN_MOMENT", composerStatus: pilot ? status : "observed",
        composerHref: link, participants, artwork: composerCalendarArtwork({ label: moment.label, art: card.art }),
      }];
    });
    return [...events, ...payments];
  });
}

async function julyItems({ context, supabase }: Extract<CalendarRead, { mode: "pilot" }>) {
  const { board: pilot, budget } = await readJulyPlanning(context, supabase);
  const items = observedCalendarItems(pilot, true);
  for (const charge of budget.fixedCalendar) if (charge.status === "planned") items.push({
    key: charge.id, label: charge.label, calendarLabel: calendarMetadata(charge.label).calendarLabel, amount: charge.amount, date: charge.date,
    nature: "CERTAIN_OUTFLOW", composerStatus: "planned", fixedState: "UPCOMING",
    dateCertainty: !charge.date ? "UNKNOWN" : budget.basis === "realized" ? "DECLARED" : "HISTORICAL_ESTIMATE",
    artwork: composerCalendarArtwork({ label: charge.label, art: charge.artwork, badge: charge.badge }),
  });
  for (const entry of budget.plannedCalendar) items.push({
    key: entry.id, label: entry.label, amount: entry.amount, date: entry.date, nature: "PLANNED_EXPENSE", composerStatus: "planned",
    dateCertainty: "DECLARED", artwork: composerCalendarArtwork({ label: entry.label, art: entry.artwork, category: entry.category }),
  });
  const plannedNames = new Set(budget.plannedCalendar.map(item => `${item.date}:${item.label}`));
  if (!budget.hasSavedDraft) for (const card of pilot.cards.filter(card => card.pilotStatus === "planned" && card.section === "events" && !card.payments.length)) {
    if (card.date && !plannedNames.has(`${card.date}:${card.label}`)) items.push({
      key: card.id, label: card.label, date: card.date, endDate: card.endDate, amount: null, nature: "PLANNED_EXPENSE",
      composerStatus: "planned", dateCertainty: "DECLARED",
      artwork: composerCalendarArtwork({ label: card.label, art: card.art }),
    });
  }
  return items;
}

async function fixedForecastItems({ household, supabase, cache }: Extract<CalendarRead, { mode: "forecast" }>, month: string): Promise<CalendarItem[]> {
  const { householdId, timezone } = household;
  const client = createCanonicalReadClient();
  // In the Composer timeline these months are forecasts, as viewed from the July pilot.
  const now = planningDate(timezone);
  const cutoff = month <= now.slice(0, 7) ? addDays(parseLocalDate(`${month}-01`), -1) : now;
  const [forecast, { inputs }, expenses, active] = await Promise.all([
    readPlanningMonthForecast(client, householdId, month, undefined, "reference", cache), readMonthInputs(supabase, householdId, month),
    readPlannedExpenses(supabase, householdId, month),
    month >= now.slice(0, 7) ? createPlanRepository(supabase).readActivePlan(householdId, month) : null,
  ]);
  const fixed = projectFixedForecastSchedule(forecast, inputs, cutoff).map(charge => {
    const item = projectFixedCalendarItem(charge);
    const label = item.label;
    const key = /google one/iu.test(label) ? "google-one" : item.brandKey;
    const badge = key && commerceBadgeImages({ identityKey: key })[0]?.src;
    const family = item.group === "Maison" ? "home" : item.group === "Télécom" ? "telecom"
      : item.group === "Assurances" ? "insurance" : item.group === "Banque" ? "bank" : "professional-services";
    return { ...item, composerStatus: "planned", artwork: { src: badge || `${categories}/${family}.webp`, kind: "badge" } } satisfies CalendarItem;
  });
  const cards = projectMonthCalendar([], projectPlannedExpenseCards(expenses, now));
  const revision = active?.activeRevision;
  const roots = revision && (() => {
    assertRevisionEvidence(revision);
    const compiled = revision.compiledManifest as unknown as Pick<CompiledSemanticPlanV1, "contexts" | "components">;
    return forecastPlanContexts({ compiled }, revision.semanticState).map(root => ({
      ...calendarMetadata(root.label), key: "plan-context-" + root.id, label: root.label, fullLabel: root.label,
      date: root.date, endDate: root.endDate ?? undefined, amount: root.amount, goalPost: root.goalPost,
      planContextId: root.id, nature: "PLAN_MOMENT", dateCertainty: root.date ? "DECLARED" : "UNKNOWN",
      composerStatus: root.date && root.date < now ? "pending" : "planned",
      composerHref: "/mois-a-venir/composer?" + new URLSearchParams({ month, view: "edition", carte: root.id }),
    } satisfies CalendarItem));
  })();
  return [...fixed, ...roots ?? [], ...[...cards.entries, ...cards.undated].flatMap(item => {
    const card = item.expense;
    if (!card) return [];
    const pending = card.needsRealityConfirmation || card.status === "DECLARED_REALIZED";
    return [{ ...item, goalPost: goalPostForCard(card), composerStatus: pending ? "pending" : "planned",
      amount: card.context.project?.unpricedComponents?.length ? null : item.amount,
      composerHref: "/mois-a-venir/composer?" + new URLSearchParams({ month, view: "edition", carte: card.id }) } satisfies CalendarItem];
  })];
}

async function realizedItems(input: Extract<CalendarRead, { mode: "realized" }>, month: string) {
  const target = parseYearMonth(month);
  const source = isArchivedRealizedMonth(month)
    ? (await archivedComposerCalendar(input.context, target, input.cache)).value
    : await readRealizedCalendarSource(input.context, target, input.cache);
  return observedCalendarItems(source, false);
}

export async function readComposerCalendar(input: CalendarRead, month: string) {
  const raw = input.mode === "forecast" ? await fixedForecastItems(input, month)
    : input.mode === "pilot" ? await julyItems(input)
      : await realizedItems(input, month);
  const entries = raw.filter((item): item is CalendarEntry => item.date !== null);
  const first = new Date(`${month}-01T12:00:00Z`);
  const weekday = (first.getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const ribbons = calendarRibbonWeeks(entries, month);
  const weeks = Array.from({ length: Math.ceil((weekday + last) / 7) }, (_, week) => {
    const days = Array.from({ length: 7 }, (_, column) => {
      const date = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1 - weekday + week * 7 + column)).toISOString().slice(0, 10);
      if (!date.startsWith(month)) return { date, items: [], total: null };
      const items = orderCalendarItems(calendarItemsOnDate(entries, date));
      const summary = calendarDaySummary(items, date);
      return { date, items, total: summary.exactCount + summary.estimatedCount ? summary.grossTotal : null };
    });
    return { days, ribbons: ribbons[week]?.segments.flatMap(segment => {
      const item = entries.find(entry => entry.key === segment.ribbonItemId);
      return item ? [{ ...segment, item }] : [];
    }) ?? [] };
  });
  return { weeks, undated: raw.filter(item => item.date === null) };
}
