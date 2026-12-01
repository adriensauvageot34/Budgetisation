import type { ForecastFocus } from "./forecast-links";
import type { ForecastSavingsPayment } from "@/server/phase2/savings-goals";
import type { ForecastTrialAction } from "./forecast-decision";
import type { MonthForecastSnapshot } from "@/server/phase2/month-forecast-snapshot";
import type { MonthScenario } from "@/server/phase2/month-scenario";
import { MonthDataStatus } from "./month-data-status";
import { monthPlanningHref, novemberForecastSimulationHref, novemberForecastSimulationLabel, officialForecastLabel, type MonthEntry } from "./month-entry";
import { MonthNavigation } from "./month-navigation";
import type { LinkedSavingsPurchases } from "@/server/phase2/month-inputs";
import type { PlannedExpenseCard } from "./planned-expenses-projection";
import { defaultMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { MonthStory } from "./month-story";
import styles from "./forecast-dashboard.module.css";
import material from "./month-material.module.css";

export function ArchivedMonthForecast({ entry, forecast, scenario, cutoff, simulation = false, expenses = [], linkedSavingsPurchases, composerHref, trialAction, savingsPayments, initialFocus, trialScope, goalsKnownAtCutoff = false }: {
  goalsKnownAtCutoff?: boolean;
  savingsPayments?: readonly ForecastSavingsPayment[]; initialFocus?: ForecastFocus; trialScope?: string;
  entry: MonthEntry; forecast: MonthForecastSnapshot; scenario: MonthScenario; cutoff: string; simulation?: boolean; expenses?: readonly PlannedExpenseCard[]; linkedSavingsPurchases?: LinkedSavingsPurchases; composerHref?: string; trialAction?: ForecastTrialAction;
}) {
  return <div data-planned-page className={`${material.page} ${styles.workspace}`}>
    <MonthNavigation targetMonth={entry.targetMonth} simulation={simulation} archived />
    <MonthStory readOnly replayTrial={trialAction} simulation={simulation} composerHref={composerHref} scenario={scenario} reference={forecast.referencePlan} targetMonth={entry.targetMonth}
      linkedSavingsPurchases={linkedSavingsPurchases} savingsPayments={savingsPayments} initialFocus={initialFocus} trialScope={trialScope} plannedExpenses={expenses} persons={[]} places={[]} vehicle={null} prices={[]} wallets={[]} today={cutoff}
      predictionEvidence={forecast.predictionEvidence} calibration={forecast.calibration} observedEntries={forecast.predictionEvidence?.currentEconomicEntries}
      settings={goalsKnownAtCutoff ? scenario.inputs.decision : defaultMonthDecisionSettings()} header={<div className={styles.controls}>
        {simulation ? <small>Historique arrêté au 15 juillet · engagements et réglages disponibles aujourd’hui</small>
          : <MonthDataStatus entry={entry} compact />}
        {entry.targetMonth === "2026-11" && <a href={simulation ? monthPlanningHref(entry.targetMonth, "previsions") : novemberForecastSimulationHref}
          className={styles.headerLink}>{simulation ? officialForecastLabel(entry) : novemberForecastSimulationLabel}</a>}
        <a href={monthPlanningHref(entry.targetMonth, "bilan")} className={styles.headerLink}>Voir le bilan du mois</a>
      </div>} />
  </div>;
}
