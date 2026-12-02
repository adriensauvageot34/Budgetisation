import "server-only";
import Big from "big.js";
import { difference, total, type BudgetJourney } from "../forecast-budget-presentation";
import type { ForecastBudgetWindow, ForecastMove, ForecastReduction } from "@/domain/phase2/forecast-trial";
import { categoryDecisionCapabilities } from "@/domain/phase2/month-choice-contract";
import { forecastReductionFits } from "../forecast-adjustments";
import { forecastCashPath } from "../forecast-cash-path";
import { componentId } from "@/domain/phase2/planner/identity";
import type { MonthComposerReadModel } from "@/domain/phase2/planner/composer-contract";
import { presetForContext, presetIllustrationPath } from "@/domain/phase2/planner/composer-presets";
import { JULY_COMPOSER_MONTH, JULY_PILOT_DATE, reconstructedId } from "@/domain/phase2/planner/realized-month-entry";
import { costItemCashTreatment } from "@/domain/phase2/planned-money";
import { buildMonthReference, referenceQuantile } from "../month-reference";
import { forecastRemainingMonth, matchesForecastCategory, type CostRange, type MonthPredictionEvidence } from "../remaining-month-forecast";
import { julyReconstructedDate, julyReconstructedLines } from "./reconstruct-july-draft";
import type { RealizedBoard, RealizedCard, RealizedPayment } from "./realized-month";

const rangeKeys = ["low", "central", "high"] as const;
const categories = [
  { key: "groceries", label: "Courses alimentaires", essential: true },
  { key: "tobacco-vape", label: "Tabac et vape", essential: true },
  { key: "fuel", label: "Pleins de carburant", essential: true },
  { key: "vehicle-maintenance", label: "Entretien et réparations", essential: true },
  { key: "license", label: "Permis de conduire", essential: true },
  { key: "adrien-work-meals", label: "Repas au travail · Adrien", essential: false },
  { key: "manon-work-meals", label: "Repas au travail · Manon", essential: false },
  { key: "adrien-work-coffee", label: "Cafés au travail · Adrien", essential: false },
  { key: "household-restaurants", label: "Restaurants et livraisons", essential: false },
  { key: "leisure", label: "Sorties et loisirs", essential: false },
  { key: "other", label: "Autres achats et dépenses", essential: false },
] as const;
type Category = typeof categories[number]["key"];
export type JulyBudgetBasis = "estimate" | "realized";
type BudgetLine = {
  id: string; owner: string; label: string; family: string;
  category: Category | "fixed"; date: string | null; amount: string | null; extra?: boolean;
  artwork: RealizedCard["art"]; badge?: RealizedPayment["badge"];
};

function sum(values: Iterable<string | null>) {
  let total = new Big(0);
  for (const value of values) if (value !== null) total = total.plus(value);
  return total.toFixed(2);
}

function range(project: (key: typeof rangeKeys[number]) => Big | string | number): CostRange {
  const ordered = rangeKeys.map(key => new Big(project(key)).toFixed(2)).sort((a, b) => new Big(a).cmp(b));
  return { low: ordered[0]!, central: ordered[1]!, high: ordered[2]! };
}

function aboveZero(value: Big) {
  return value.lt(0) ? new Big(0) : value;
}

function julyBankMovement(source: RealizedBoard) {
  const transfers = source.totals.transfer;
  const byId = new Map<string, Pick<RealizedPayment, "id" | "label" | "date" | "amount">>();
  for (const card of source.cards) for (const payment of card.payments) {
    if (payment.flow !== "transfer" || !payment.date.startsWith(JULY_COMPOSER_MONTH)) continue;
    byId.set(payment.id, { id: payment.id, label: payment.label, date: payment.date, amount: payment.amount });
  }
  const lines = [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label, "fr"));
  const complete = lines.length === transfers.count && new Big(sum(lines.map(payment => payment.amount))).eq(transfers.amount);
  return {
    net: sum(Object.values(source.totals).map(bucket => bucket.amount)),
    transfers: transfers.amount,
    other: source.totals.other.amount,
    breakdown: complete ? {
      incoming: sum(lines.filter(payment => new Big(payment.amount).gt(0)).map(payment => payment.amount)),
      outgoing: sum(lines.filter(payment => new Big(payment.amount).lt(0)).map(payment => payment.amount)),
      lines,
    } : null,
  };
}

