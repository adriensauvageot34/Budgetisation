import "server-only";
import Big from "big.js";
import { referenceQuantile, type EconomicReferenceEntry } from "./month-reference";
import { matchesForecastCategory, type MonthPredictionEvidence } from "./remaining-month-forecast";
import { economicObservations } from "./planned-observation-reconciliation";

/** Match payments by basket and compare equally elapsed portions of reliably imported months. */
export function readGroceryRhythm(evidence: MonthPredictionEvidence, month: string, cutoff: string, partial: boolean) {
  if (!cutoff.startsWith(month + "-")) return null;
  const day = cutoff.slice(-2);
  const complete = evidence.completeMonthsBySource;
  const bankMonths = (complete?.BANK ?? []).map(key => key.slice(0, 7)).filter(key => key < month);
  const fullyObserved = bankMonths.filter(key =>
    complete?.SWILE?.some(value => value.startsWith(key)) && complete?.EDENRED?.some(value => value.startsWith(key)));
  const bankOnly = fullyObserved.length < 3 && bankMonths.length >= 3;
  const select = (rows: readonly EconomicReferenceEntry[], key: string) => economicObservations(rows.filter(row =>
    row.date.startsWith(key + "-") && row.date.slice(-2) <= day && matchesForecastCategory("groceries", row)
    && (!bankOnly || (row.fundingComplete && row.funding?.BANK !== undefined && new Big(row.funding.BANK).eq(row.amount)))));
  const stats = (rows: readonly EconomicReferenceEntry[]) => {
    const baskets = rows.filter(row => row.amountStatus !== "PARTIAL" && (row.occurrenceCount ?? 1) === 1).map(row => Number(row.amount));
    return { visits: rows.reduce((count, row) => count + (row.occurrenceCount ?? 1), 0),
      basket: baskets.length ? referenceQuantile(baskets, .5) : null };
  };
  const current = stats(select(evidence.currentEconomicEntries, month));
  const months = (bankOnly ? bankMonths : fullyObserved).slice(-6);
  const samples = months.map(key => stats(select(evidence.history.economicEntries, key)));
  const usualVisits = samples.length >= 3 ? referenceQuantile(samples.map(row => row.visits), .5) : null;
  const amounts = samples.flatMap(row => row.basket === null || !Number.isFinite(row.basket) ? [] : [row.basket]);
  const usualBasket = amounts.length >= 3 ? referenceQuantile(amounts, .5) : null;
  const partialReading = bankOnly ? (evidence.coverageBySource?.BANK?.safeThrough ?? "") < cutoff : partial;
  const explanation = partialReading || usualVisits === null ? null : current.visits > usualVisits
    ? "Plus de passages qu’au même stade du mois."
    : current.basket !== null && usualBasket !== null && current.basket > usualBasket ? "Le panier typique coûte plus cher à ce stade." : null;
  return { ...current, usualVisits, usualBasket, partial: partialReading, bankOnly, explanation };
}
