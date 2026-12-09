import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { goalsHref } from "@/domain/phase2/month-allocation";
import { planningDate } from "@/server/phase2/planning-date";
import { allocationContext, allocationTemplates } from "@/server/phase2/month-allocation-context";
import { composerBalanceHref, forecastWindowMonths, isWorkspaceMonth, monthPlanningHref } from "@/app/mois-a-venir/month-entry";
import { monthLabel } from "@/app/mois-a-venir/composer/display";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { AllocationWorkspace, ClosedAllocation } from "./allocation-workspace";
import styles from "./allocation.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Objectifs du mois" };

export default async function ObjectivesPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const [params, auth] = await Promise.all([searchParams, withProductAuthentication(getBootstrapSession)]);
  const { context, session } = auth;
  if (!context.household) notFound();
  const current = planningDate(context.household.timezone).slice(0, 7);
  if (typeof params.month !== "string") redirect(goalsHref(current));
  const month = params.month;
  if (!isWorkspaceMonth(month)) notFound();
  const closed = month < current || context.periods.some(period => period.month === month + "-01" && period.isClosed);
  const available = forecastWindowMonths.includes(month);
  let content;
  if (closed) {
    const { settings } = await readMonthGoalSettings(session.supabase, context.household.householdId, month);
    content = <ClosedAllocation settings={settings} />;
  } else if (available) {
    const [data, templates] = await Promise.all([
      allocationContext(auth, month),
      allocationTemplates(auth, month).catch(() => []),
    ]);
    content = <AllocationWorkspace key={month + data.revision} month={month} facts={data.facts} initial={data.draft}
      saved={data.saved ?? null} revision={data.revision} insights={data.insights}
      templates={templates.map(template => ({ ...template, label: monthLabel(template.month) }))} />;
  } else content = <p>Les prévisions de ce mois sont à établir.</p>;
  return <section className={styles.page} aria-labelledby="allocation-title">
    <AppToolbarContent className={styles.toolbar}><Link href={closed ? composerBalanceHref(month) : monthPlanningHref(month)}>
      {closed ? "Bilan du mois" : "Voir les prévisions"}
    </Link></AppToolbarContent>
    <header className={styles.heading}>
      <h1 id="allocation-title">Objectifs du mois</h1>
      <p>{monthLabel(month)}</p>
    </header>
    {content}
  </section>;
}
