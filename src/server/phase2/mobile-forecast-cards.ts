import "server-only";
import { prospectivePersonLabel } from "@/domain/phase2/planned-product";
import { getPlannedExpenseDateRange } from "@/domain/phase2/planned-dates";
import type { PlannedExpenseCard } from "./planned-expense-cards";
import type { ForecastPlanContext } from "./forecast-plan-contexts";
import type { MobileBudgetEntry } from "./mobile-budget-home";
import { goalPostForCard } from "./month-goals";
import { forecastStageForCategory } from "./forecast-budget-presentation";

type Person = { personId: string; displayName: string };
type Fields = Readonly<Record<string, unknown>>;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const record = (value: unknown): Fields => value && typeof value === "object" ? value as Fields : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const cents = (value: string | null) => value === null ? null : Math.round(Number(value) * 100);

// Only captions are sent to the phone, never the participant refs, addresses or route geometry.
export async function forecastCards(input: {
  cards: PlannedExpenseCard[]; plans: ForecastPlanContext[]; entries: readonly MobileBudgetEntry[];
  fields: ReadonlyMap<string, Fields>; people: readonly Person[]; today: string;
  month: string; timezone: string;
  places: () => Promise<readonly { placeId: string; name: string }[]>;
}) {
  const people = new Map(input.people.map(p => [p.personId, p.displayName]));
  const known = (ref: unknown) => record(ref).kind === "KNOWN";
  const needsPlaces = input.cards.some(({ context: c }) => known(c.place) || Object.values(c.childLocalPlaceRefs ?? {}).some(known))
    || input.plans.some(p => {
      const fields = input.fields.get(p.id);
      return [fields?.placeRef, fields?.destinationRef, fields?.establishmentRef, fields?.place].some(known);
    });
  const places = new Map((needsPlaces ? await input.places().catch(() => []) : []).map(p => [p.placeId, p.name]));
  const place = (ref: unknown) => {
    const row = record(ref);
    if (known(ref)) return places.get(text(row.placeId)) ?? "";
    return text(row.label) || text(row.name) || text(ref);
  };
  function participants(fields: Fields) {
    const names = new Set<string>();
    for (const id of [...list(fields.participantPersonIds), ...list(fields.travellingParticipantPersonIds)]) {
      const name = people.get(text(id));
      if (name) names.add(name);
    }
    for (const item of [...list(fields.participantRefs), fields.hostParticipates && fields.host,
      fields.visitedPersonParticipates && fields.personVisited]) {
      const ref = record(item);
      const name = ref.kind === "HOUSEHOLD_PERSON" ? people.get(text(ref.personId))
        : ref.kind === "CONTACT" ? prospectivePersonLabel({ kind: "CONTACT", contactKey: text(ref.contactKey) })
        : ref.kind === "TEXT" ? text(ref.label) : "";
      if (name) names.add(name);
    }
    const guests = Number(fields.additionalGuestCount);
    if (Number.isSafeInteger(guests) && guests > 0) names.add(guests + (guests === 1 ? " invité" : " invités"));
    return [...names];
  }
  const calendar = new Map(input.entries.map(row => [row.key, row]));
  const expenses = input.cards.flatMap(card => {
    const c = card.context;
    if (c.cancelledAt || c.noExpense || c.agenda?.cancelled) return [];
    const key = "card:" + card.id, entry = calendar.get(key);
    if (c.agenda && !entry && new Intl.DateTimeFormat("sv-SE", { timeZone: input.timezone,
      year: "numeric", month: "2-digit" }).format(new Date(c.agenda.start)) !== input.month) return [];
    const period = getPlannedExpenseDateRange(card);
    const posts = new Set<string>();
    for (const line of c.budgetFunding?.lines ?? []) if (line.post) posts.add(forecastStageForCategory(line.post));
    for (const item of card.costItems) {
      if (item.baselineKey) posts.add(forecastStageForCategory(item.baselineKey));
    }
    if (c.repair || card.subtypeKey === "automotive") posts.add("vehicle");
    if (c.savingsFunding) posts.add("savings");
    if (!posts.size) posts.add(goalPostForCard(card) ??
      (["household", "home_equipment"].includes(card.subtypeKey ?? "") ? "essential" : "leisure"));
    const locations = [place(c.place), c.restaurant?.restaurantName, c.restaurant?.city,
      ...Object.values(c.childLocalPlaceRefs ?? {}).map(place)].filter((label): label is string => !!label);
    const kind = entry?.kind ?? (card.familyKey === "food" ? "meal" : "purchase");
    return [{ key, id: card.id, title: card.title, kind, posts: [...posts], participants: participants(c),
      place: [...new Set(locations)].join(" · ") || (c.route?.stops ?? []).map(stop => stop.label).join(" → "),
      date: entry?.date ?? period.startDate, endDate: period.endDate, time: entry?.time ?? period.startTime,
      amount: card.observedMatch || (card.costItems.length && !c.project?.unpricedComponents?.length) ? cents(card.grossCost) : null,
      status: entry?.status ?? (card.observedMatch ? "confirmed" : card.status === "DECLARED_REALIZED" ? "declared"
        : card.needsRealityConfirmation ? "pending" : "planned"), paid: entry?.paid,
      illustration: c.repair ? "vehicle" : c.workMealMode ? "work-meal" : card.subtypeKey ?? card.familyKey }];
  });
  const plans = input.plans.map(card => {
    const fields = input.fields.get(card.id) ?? {};
    const key = "plan:" + card.id, entry = calendar.get(key);
    const post = forecastStageForCategory(card.goalPost ?? text(fields.budgetDomain));
    return { key, id: card.id, title: card.label, kind: entry?.kind ?? "outing",
      posts: [post || "leisure"], participants: participants(fields),
      place: place(fields.placeRef) || place(fields.destinationRef) || place(fields.establishmentRef) || place(fields.place)
        || text(fields.restaurantName) || text(fields.city),
      date: card.date, endDate: card.endDate, time: card.time, amount: cents(card.amount),
      status: entry?.status ?? ((card.endDate ?? card.date ?? "9999") < input.today ? "pending" : "planned"),
      illustration: card.presetKey ?? card.templateKey };
  });
  return [...expenses, ...plans].sort((a,b) => (a.date ?? "9999").localeCompare(b.date ?? "9999")
    || (a.time ?? "24:00").localeCompare(b.time ?? "24:00"));
}