export function julyBankBridge(budget: ReturnType<typeof readJulyBudget>) {
  const movement = budget.movement;
  if (!movement) return null;
  const margin = budget.final.central;
  const transferAdjustment = sum([movement.transfers, budget.savings]);
  return {
    ...movement, margin, savings: budget.savings, transferAdjustment,
    adjustment: difference(movement.net, margin)!,
    unreconciled: difference(movement.net, sum([margin, transferAdjustment, movement.other]))!,
  };
}

function futureDate(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(`${JULY_COMPOSER_MONTH}-`) && value > JULY_PILOT_DATE;
}

function specificJulyCategory(label: string, category?: string, art?: RealizedCard["art"]): Category | undefined {
  const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const family = normalize(label);
  const tag = normalize(category ?? "");
  if (/^permis de condui(?:re|te)|^lecons? de conduite/u.test(family) || /lecons? \/ forfait ornikar/u.test(tag)) return "license";
  if (art?.assetKey === "automotive:part" || /reparation (?:de la )?voiture/u.test(family)
    || /(?:entretien|reparation) (?:auto|vehicule)|pieces \/ entretien automobile/u.test(tag)) return "vehicle-maintenance";
  if (/^activite \/ loisir|spectacle|billet de concert/u.test(tag) ||
    /\b(kayak|canoe|cinema|bowling|spectacle|festival|concert|parc d.attractions|golf miniature)\b/u.test(family)
    || ["night-out", "party"].includes(art?.templateKey ?? "")) return "leisure";
}

function paymentCategory(payment: RealizedPayment, card: RealizedCard): BudgetLine["category"] {
  if (card.section === "fixed") return "fixed";
  if (payment.category === "Carburant") return "fuel";
  const evidence = {
    operationId: payment.id, date: payment.date, amount: payment.amount, subcategory: payment.category ?? "",
    preciseType: payment.preciseType ?? null, person: card.work?.name ?? payment.participant ?? null, merchant: payment.label,
  };
  return categories.find(({ key }) => matchesForecastCategory(key, evidence))?.key
    ?? specificJulyCategory(card.label, payment.category, payment.art ?? card.art) ?? "other";
}

function expenseLines(board: RealizedBoard, status: "confirmed" | "pending" | "planned") {
  return board.cards.filter(card => card.pilotStatus === status).flatMap(card => card.payments
    .filter(payment => payment.flow === "expense").map(payment => ({
      id: payment.id, owner: card.pilotSourceId ?? card.id, label: payment.label, family: card.label, category: paymentCategory(payment, card),
      date: status === "confirmed" ? payment.date : payment.activityDate ?? payment.date,
      amount: new Big(payment.amount).abs().toFixed(2),
      artwork: payment.art ?? card.art, badge: payment.badge,
    } satisfies BudgetLine)));
}

function realizedExpenseLines(board: RealizedBoard) {
  const operations = new Map<string, BudgetLine>();
  for (const card of board.cards) for (const payment of card.payments) {
    if (payment.flow !== "expense" || !payment.date.startsWith(JULY_COMPOSER_MONTH) || operations.has(payment.id)) continue;
    operations.set(payment.id, {
      id: payment.id, owner: card.id, label: payment.label, family: card.label,
      category: paymentCategory(payment, card), date: payment.date, amount: new Big(payment.amount).abs().toFixed(2),
      artwork: payment.art ?? card.art, badge: payment.badge,
    });
  }
  return [...operations.values()];
}

