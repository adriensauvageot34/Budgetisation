import "server-only";
import { getPlannedExpenseDateRange } from "@/domain/phase2/planned-dates";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { reconstructedId } from "@/domain/phase2/planner/realized-month-entry";
import type { PlannedExpenseCard } from "@/app/mois-a-venir/planned-expenses-projection";
import type { ForecastPlanContext } from "./forecast-plan-contexts";
import type { RealizedBoard } from "./planner/realized-month";
import { total } from "./forecast-budget-presentation";
import { detailedRealizedCards } from "@/app/mois-a-venir/composer/realized-card-view";
import { goalPostForCard, matchesLeisureSubcategory } from "./month-goals";
import { RESTAURANT_SUBCATEGORIES, TOBACCO_SUBCATEGORIES } from "./month-reference";
import type { MonthGoalPost } from "@/domain/phase2/month-goal-tracking";

export const cardLanes = ["incomplete", "ready", "overdue", "human", "evidence", "lost"] as const;
export type CardLane = typeof cardLanes[number];
type Missing = "Date" | "Lieu" | "Prix";
type Proof = "Banque" | "GPS" | "Achat rapproché";
export type TrackedCard = Readonly<{
  id: string; label: string; date: string | null; amount: string | null; lane: CardLane;
  missing: readonly Missing[]; proof?: Proof; href?: string; goalPost?: MonthGoalPost;
  agenda?: "open" | "pending";
  triage?: { version: string; candidates: readonly { key: string; label: string; date: string; amount: string }[] };
}>;

const lost = (status?: string) => /^(?:annul[ée]e?|non r[ée]alis[ée]e?|perdue?|cancelled)$/iu.test(status ?? "");

function tracked(card: Omit<TrackedCard, "lane" | "missing">, cutoff: string,
  options: { cancelled?: boolean; human?: boolean; missingPlace?: boolean; missingPrice?: boolean; endDate?: string | null }) {
  const missing: Missing[] = [];
  if (!card.date) missing.push("Date");
  if (options.missingPlace) missing.push("Lieu");
  if (card.amount === null || options.missingPrice) missing.push("Prix");
  const deadline = options.endDate ?? card.date;
  const lane: CardLane = options.cancelled ? "lost" : card.proof ? "evidence" : options.human ? "human"
    : deadline && deadline < cutoff ? "overdue" : missing.length ? "incomplete" : "ready";
  return { ...card, lane, missing } satisfies TrackedCard;
}

export function trackPlannedCards(month: string, cutoff: string, expenses: readonly PlannedExpenseCard[], roots: readonly ForecastPlanContext[]) {
  const base = `/mois-a-venir/composer?month=${month}&view=edition&carte=`;
  return [
    ...expenses.map(card => {
      const { startDate, endDate } = getPlannedExpenseDateRange(card);
      const agenda = card.context.agenda?.status === "pending" ? "pending" : card.context.agenda ||
        ["outing", "activity", "food"].includes(card.familyKey) && !card.context.route && !card.context.project && !card.context.mobilePayment?.origin
          && !card.context.cancelledAt && card.status === "PLANNED" && !card.observedMatch ? "open" : undefined;
      return tracked({ id: card.id, label: card.title, date: startDate, amount: card.grossCost, href: base + encodeURIComponent(card.id), goalPost: goalPostForCard(card), agenda,
        proof: card.observedMatch ? card.observedMatch.bankObserved ? "Banque" : "Achat rapproché" : undefined }, cutoff,
      { endDate, cancelled: !!card.context.cancelledAt, human: card.status === "DECLARED_REALIZED", missingPrice: !!card.context.project?.unpricedComponents?.length,
        missingPlace: (card.context.purchaseMode === "IN_STORE" || ["visit_trip", "night_out", "activity"].includes(card.familyKey))
          && !card.context.place && !card.context.route?.stops.length && !card.context.housePartyPlaceMode
          && !Object.keys(card.context.childLocalPlaceRefs ?? {}).length });
    }),
    ...roots.map(root => tracked({ id: root.id, label: root.label, date: root.date, amount: root.amount, goalPost: root.goalPost,
      href: base + encodeURIComponent(root.id) }, cutoff, { missingPlace: root.missingPlace, endDate: root.endDate })),
  ];
}

export function trackRealizedCards(board: RealizedBoard, cutoff: string, roots: readonly ForecastPlanContext[] = [], draftActive = false) {
  const base = `/mois-a-venir/composer?month=${board.month}`;
  const pastRoots = new Set<string>();
  const cards = board.cards.flatMap(detailedRealizedCards).flatMap(({ card, source }) => {
    if (card.section === "flows") return [];
    const rootId = reconstructedId(board.month, source.pilotSourceId ?? source.id);
    if (draftActive && (card.pilotStatus === "planned" || card.pilotStatus === "undated")) return [];
    if (card.pilotStatus && (card.pilotStatus === "pending" || card.pilotStatus === "confirmed")) pastRoots.add(rootId);
    const isPast = card.date !== undefined && card.date <= cutoff;
    const expense = card.payments.filter(payment => payment.flow === "expense");
    const bank = expense.some(payment => payment.date <= cutoff)
      || (card.relatedPayments ?? []).some(payment => payment.date <= cutoff && payment.component?.amount != null)
      || card.pilotStatus === "confirmed" && expense.length > 0;
    const gps = card.carTrip?.legs?.some(leg => leg.date <= cutoff);
    const proof: Proof | undefined = bank ? "Banque" : gps ? "GPS" : undefined;
    const date = card.date ?? expense.map(payment => payment.activityDate ?? payment.date).sort()[0] ?? null;
    const amount = expense.length ? total(...expense.map(payment => payment.amount.replace(/^-/u, ""))) : null;
    const goalPosts = new Set(expense.map(payment => {
      const label = payment.category ?? "";
      if (label === "Courses alimentaires") return "groceries";
      if (TOBACCO_SUBCATEGORIES.some(item => item === label)) return "tobacco-vape";
      if (RESTAURANT_SUBCATEGORIES.some(item => item === label) || matchesLeisureSubcategory(label)) return "leisure";
    }));
    return [tracked({ id: card.id, label: card.label, date: isForecastDate(date) ? date : null, amount,
      proof, href: base + "&carte=" + encodeURIComponent(card.id), goalPost: goalPosts.size === 1 ? [...goalPosts][0] : undefined }, cutoff, {
      cancelled: lost(card.eventStatus), endDate: card.endDate,
      human: isPast && card.eventStatus === "Confirmé",
      missingPlace: card.section === "events" && !card.places?.length && !card.carTrip,
    })];
  });
  return [...cards, ...trackPlannedCards(board.month, cutoff, [], roots.filter(root => !pastRoots.has(root.id)
    || root.date !== null && root.date > cutoff))];
}

export function summarizeCardTracking(cards: readonly TrackedCard[]) {
  const counts = Object.fromEntries(cardLanes.map(lane => [lane, 0])) as Record<CardLane, number>;
  for (const card of cards) counts[card.lane]++;
  return {
    future: counts.ready + counts.incomplete, overdue: counts.overdue, validated: counts.human + counts.evidence,
    unpriced: cards.filter(card => (card.lane === "incomplete" || card.lane === "overdue") && card.missing.includes("Prix")).length,
    humanAmount: total(...cards.filter(card => card.lane === "human").map(card => card.amount ?? "0.00"))!,
  };
}
export type CardTrackingSummary = ReturnType<typeof summarizeCardTracking>;
