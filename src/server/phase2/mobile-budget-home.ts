import "server-only";
import { mobilePaymentState } from "@/domain/phase2/mobile-payment";

import { getPlannedExpenseDateRange } from "@/domain/phase2/planned-dates";
import { addCalendarDays, type SourceCoverage } from "./forecast-opportunities";
import type { ForecastPlanContext } from "./forecast-plan-contexts";
import type { MonthEconomicPlan } from "./month-scenario";
import type { PlannedExpenseCard } from "./planned-expense-cards";
import { planningDate } from "./planning-date";
import { plannedBankCost } from "@/domain/phase2/planned-budget-funding";
import { plannedLineGross } from "@/domain/phase2/planned-money";

type Kind = "outing" | "meal" | "purchase" | "travel" | "charge";
type Status = "planned" | "pending" | "declared" | "confirmed";
export type MobileBudgetEntry = {
  key: string;
  id: string;
  month: string;
  title: string;
  kind: Kind;
  date: string;
  endDate?: string | null;
  time: string | null;
  amount: number | null;
  status: Status;
  estimatedDate: boolean;
  version: string | null;
  composer: boolean;
  payable?: boolean;
  paid?: number;
  atRisk?: boolean;
  initialBudget?: number;
  paymentVersion?: string;
  agenda?: boolean;
  agendaPending?: boolean;
  agendaLinked?: boolean;
  endsAt?: string;
  breakdown?: { id: string; label: string; share: number | null; bank: number; expected: number; post: string | null }[];
};

const cents = (value: string | null) => value === null ? null : Math.round(Number(value) * 100);
const fullCoverage = (source?: SourceCoverage) => source?.coverageStatus === "FULL" ? source.coverageThrough : null;

function cardKind(card: PlannedExpenseCard): Kind | null {
  switch (card.familyKey) {
    case "food": return card.subtypeKey === "groceries" ? null : "meal";
    case "outing":
    case "activity": return "outing";
    case "visit_trip": return "travel";
    case "purchase": return ["household", "home_equipment", "automotive"].includes(card.subtypeKey ?? "") ? null : "purchase";
    default: return null;
  }
}