function draftExpenses(source: RealizedBoard, board: RealizedBoard, model: MonthComposerReadModel | null): BudgetLine[] {
  const planned = expenseLines(board, "planned");
  if (!model) return planned;
  const pastAndFutureSeeds = new Map([...julyReconstructedLines(source)].flatMap(([cardId, lines]) => lines
    .map(line => [reconstructedId(source.month, `${cardId}:${line.key}`), line.paymentId] as const)));
  // Saved drafts retain the original card identity when the review moves a
  // payment into another card. The bank operation still owns its payment state.
  for (const card of source.cards) for (const payment of card.payments) {
    if (payment.flow === "expense" && payment.julyOriginalCardId && payment.julyOriginalCardId !== card.id) {
      pastAndFutureSeeds.set(reconstructedId(source.month, `${payment.julyOriginalCardId}:${payment.id}`), payment.id);
    }
  }
  const plannedByPayment = new Map(planned.map(line => [line.id, line]));
  const raw = new Map(model.semanticState.contexts.map(context => [context.contextOccurrenceId, context]));
  const cards = new Map(model.board.contexts.map(card => [card.contextOccurrenceId, card]));
  const groups = new Map(source.cards.map(card => [reconstructedId(source.month, card.id), card]));
  const seedByComponent = new Map(model.preview.compiled.contexts.flatMap(context => (context.componentSlots ?? [])
    .flatMap(slot => slot.selections.flatMap(selection => {
      const payment = pastAndFutureSeeds.get(selection.selectionId);
      return payment ? [[componentId(context.contextOccurrenceId, slot.slotKey, selection.selectionId), payment] as const] : [];
    }))));
  return model.preview.compiled.components.flatMap(component => {
    const id = component.contextOccurrenceId, context = id && raw.get(id);
    if (!context || !id || component.externalEntryId !== null
      || costItemCashTreatment({ assetKey: component.assetKey ?? null }) === "ECONOMIC_ONLY") return [];
    const root = context.parentContextOccurrenceId ? raw.get(context.parentContextOccurrenceId) ?? context : context;
    const base = groups.get(root.contextOccurrenceId);
    const sourcePayment = seedByComponent.get(component.componentId);
    const seed = sourcePayment ? plannedByPayment.get(sourcePayment) : null;
    if (sourcePayment && !seed) return []; // Booked and past pending facts do not become future intentions through editing.
    const currentDate = root.fields.plannedDate;
    const moved = currentDate !== (base ? julyReconstructedDate(source.month, base) : undefined);
    const date = moved || !seed ? component.plannedDate ?? (typeof currentDate === "string" ? currentDate : null) : seed.date;
    if (date && !futureDate(date)) return [];
    const label = cards.get(id)?.label ?? component.label;
    const preset = presetForContext(root);
    const category = seed?.category ?? (base?.section === "fixed" ? "fixed" : root.fields.budgetDomain === "groceries" ? "groceries"
      : ["restaurant", "fast-food", "delivery"].includes(root.templateKey) ? "household-restaurants"
      : specificJulyCategory(cards.get(root.contextOccurrenceId)?.label ?? label, undefined, { templateKey: root.templateKey, iconKey: "activity" }) ?? "other");
    return [{
      id: component.componentId, owner: root.contextOccurrenceId, label: component.label, family: label,
      date, category, amount: component.evaluation.economicAmount,
      extra: !seed && component.binding.relation === "EXTRA_TO_SLOT",
      artwork: preset ? { src: presetIllustrationPath(preset), iconKey: "activity" }
        : seed?.artwork ?? base?.art ?? { templateKey: root.templateKey, iconKey: "activity" },
      badge: seed?.badge,
    } satisfies BudgetLine];
  });
}

export function julyRemainingForecast(reference: ReturnType<typeof buildMonthReference>, evidence: MonthPredictionEvidence,
  expenses: Parameters<typeof forecastRemainingMonth>[3] = []) {
  // The replay closes on the evening of the 15th.
  return forecastRemainingMonth(reference, evidence, "2026-07-16", expenses, {}, {}, "AS_OF_TEMPORAL");
}

