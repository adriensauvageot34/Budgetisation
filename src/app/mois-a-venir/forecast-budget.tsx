import type { CSSProperties, ReactNode } from "react";
import { difference, total, type BudgetJourney, type ForecastDecision, type ForecastStage } from "@/server/phase2/forecast-budget-presentation";
import type { ClayIconName } from "@/components/layout/clay-icon";
import { monthLabel, plannedDayLabel } from "./composer/display";
import { type ForecastModule, type ForecastRow } from "./forecast-dashboard";
import { ForecastDiagnosis } from "./forecast-decision";
import type { ForecastBudgetWindow, ForecastCashPath } from "@/domain/phase2/forecast-trial";
import { ForecastRoom } from "./forecast-room";
import { previewForecastExtra } from "./forecast-extra-action";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const forecastMoney = (amount: string | number | null) => amount === null ? "À confirmer" : euros.format(Number(amount));
export const day = (date: string | null) => (date ? plannedDayLabel(date) : null) ?? "Date à confirmer";

const stageLabels: Record<ForecastStage, { label: string; icon: ClayIconName; anchor?: string }> = {
  resources: { label: "Ressources du mois", icon: "expenses", anchor: "resources-title" },
  fixed: { label: "Charges fixes", icon: "housing", anchor: "outflows-title" },
  groceries: { label: "Courses alimentaires", icon: "groceries" },
  "tobacco-vape": { label: "Tabac et vape", icon: "tobacco" },
  essential: { label: "Autre quotidien indispensable", icon: "car", anchor: "necessary-title" },
  savings: { label: "Cagnottes réservées", icon: "savings" },
  optional: { label: "Activités et habitudes facultatives", icon: "activity", anchor: "flexible-title" },
  projects: { label: "Achats et sorties prévus", icon: "purchase" },
  margin: { label: "Tester un nouvel achat", icon: "overview" },
};

export function budgetModules(journey: BudgetJourney, decision: ForecastDecision, notes: Partial<Record<ForecastStage, string>>,
  details: Partial<Record<ForecastStage, ReactNode>>, displayed: Partial<Record<ForecastStage, string | null>> = {}, modulating = false): ForecastModule[] {
  function row(id: ForecastStage): ForecastRow {
    const { label, icon, anchor } = stageLabels[id];
    const evidence = id === "projects" ? decision.commitments : journey.evidence?.[id];
    const amount = Object.hasOwn(displayed, id) ? displayed[id] ?? null
      : id === "projects" ? total(decision.commitments.planned ?? null, decision.commitments.pending ?? null) : journey.amounts[id];
    return { id, label, anchor, illustration: icon, value: id === "margin" ? undefined : forecastMoney(amount),
      note: notes[id], evidence, evidenceTotal: amount, detail: details[id] };
  }
  return [
    { id: "essentials", title: modulating ? "À couvrir" : "À assurer", icon: "expenses", variant: "plan",
      value: modulating ? undefined : forecastMoney(decision.essentialRemaining),
      rows: ["fixed", "groceries", "tobacco-vape", "essential"].map(id => row(id as ForecastStage)) },
    { id: "commitments", title: "Déjà décidé", icon: "events", variant: "plan",
      rows: [row("projects"), row("savings")] },
    ...(!modulating ? [{ id: "flex", title: "Ce qui reste à décider", icon: "categories", variant: "plan", rows: [row("optional"), row("margin")] } satisfies ForecastModule] : []),
    { id: "funding", title: "Ressources", icon: "overview", variant: "plan", rows: [row("resources")] },
  ];
}

export function ForecastBudgetSummary({ month, cutoff, journey, decision, cash, remaining, salaries, resources = [], nextAction, current, simulation, warning, actions }: {
  month: string; cutoff: string; journey: BudgetJourney; decision: ForecastDecision; cash: ForecastCashPath;
  remaining?: ForecastBudgetWindow; salaries?: string | null;
  resources?: readonly string[]; nextAction: { id: string; label: string; item?: string }; current: boolean; simulation?: boolean;
  warning?: string; actions?: ReactNode;
}) {
  const range = journey.range;
  return <header className={styles.budgetHeader}>
    <div className={styles.controls}>
      <div className={styles.intro}>
        <h2>Prévisions <span>{monthLabel(month)}</span></h2>
        <p>{simulation ? "Simulation au" : current ? "Point au" : "Référence au"} <time dateTime={cutoff}>{day(cutoff)}</time>{warning && <> · {warning}</>}</p>
      </div>
      {actions}
    </div>
    <ForecastDiagnosis month={month} cutoff={cutoff} margin={journey.amounts.margin} range={range ? [range.expensive, range.quiet] : null}
      cash={cash} remaining={remaining} bankEnd={decision.bankEnd}
      salary={salaries !== undefined ? { total: salaries, fixed: journey.amounts.fixed, afterFixed: difference(salaries, journey.amounts.fixed) } : undefined}
      resourceNames={resources} unpriced={decision.unpriced} reserved={decision.reserved}
      restaurant={decision.restaurantEstimate} action={nextAction} />
  </header>;
}

export function ForecastTryPurchase({ journey, decision, composerHref }: { journey: BudgetJourney; decision: ForecastDecision; composerHref?: string }) {
  const range = journey.range;
  return <ForecastRoom margin={journey.amounts.margin} bankEnd={decision.bankEnd}
    range={range ? [range.expensive, range.quiet] : null} composerHref={composerHref}
    previewAction={previewForecastExtra} />;
}

export function ForecastComparison({ reference, projected }: {
  reference: { low: string | number | null; central: string | number | null; high: string | number | null }; projected: string;
}) {
  const delta = difference(projected, reference.central);
  if (delta === null) return null;
  const current = Number(projected), low = Number(reference.low ?? reference.central), high = Number(reference.high ?? reference.central);
  const min = Math.min(low, current), max = Math.max(high, current);
  const at = (amount: number) => max === min ? 50 : 8 + (amount - min) / (max - min) * 84;
  return <figure className={styles.comparison}>
    <figcaption><strong>{forecastMoney(projected)} projetés</strong><span>{Number(delta) === 0 ? "Au niveau du repère" : (Number(delta) > 0 ? "+" : "") + forecastMoney(delta) + " face au repère"}</span></figcaption>
    {max > min && <div aria-hidden="true" className={styles.referenceTrack}>
      <i style={{ left: at(low) + "%", width: (at(high) - at(low)) + "%" }} />
      <b style={{ left: at(current) + "%" }} />
    </div>}
    <small>{low === high ? "Repère habituel " + forecastMoney(reference.central) : "Fourchette habituelle " + forecastMoney(low) + " – " + forecastMoney(high)}</small>
  </figure>;
}
