import type { ForecastPlanContext } from "@/server/phase2/forecast-plan-contexts";
import type { PlanGoalFacts } from "@/server/phase2/month-goals";
import type { ForecastSavingsProject } from "@/server/phase2/forecast-savings";
import type { ForecastFocus } from "./forecast-links";
import type { MonthForecastSnapshot } from "@/server/phase2/month-forecast-snapshot";
import type { StoredMonthInputs } from "@/server/phase2/month-inputs";
import type { MonthScenario } from "@/server/phase2/month-scenario";
import { projectMonthControlCenter, type MonthControlCenterModel } from "@/server/phase2/month-control-center";
import type { MonthControlSection } from "@/domain/phase2/month-control-contract";
import { MonthStory } from "./month-story";
import type { PlannedExpenseCard } from "./planned-expenses-projection";
import type { PlannedPlaceOption } from "@/domain/phase2/planned-places";
import type { PlannedVehicleEstimate } from "@/server/phase2/planned-context";
import { PlannedExpenseInteractions, type PlannedExpenseInteraction } from "./planned-expense-interactions";
import { MonthSectionNav } from "./month-section-nav";
import { MonthControlCenter, MonthControlLink } from "./month-control-center";
import { AppliedMonthView } from "./applied-month-view";
import type { PlanProjectionV1 } from "@/domain/phase2/planner/projection-contract";
import type { OfficialPlanComparisonV1 } from "@/domain/phase2/planner/official-comparison-contract";
import type { PlanSemanticStateV1 } from "@/domain/phase2/planner/semantic-state";
import type { ComposerMobilitySummary } from "@/domain/phase2/planner/composer-ui-contract";
import type { AppliedPlanControl } from "@/server/phase2/planner/applied-plan-read";
import { MonthDataStatus } from "./month-data-status";
import { MonthNavigation } from "./month-navigation";
import { isImportedRealizedMonth } from "@/domain/phase2/planner/realized-month-entry";
import { novemberForecastSimulationHref, novemberForecastSimulationLabel, type MonthEntry } from "./month-entry";
import styles from "./forecast-dashboard.module.css";
import material from "./month-material.module.css";

type Props = { forecast: MonthForecastSnapshot; scenario: MonthScenario; stored: StoredMonthInputs; entry?: MonthEntry;
  composerEnabled?: boolean; activePlan?: boolean; activeRevisionId?:string; planOwnership?: { categoryKeys: string[]; savingsIds: string[] };
  appliedProjection?: PlanProjectionV1; appliedSemanticState?: PlanSemanticStateV1; appliedControls?: readonly AppliedPlanControl[]; appliedMobility?: readonly ComposerMobilitySummary[]; activeRevisionNumber?: number;
  draftRootCount?: number;
  planCards?: readonly ForecastPlanContext[];
  goalPlan?: PlanGoalFacts;
  draftCards?: readonly ForecastPlanContext[];
  savingsProjects?: readonly ForecastSavingsProject[]; forecastFocus?: ForecastFocus; trialScope?: string;
  initialInteraction?: PlannedExpenseInteraction;
  appliedEvidenceStatus?: "EXACT" | "CHANGED_AUTHORITIES" | "NOT_APPLICABLE"; historicalRemainder?: string | null; appliedComparison?: OfficialPlanComparisonV1;
  controlModel?: MonthControlCenterModel; initialSection?: MonthControlSection | null; initialFocus?: string | null;
  plannedExpenses: readonly PlannedExpenseCard[]; persons: readonly { personId: string; displayName: string }[];
  places: readonly PlannedPlaceOption[]; vehicle: PlannedVehicleEstimate | null;
    prices: readonly import("@/domain/phase2/planned-contract").PlannedPriceSuggestion[]; wallets: readonly import("@/domain/phase2/planned-contract").PlannedWalletOption[]; inputError: boolean; today: string };