export function readJulyBudget(source: RealizedBoard, board: RealizedBoard, evidence: MonthPredictionEvidence, model: MonthComposerReadModel | null,
  moves: readonly ForecastMove[] = [], reductions: readonly ForecastReduction[] = [], basis: JulyBudgetBasis = "estimate") {
  const realized = basis === "realized";
  const actual = realized ? realizedExpenseLines(source) : [];
  const confirmed = realized ? actual.filter(line => line.date! <= JULY_PILOT_DATE) : expenseLines(board, "confirmed");
  const pending = realized ? [] : expenseLines(board, "pending");
  const original = realized ? actual.filter(line => line.date! > JULY_PILOT_DATE) : draftExpenses(source, board, model);
  const byOwner = new Map(moves.map(move => [move.id, move.date]));
  for (const owner of byOwner.keys()) {
    const lines = original.filter(line => line.owner === owner);
    if (!lines.length || new Set(lines.map(line => line.date)).size > 1
      || lines.some(line => line.category === "fixed" || line.amount === null))
      throw new TypeError("FORECAST_MOVE_NOT_AVAILABLE");
  }
  const shifted = original.flatMap(line => {
    const date = byOwner.get(line.owner);
    return date && !date.startsWith(JULY_COMPOSER_MONTH) ? [line.amount] : [];
  });
  const planned = original.flatMap(line => {
    const date = byOwner.get(line.owner);
    if (!date) return [line];
    return date.startsWith(JULY_COMPOSER_MONTH) ? [{ ...line, date }] : [];
  });
  const reference = buildMonthReference(evidence.history, JULY_COMPOSER_MONTH, [], { allowPartial: true });
  const forecast = realized ? null : julyRemainingForecast(reference, evidence);
  const intervals = new Map([...(forecast?.essential ?? []), ...(forecast?.optional ?? [])].filter(item => item.observationCount > 0)
    .map(item => [item.key, item]));
  const fuelRows = evidence.history.economicEntries.filter(entry => entry.subcategory === "Carburant"
    && entry.date.slice(0, 7) <= evidence.history.endMonth && Number(entry.amount) > 0);
  const certifiedFuelMonths = (evidence.completeMonthsBySource?.BANK ?? []).filter(month => month <= evidence.history.endMonth).sort().slice(-5);
  // Partial bank imports can provide an estimate on observed months, but missing months cannot be treated as zero.
  const fuelMonths = certifiedFuelMonths.length >= 3 ? certifiedFuelMonths
    : [...new Set(fuelRows.map(entry => entry.date.slice(0, 7)))].sort().slice(-5);
  const fuelSamples = fuelMonths.map(month => sum(fuelRows.filter(entry => entry.date.startsWith(month)).map(entry => entry.amount)));
  const fuelReference = fuelSamples.length >= 3 && fuelSamples.some(value => Number(value) > 0)
    ? { low: referenceQuantile(fuelSamples.map(Number), .25), central: referenceQuantile(fuelSamples.map(Number), .5),
      high: referenceQuantile(fuelSamples.map(Number), .75) } : null;

  const references = new Map([...reference.necessary, ...reference.flexible].map(item => [item.key, item]));
  const rows = categories.map(definition => {
    const recordedItems = confirmed.filter(line => line.category === definition.key);
    const pendingItems = pending.filter(line => line.category === definition.key);
    const recorded = sum(recordedItems.map(line => line.amount));
    const reserved = sum(pendingItems.map(line => line.amount));
    const intentions = planned.filter(line => line.category === definition.key);
    const priced = sum(intentions.map(line => line.amount));
    const habitual = sum(intentions.filter(line => !line.extra).map(line => line.amount));
    const estimate = realized ? null : intervals.get(definition.key)?.remainingForecastEconomic
      ?? (definition.key === "fuel" && fuelReference ? range(key => aboveZero(new Big(fuelReference[key]).minus(recorded))) : null);
    // The remaining habit excludes the confirmed transactions. The compatible part of Composer consumes this allowance.
    const remainingBeforeCards = estimate ? range(key => aboveZero(new Big(estimate[key]).minus(reserved))) : null;
    const prior = remainingBeforeCards ? range(key => aboveZero(new Big(remainingBeforeCards[key]).minus(habitual))) : null;
    const reduction = reductions.find(row => row.key === definition.key);
    if (reduction && (!prior || categoryDecisionCapabilities(definition.key)?.adjustability !== "ADJUSTABLE" || !forecastReductionFits(reduction, prior.central)))
      throw new TypeError("FORECAST_REDUCTION_UNAVAILABLE");
    const balance = prior && reduction ? range(key => {
      const available = new Big(prior[key]);
      const reduced = available.minus(reduction.amount);
      const keep = new Big(reduction.keep ?? 0);
      return available.lt(keep) ? available : reduced.lt(keep) ? keep : reduced;
    }) : prior;
    const covered = remainingBeforeCards && prior ? new Big(remainingBeforeCards.central).minus(prior.central).toFixed(2) : "0.00";
    const additional = new Big(priced).minus(covered).toFixed(2);
    const total = range(key => new Big(recorded).plus(reserved).plus(priced).plus(balance?.[key] ?? "0"));
    const habitualRange = definition.key === "fuel" ? fuelReference : references.get(definition.key);
    return { ...definition, recorded, reserved, priced, covered, additional, balance, total, habitualRange, recordedItems, pendingItems, plannedCount: new Set(intentions.map(line => line.owner)).size,
      unpriced: intentions.filter(line => line.amount === null).length,
      partialEstimate: definition.key === "fuel" && !!fuelReference && certifiedFuelMonths.length < 3 };
  });
  if (reductions.some(reduction => !rows.some(row => row.key === reduction.key))) throw new TypeError("FORECAST_REDUCTION_UNAVAILABLE");

  const fixed = confirmed.filter(line => line.category === "fixed"), upcoming = planned.filter(line => line.category === "fixed");
  const fixedConfirmed = sum(fixed.map(item => item.amount)), fixedPlanned = sum(upcoming.map(item => item.amount));
  const fixedToVerify = pending.filter(line => line.category === "fixed");
  const fixedPending = sum(fixedToVerify.map(item => item.amount));
  const fixedTotal = sum([fixedConfirmed, fixedPlanned, fixedPending]);
  const totalExpenses = range(key => new Big(fixedTotal).plus(sum(rows.map(row => row.total[key]))));
  const recordedExpenses = new Big(board.totals.expense.amount).abs().toFixed(2);
  const strictMinimum = new Big(recordedExpenses).plus(fixedPlanned).plus(fixedPending).plus(sum(rows.filter(row => row.essential)
    .map(row => new Big(row.total.low).minus(row.recorded).toFixed(2)))).toFixed(2);
  const receipts = (realized ? source.cards : board.cards).flatMap(card => card.payments.flatMap(payment => {
    if (payment.flow !== "income" && payment.flow !== "refund") return [];
    const status = realized
      ? !payment.date.startsWith(JULY_COMPOSER_MONTH) ? undefined : payment.date <= JULY_PILOT_DATE ? "confirmed" : "planned"
      : card.pilotStatus;
    if (status !== "confirmed" && status !== "planned") return [];
    return [{ id: payment.id, label: payment.label, category: payment.category, amount: payment.amount, status,
      date: realized || status === "confirmed" ? payment.date : payment.activityDate ?? payment.date }];
  })).sort((a, b) => a.date.localeCompare(b.date));
  const confirmedIncome = sum(receipts.filter(item => item.status === "confirmed").map(item => item.amount));
  const plannedIncome = sum(receipts.filter(item => item.status === "planned").map(item => item.amount));
  const projectedIncome = sum([confirmedIncome, plannedIncome]);
  const final = range(key => new Big(projectedIncome).minus(totalExpenses[key]));
  const afterMinimum = new Big(projectedIncome).minus(strictMinimum).toFixed(2);
  const fixedCalendar = [...fixed.map(line => ({ ...line, status: "confirmed" as const })),
    ...fixedToVerify.map(line => ({ ...line, status: "pending" as const })),
    ...upcoming.map(line => ({ ...line, status: "planned" as const }))].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const mobility = intervals.get("manon-work-mobility");
  const groupedProjects = new Map<string, BudgetLine[]>();
  for (const line of planned) if (line.category !== "fixed") {
    const key = `${line.owner}:${line.category}:${line.date ?? ""}`;
    groupedProjects.set(key, [...(groupedProjects.get(key) ?? []), line]);
  }
  const plannedCards = [...groupedProjects].map(([id, lines]) => ({
    id, owner: lines[0]!.owner, label: lines[0]!.family, date: lines[0]!.date,
    amount: lines.every(line => line.amount !== null) ? sum(lines.map(line => line.amount)) : null,
    knownAmount: sum(lines.map(line => line.amount)),
    category: lines[0]!.category, artwork: lines[0]!.artwork,
  }));
  const plannedCalendar = plannedCards.flatMap(item => item.date ? [{ ...item, date: item.date }] : []);
  return {
    movedToNext: sum(shifted), rows, totalExpenses, strictMinimum, afterMinimum, recordedExpenses, fixedConfirmed, fixedPlanned, fixedPending, fixedTotal, fixedCalendar, plannedCards, plannedCalendar,
    basis, receipts, confirmedIncome, plannedIncome, projectedIncome, final, planned, pending, savings: "0.00",
    movement: realized ? julyBankMovement(source) : null,
    hasSavedDraft: !!model, mobilityUsage: mobility?.projectedMonth ?? null, trainingThrough: evidence.history.endMonth,
  };
}

