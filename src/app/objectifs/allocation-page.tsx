import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { goalsHref } from "@/domain/phase2/month-allocation";
import { consumablesHref, productReading, stockStates, type ActivityPlan, type InventoryKey } from "@/domain/phase2/month-activity-plan";
import { planningDate } from "@/server/phase2/planning-date";
import { allocationContext } from "@/server/phase2/month-allocation-context";
import { composerBalanceHref, forecastWindowMonths, isWorkspaceMonth, monthPlanningHref } from "@/app/mois-a-venir/month-entry";
import { monthLabel } from "@/app/mois-a-venir/composer/display";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readMonthPredictionEvidence } from "@/server/phase2/month-prediction-evidence";
import { countedWorkMeals } from "@/server/phase2/objective-activity-facts";
import { AllocationWorkspace, ClosedAllocation } from "./allocation-workspace";
import styles from "./allocation.module.css";

export async function MonthAllocationPage({ searchParams, consumables = false }: { searchParams: Promise<{ month?: string | string[] }>; consumables?: boolean }) {
  const [params, auth] = await Promise.all([searchParams, withProductAuthentication(getBootstrapSession)]);
  const { context, session } = auth;
  if (!context.household) notFound();
  const current = planningDate(context.household.timezone).slice(0, 7);
  if (typeof params.month !== "string") redirect(consumables ? consumablesHref(current) : goalsHref(current));
  const month = params.month;
  if (!isWorkspaceMonth(month)) notFound();
  const closed = month < current || context.periods.some(period => period.month === month + "-01" && period.isClosed);
  const available = forecastWindowMonths.includes(month);
  let content;
  if (closed && consumables) {
    const { settings } = await readMonthGoalSettings(session.supabase, context.household.householdId, month);
    content = <ClosedConsumables plan={settings.allocation?.activityPlan} />;
  } else if (closed) {
    const { settings } = await readMonthGoalSettings(session.supabase, context.household.householdId, month);
    const plan = settings.allocation?.activityPlan;
    const evidence = plan && (plan.activities.adrien || plan.activities.manon)
      ? await readMonthPredictionEvidence(createCanonicalReadClient(), context.household.householdId, month, true,
        { asOfDate: planningDate(context.household.timezone), timezone: context.household.timezone }).catch(() => undefined)
      : undefined;
    const entries = evidence?.currentEconomicEntries.filter(row => row.date.startsWith(month));
    content = <ClosedAllocation settings={settings} workMeals={entries && {
      adrien: countedWorkMeals(entries, "adrien"), manon: countedWorkMeals(entries, "manon"), partial: !!evidence?.limitationCodes?.length,
    }} />;
  } else if (available) {
    const data = await allocationContext(auth, month);
    content = <AllocationWorkspace key={month + data.revision} month={month} facts={data.facts} initial={data.draft}
      saved={data.saved ?? null} revision={data.revision} insights={data.insights} consumables={consumables}
      templates={data.templates.map(template => ({ month: template.month, minimum: template.minimum, envelopes: template.envelopes,
        label: monthLabel(template.month) }))} />;
  } else content = <p>Les prévisions de ce mois sont à établir.</p>;
  return <section className={styles.page} aria-labelledby="allocation-title">
    <AppToolbarContent className={styles.toolbar}><Link href={consumables ? goalsHref(month) : closed ? composerBalanceHref(month) : monthPlanningHref(month)}>
      {consumables ? "Voir les objectifs" : closed ? "Bilan du mois" : "Voir les prévisions"}
    </Link></AppToolbarContent>
    <header className={styles.heading}>
      <h1 id="allocation-title">{consumables ? "Consommables" : "Objectifs du mois"}</h1>
      <p>{monthLabel(month)}</p>
    </header>
    {content}
  </section>;
}

function ClosedConsumables({ plan }: { plan?: ActivityPlan }) {
  const rows = plan ? Object.entries(plan.products).flatMap(([key, row]) =>
    row ? [{ key, label: productReading(key as InventoryKey, plan)?.label, row }] : []) : [];
  return rows.length ? <ul className={styles.changes}>{rows.map(({ key, label, row }) =>
    <li key={key}><span>{label}</span><b>{stockStates[row.state]}</b></li>)}</ul>
    : <p>Aucun suivi de consommable enregistré pour ce mois.</p>;
}