export function projectMobileBudgetHome(data: {
  month: string;
  today: string;
  timezone: string;
  cards: readonly PlannedExpenseCard[];
  planCards: readonly ForecastPlanContext[];
  linkedCards: ReadonlySet<string>;
  fixed: MonthEconomicPlan["certainOutflows"]["items"];
  coverage?: Partial<Record<"BANK" | "MOBILITY", SourceCoverage>>;
  createdAtById?: ReadonlyMap<string, string>;
  lastBankBalance?: { amount: string; asOfDate: string } | null;
}) {
  const { month, today, cards, planCards, fixed } = data;
  const entries = cards.flatMap((card): MobileBudgetEntry[] => {
    const kind = cardKind(card), period = getPlannedExpenseDateRange(card);
    if (!kind || !period.startDate || card.context.noExpense || card.context.cancelledAt || card.context.agenda?.cancelled) return [];
    if (card.context.agenda && new Intl.DateTimeFormat("sv-SE", { timeZone: data.timezone, year: "numeric", month: "2-digit" })
      .format(new Date(card.context.agenda.start)) !== month) return [];
    const status = card.observedMatch ? "confirmed" : card.status === "DECLARED_REALIZED" ? "declared"
      : card.needsRealityConfirmation && (period.endDate ?? period.startDate) < today ? "pending" : "planned";
    const composer = data.linkedCards.has(card.id);
    const ledger = card.context.mobilePayment;
    const payments = !composer && ledger && !ledger.origin ? mobilePaymentState(ledger) : null;
    return [{ key: "card:" + card.id, id: card.id, month, title: card.title, kind,
      ...(payments ? { paid: payments.paid, initialBudget: payments.planned } : !composer && !ledger && !card.observedMatch && status !== "declared" ? { paid: 0 } : {}),
      date: period.startDate, endDate: period.endDate, time: card.context.agenda
        ? new Intl.DateTimeFormat("fr-FR", { timeZone: data.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(card.context.agenda.start))
        : period.startTime ?? null, status, estimatedDate: false, composer,
      amount: cents(card.context.project?.unpricedComponents?.length ? null : card.grossCost),
      version: !composer && !card.context.mobilePayment && !card.context.agenda && (status === "pending" || status === "planned") ? card.updatedAt : null,
      payable: !composer && !card.context.realityLink && status !== "confirmed" && status !== "declared",
      paymentVersion: !composer ? card.updatedAt : undefined,
      agenda: !composer && (kind === "meal" || kind === "outing") && !card.context.mobilePayment?.origin,
      agendaPending: card.context.agenda?.status === "pending",
      agendaLinked: !!card.context.agenda,
      endsAt: card.context.agenda?.end,
      breakdown: card.costItems.map(item => {
        const detail = card.context.budgetFunding?.lines.find(row => row.id === item.id);
        return { id: item.id, label: item.label, share: cents(plannedLineGross(item)), bank: plannedBankCost(item),
          expected: detail?.expected ?? 0, post: detail?.post ?? null };
      }) }];
  });
  for (const card of planCards) {
    if (!card.date || card.goalPost === "groceries") continue;
    const kind = ["restaurant", "fast-food", "delivery", "work-meal"].includes(card.templateKey) ? "meal"
      : ["family-visit", "short-stay"].includes(card.templateKey) ? "travel"
      : card.templateKey === "purchase" ? "purchase" : "outing";
    entries.push({ key: "plan:" + card.id, id: card.id, month, title: card.label, kind,
      date: card.date, endDate: card.endDate, time: card.time ?? null, amount: cents(card.amount),
      status: (card.endDate ?? card.date) < today ? "pending" : "planned",
      estimatedDate: false, version: null, composer: true });
  }
  for (const charge of fixed) {
    if (!charge.date || charge.date < today || charge.state === "OBSERVED" || charge.state === "CANCELLED" || Number(charge.amount) <= 0) continue;
    entries.push({ key: "fixed:" + charge.key, id: charge.key, month, title: charge.label, kind: "charge",
      date: charge.date, time: null, amount: cents(charge.amount), status: "planned",
      atRisk: !!data.lastBankBalance && data.lastBankBalance.asOfDate <= today && charge.date <= addCalendarDays(today, 7) &&
        Number(charge.amount) > Math.max(0,Number(data.lastBankBalance.amount)) &&
        (charge.provenance === "MONTH_OVERRIDE" || charge.kind === "INSTALLMENT" || charge.dateCertainty === "DECLARED"),
      estimatedDate: charge.dateCertainty === "HISTORICAL_ESTIMATE", version: null, composer: false });
  }
  // Count each active expense card once, including cards without a display date.
  const cardCounts = { planned: 0, declared: 0, confirmed: 0 };
  for (const card of cards) {
    if (card.context.noExpense || card.context.cancelledAt || card.context.agenda?.cancelled) continue;
    if (card.observedMatch) cardCounts.confirmed++;
    else if (card.status === "DECLARED_REALIZED") cardCounts.declared++;
    else cardCounts.planned++;
  }
  const latestCardUpdate = cards.map(card => card.updatedAt).filter(Boolean).sort().at(-1);
  const coverage = fullCoverage(data.coverage?.BANK);
  const unscheduled = cards.filter(card => (cardKind(card) === "outing" || cardKind(card) === "meal")
    && card.status === "PLANNED" && !card.context.cancelledAt && !card.context.noExpense && !card.context.agenda
    && !card.context.mobilePayment && !data.linkedCards.has(card.id) && !getPlannedExpenseDateRange(card).startDate)
    .slice(0, 5).map(card => ({ id: card.id, title: card.title, amount: cents(card.grossCost) }));
  return {
    ...mobileBudgetAgenda(entries, today),
    unscheduled, cardCounts,
    // Preserve the short dashboard preview while allowing the phone to browse the dated entries.
    calendarEntries: entries.toSorted((a, b) => a.date.localeCompare(b.date) ||
      (a.time ?? "24:00").localeCompare(b.time ?? "24:00") || a.key.localeCompare(b.key)),
    freshness: { bankThrough: coverage, mobilityThrough: fullCoverage(data.coverage?.MOBILITY),
      cardsOn: latestCardUpdate ? planningDate(data.timezone, new Date(latestCardUpdate)) : null,
      ...(coverage !== null && data.createdAtById && { newCards: cards.filter(card => {
        const created = data.createdAtById?.get(card.id);
        return !card.context.cancelledAt && !!created && planningDate(data.timezone, new Date(created)) > coverage;
      }).length }) },
    lastBank: data.lastBankBalance && data.lastBankBalance.asOfDate <= today
      ? { amount: cents(data.lastBankBalance.amount), date: data.lastBankBalance.asOfDate } : null,
  };
}

export function mobileBudgetAgenda(entries: readonly MobileBudgetEntry[], today: string) {
  const end = (row: MobileBudgetEntry) => row.endDate ?? row.date;
  const upcoming = entries.filter(row => end(row) >= today && (row.status === "planned" || row.status === "declared"))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "24:00").localeCompare(b.time ?? "24:00") || a.key.localeCompare(b.key));
  const cutoff = addCalendarDays(today, -14);
  const toDeclare = entries.filter(row => row.status === "pending" && end(row) >= cutoff)
    .sort((a, b) => end(b).localeCompare(end(a)) || (b.time ?? "").localeCompare(a.time ?? "") || a.key.localeCompare(b.key))
    .slice(0, 5);
  const focus = upcoming.find(row => row.date <= today && row.kind !== "charge" && row.status === "planned")
    ?? toDeclare[0] ?? upcoming[0] ?? null;
  return { upcoming: upcoming.slice(0, 3), toDeclare, focus };
}