export function withJulySavings(budget: ReturnType<typeof readJulyBudget>, savings: string) {
  return { ...budget, savings,
    final: range(key => new Big(budget.final[key]).minus(savings)),
    afterMinimum: new Big(budget.afterMinimum).minus(savings).toFixed(2) };
}

export function julyEvidence(rows: ReturnType<typeof readJulyBudget>["rows"], basis: JulyBudgetBasis = "estimate"): import("../forecast-budget-presentation").ForecastEvidence {
  if (basis === "realized") return { paid: total(...rows.map(row => row.recorded)), laterPaid: total(...rows.map(row => row.priced)) };
  const estimates = rows.filter(row => row.balance !== null);
  return { paid: total(...rows.map(row => row.recorded)), planned: total(...rows.map(row => row.priced)),
    pending: total(...rows.map(row => row.reserved)),
    estimated: estimates.length ? total(...estimates.map(row => row.balance!.central)) : null };
}

export function presentJulyBudgetJourney(budget: ReturnType<typeof readJulyBudget>): BudgetJourney {
  const rowsFor = (...keys: Category[]) => budget.rows.filter(item => keys.includes(item.key));
  const categoryAmount = (...keys: Category[]) => total(...rowsFor(...keys).map(row => row.total.central));
  const residual = rowsFor("other")[0]!;
  const vehicle = categoryAmount("fuel", "vehicle-maintenance");
  const license = categoryAmount("license");
  const actual = budget.basis === "realized";
  const evidence = (rows: typeof budget.rows) => julyEvidence(rows, budget.basis);
  return {
    amounts: { resources: budget.projectedIncome, fixed: budget.fixedTotal,
      vehicle, ...(Number(license) > 0 ? { license } : {}), essential: "0.00",
      groceries: categoryAmount("groceries"), "tobacco-vape": categoryAmount("tobacco-vape"),
      "work-adrien": categoryAmount("adrien-work-meals", "adrien-work-coffee"),
      "work-manon": categoryAmount("manon-work-meals"),
      leisure: categoryAmount("household-restaurants", "leisure"),
      optional: difference(residual.total.central, residual.additional), savings: budget.savings, projects: residual.additional, margin: budget.final.central },
    range: { quiet: budget.final.high, usual: budget.final.central, expensive: budget.final.low },
    observed: budget.recordedExpenses,
    evidence: {
      fixed: { paid: budget.fixedConfirmed, ...(actual ? { laterPaid: budget.fixedPlanned } : { pending: budget.fixedPending, due: budget.fixedPlanned }) },
      groceries: evidence(rowsFor("groceries")),
      "tobacco-vape": evidence(rowsFor("tobacco-vape")),
      vehicle: evidence(rowsFor("fuel", "vehicle-maintenance")), license: evidence(rowsFor("license")),
      "work-adrien": evidence(rowsFor("adrien-work-meals", "adrien-work-coffee")),
      "work-manon": evidence(rowsFor("manon-work-meals")),
      leisure: evidence(rowsFor("household-restaurants", "leisure")),
      optional: actual ? { paid: residual.recorded } : { ...evidence([residual]), planned: difference(residual.priced, residual.additional) },
      projects: actual ? { laterPaid: residual.additional } : undefined,
    },
  };
}