export function MonthForecastView({ forecast, scenario, stored, entry, plannedExpenses, persons, places, vehicle, prices, wallets, inputError, today, controlModel, initialSection, initialFocus, composerEnabled, activePlan, activeRevisionId, planOwnership, appliedProjection, appliedSemanticState, appliedControls, appliedMobility, activeRevisionNumber, appliedEvidenceStatus, historicalRemainder, appliedComparison, draftRootCount, initialInteraction, savingsProjects, forecastFocus, trialScope, planCards, draftCards, goalPlan }: Props) {
  const targetMonth = forecast.meta.targetMonth;
  const model = controlModel ?? projectMonthControlCenter({ forecast, inputs: stored.inputs, expenses: plannedExpenses, asOf: today });
  const composerHref = composerEnabled ? `/mois-a-venir/composer?month=${targetMonth}${isImportedRealizedMonth(targetMonth) ? "&view=edition" : ""}` : undefined;
  const applied = appliedProjection && appliedSemanticState ? <AppliedMonthView embedded projection={appliedProjection} semanticState={appliedSemanticState} controls={appliedControls ?? []} mobility={appliedMobility} places={places} persons={persons} plan={scenario.economicPlan}
    comparison={appliedComparison} revision={activeRevisionNumber ?? 0} evidenceStatus={appliedEvidenceStatus} historicalRemainder={historicalRemainder} today={today} composerHref={composerHref}
    external={{ targetMonth, expectedPlanRevisionId: activeRevisionId, expenses: plannedExpenses, persons, places, vehicle, prices, wallets,
      funding: scenario.economicPlan?.plannedFunding, observationCandidates: scenario.economicPlan?.observationCandidates }} /> : undefined;
  return <PlannedExpenseInteractions key={initialInteraction?.action === "REPORT" ? initialInteraction.id + initialInteraction.plannedDate : targetMonth} initial={initialInteraction}><MonthControlCenter key={targetMonth} model={model} initialSection={initialSection} initialFocus={initialFocus} inputError={inputError}
    composerHref={composerHref} planOwnership={planOwnership}>
    <div data-planned-page data-effective-owner={activePlan ? "PLAN_V1" : "DIRECT_V2"} className={`${material.page} ${styles.workspace}`}>
      <MonthNavigation targetMonth={targetMonth} />
      <MonthStory scenario={scenario} reference={forecast.referencePlan} targetMonth={targetMonth} plannedExpenses={plannedExpenses} persons={persons} places={places} vehicle={vehicle} prices={prices} wallets={wallets} today={today}
        linkedSavingsPurchases={stored.linkedSavingsPurchases} savingsPayments={stored.savingsPayments} savingsProjects={savingsProjects}
        initialFocus={forecastFocus} planCards={planCards} draftCards={draftCards} trialScope={trialScope} settings={stored.inputs.decision} memory={forecast.forecastMemory}
        controlledCategories={planOwnership?.categoryKeys} goalPlan={goalPlan}
        predictionEvidence={forecast.predictionEvidence} calibration={forecast.calibration}
        observedEntries={forecast.predictionEvidence?.currentEconomicEntries} applied={applied} composerHref={composerHref} draft={composerHref && draftRootCount !== undefined ? { composerHref, rootCount: draftRootCount } : undefined}
        header={<div className={styles.controls}>
          {entry && <MonthDataStatus entry={entry} compact />}
          {targetMonth === "2026-11" && <a href={novemberForecastSimulationHref} className={styles.headerLink}>{novemberForecastSimulationLabel}</a>}
          {model.actionableCount > 0 && <MonthControlLink section="choices" className={styles.headerLink}>{model.actionableCount} choix à examiner</MonthControlLink>}
          <MonthSectionNav compact hasProjects={plannedExpenses.length > 0} actionableCount={model.actionableCount} appliedPlan={activePlan} builderAvailable={!!scenario.economicPlan} composerHref={composerHref} />
        </div>} />
    </div>
  </MonthControlCenter></PlannedExpenseInteractions>;
}