export function julyForecastCash(budget: ReturnType<typeof readJulyBudget>, opening: string | null) {
  const missing = ["Dates de débit des dépenses variables à confirmer"];
  if (opening === null) missing.unshift("Solde bancaire au 15 juillet à confirmer");
  if (budget.fixedPending !== "0.00") missing.push("Débits passés à vérifier");
  const movements = budget.fixedCalendar.flatMap(item => item.status === "planned" && item.date
    ? [{ date: item.date, label: item.label, amount: new Big(item.amount ?? 0).abs().neg().toFixed(2) }] : []);
  for (const receipt of budget.receipts) {
    if (receipt.status !== "planned") continue;
    if (!receipt.date || !receipt.category?.includes("Salaire")) {
      missing.push("Dates ou financement des autres recettes à confirmer");
      continue;
    }
    movements.push({ date: receipt.date, label: receipt.label, amount: new Big(receipt.amount ?? 0).abs().toFixed(2) });
  }
  return forecastCashPath(opening, movements, [...new Set(missing)], true);
}

/** Outstanding spend in the monthly budget, including reserves and undated estimates. */
export function julyBudgetWindow(budget: Pick<ReturnType<typeof readJulyBudget>, "plannedIncome" | "totalExpenses" | "fixedConfirmed" | "rows">): ForecastBudgetWindow {
  const observed = sum([budget.fixedConfirmed, ...budget.rows.map(row => row.recorded)]);
  const expenses = new Big(budget.totalExpenses.central).minus(observed);
  return { income: budget.plannedIncome, expenses: expenses.toFixed(2), difference: new Big(budget.plannedIncome).minus(expenses).toFixed(2) };
}
