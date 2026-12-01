import type { ReactNode } from "react";
import Link from "next/link";
import { difference, forecastBudgetReading, type BudgetJourney, type ForecastDecision, type ForecastStage } from "@/server/phase2/forecast-budget-presentation";
import type { ClayIconName } from "@/components/layout/clay-icon";
import { monthLabel, plannedDayLabel } from "./composer/display";
import { type ForecastModule, type ForecastRow } from "./forecast-dashboard";
import { ForecastDiagnosis, ForecastHeaderPopover } from "./forecast-decision";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import type { ForecastCashPath } from "@/domain/phase2/forecast-trial";
import { ForecastRoom } from "./forecast-room";
import { previewForecastExtra } from "./forecast-extra-action";
import type { CardTrackingSummary } from "@/server/phase2/card-tracking";
import type { ForecastRange } from "@/server/phase2/month-forecast";
import { composerKanbanHref } from "./month-entry";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const forecastMoney = (amount: string | number | null) => amount === null ? "À confirmer" : euros.format(Number(amount));
export const day = (date: string | null) => (date ? plannedDayLabel(date) : null) ?? "Date à confirmer";

const stageLabels: Record<ForecastStage, { label: string; icon: ClayIconName; anchor?: string }> = {
  resources: { label: "Ressources du mois", icon: "expenses", anchor: "resources-title" },
  fixed: { label: "Charges fixes", icon: "housing", anchor: "outflows-title" },
  groceries: { label: "Courses alimentaires", icon: "groceries" },
  "tobacco-vape": { label: "Tabac et vape", icon: "tobacco" },
  vehicle: { label: "Voiture", icon: "car", anchor: "necessary-title" },
  license: { label: "Permis de conduire", icon: "car" },
  essential: { label: "Autre quotidien indispensable", icon: "housing", anchor: "necessary-title" },
  "work-adrien": { label: "Adrien", icon: "profiles" },
  "work-manon": { label: "Manon", icon: "profiles" },
  leisure: { label: "Sorties, restos et loisirs", icon: "activity", anchor: "flexible-title" },
  savings: { label: "Cagnottes réservées", icon: "savings" },
  optional: { label: "Activités et habitudes facultatives", icon: "activity", anchor: "flexible-title" },
  projects: { label: "Achats et sorties prévus", icon: "purchase" },
  margin: { label: "Tester un nouvel achat", icon: "overview" },
};

export function budgetModules(journey: BudgetJourney, notes: Partial<Record<ForecastStage, string>>,
  details: Partial<Record<ForecastStage, ReactNode>>, modulating: boolean, labels: Partial<Record<ForecastStage, string>> = {}): ForecastModule[] {
  const steps = forecastBudgetReading(journey.amounts);
  const specific = steps.some(step => step.id === "leisure");
  function row(id: ForecastStage): ForecastRow {
    const { label, icon, anchor } = stageLabels[id];
    return { id, label: labels[id] ?? (id === "optional" && specific ? "Autres achats et dépenses" : label),
      anchor: id === "optional" && specific ? undefined : id === "essential" && journey.amounts.vehicle !== undefined ? undefined : anchor,
      illustration: icon, budget: steps.find(step => step.id === id),
      note: notes[id], evidence: journey.evidence?.[id], evidenceTotal: journey.amounts[id], detail: details[id] };
  }
  const work = (["work-adrien", "work-manon"] as const).filter(id => id in journey.amounts);
  return [
    { id: "funding", title: "Budget du mois", icon: "overview", variant: "plan",
      rows: [row("resources"), row("fixed")] },
    { id: "essentials", title: "Charges contraintes", icon: "housing", variant: "plan",
      rows: [row("groceries"), row("tobacco-vape"),
        ...(["vehicle", "license"] as const).filter(id => id in journey.amounts).map(row),
        ...(journey.amounts.essential !== "0.00" || journey.amounts.vehicle === undefined ? [row("essential")] : [])] },
    ...(work.length ? [{ id: "work", title: "Dépenses liées au travail", icon: "profiles", variant: "plan", rows: work.map(row) } satisfies ForecastModule] : []),
    { id: "flex", title: specific ? "Dépenses plaisir" : "Activités et habitudes", icon: "activity", variant: "plan",
      rows: [row(specific ? "leisure" : "optional")] },
    { id: "commitments", title: specific ? "Autres dépenses et réservations" : "Déjà décidé", icon: "events", variant: "plan",
      rows: [...(specific && journey.amounts.optional !== "0.00" ? [row("optional")] : []), row("projects"), row("savings")] },
    ...(!modulating ? [{ id: "purchase", title: "Achats en plus", icon: "purchase", variant: "plan", rows: [row("margin")] } satisfies ForecastModule] : []),
  ];
}

export function ForecastBudgetSummary({ month, cutoff, journey, decision, cash, resources = [], tracking, spending, bankSpending, laterSpending, current, simulation, archived, warning, actions, bankMovement }: {
  month: string; cutoff: string; journey: BudgetJourney; decision: ForecastDecision; cash: ForecastCashPath;
  resources?: readonly string[]; tracking: CardTrackingSummary; spending: ForecastRange; bankSpending: string | null;
  laterSpending?: string | null;
  current: boolean; simulation?: boolean; archived?: boolean;
  bankMovement?: { net: string; transfers: string };
  warning?: string; actions?: ReactNode;
}) {
  const range = journey.range;
  return <AppToolbarContent className={styles.budgetHeader}>
    <section className={styles.headerMetrics} data-forecast-toolbar aria-label="Synthèse des prévisions">
    <h2 className="sr-only">Prévisions <span>{monthLabel(month)}</span></h2>
    <ForecastDiagnosis compact month={month} cutoff={cutoff} simulation={simulation} margin={journey.amounts.margin} range={range ? [range.expensive, range.quiet] : null}
      cash={cash} bankEnd={decision.bankEnd} bankMovement={bankMovement}
      resourceNames={resources} unpriced={decision.unpriced} reserved={decision.reserved}
      restaurant={decision.restaurantEstimate} action={{ id: "margin", label: "Tester un montant" }}
      overview={<>
        <Link className={styles.snapshotCounters} data-forecast-card-counts href={composerKanbanHref(month, simulation && month === "2026-11", archived)} prefetch={false}>
          <span>Cartes du mois <span aria-hidden>↗</span></span>
          <span><b>{tracking.future}</b> à venir <b>{tracking.overdue}</b> date passée <b>{tracking.validated}</b> validées</span>
        </Link>
        <div className={styles.snapshotSpending} data-forecast-spending>
          <div><span>{bankMovement ? "Dépenses réelles du mois" : "Dépenses estimées"}</span><strong>{spending.low !== null && spending.high !== null && spending.low !== spending.high
            ? <>{forecastMoney(spending.low)} – {forecastMoney(spending.high)}</> : forecastMoney(spending.central)}</strong></div>
          {bankMovement ? <div><span>Débitées après le 15</span><strong>{forecastMoney(laterSpending ?? null)}</strong></div>
            : <div title="Montants déclarés réalisés, encore sans rapprochement"><span>Validées par vous</span><strong>{forecastMoney(tracking.humanAmount)}</strong></div>}
          <div><span>{bankMovement ? "Débitées au 15 juil." : "Confirmées en banque"}</span><strong>{forecastMoney(bankSpending)}</strong></div>
        </div>
      </>} />
    {actions && <ForecastHeaderPopover label="Options du mois">
      <div className={styles.headerOptions}>
        <small>{bankMovement ? "Relecture au" : simulation ? "Point de simulation" : current ? "Point au" : "Référence au"} <time dateTime={cutoff}>{day(cutoff)}</time>
          {warning && !simulation && <> · {warning}</>}</small>
        {actions}
      </div>
    </ForecastHeaderPopover>}
    </section>
  </AppToolbarContent>;
}

export function ForecastTryPurchase({ journey, decision, composerHref }: { journey: BudgetJourney; decision: ForecastDecision; composerHref?: string }) {
  const range = journey.range;
  return <ForecastRoom margin={journey.amounts.margin} bankEnd={decision.bankEnd}
    range={range ? [range.expensive, range.quiet] : null} composerHref={composerHref}
    previewAction={previewForecastExtra} />;
}

export function ForecastComparison({ reference, projected, realized = false }: {
  reference: { low: string | number | null; central: string | number | null; high: string | number | null }; projected: string; realized?: boolean;
}) {
  const delta = difference(projected, reference.central);
  if (delta === null) return null;
  const current = Number(projected), low = Number(reference.low ?? reference.central), high = Number(reference.high ?? reference.central);
  const min = Math.min(low, current), max = Math.max(high, current);
  const at = (amount: number) => max === min ? 50 : 8 + (amount - min) / (max - min) * 84;
  return <figure className={styles.comparison}>
    <figcaption><strong>{forecastMoney(projected)} {realized ? "débités" : "projetés"}</strong><span>{Number(delta) === 0 ? "Au niveau du repère" : (Number(delta) > 0 ? "+" : "") + forecastMoney(delta) + " face au repère"}</span></figcaption>
    {max > min && <div aria-hidden="true" className={styles.referenceTrack}>
      <i style={{ left: at(low) + "%", width: (at(high) - at(low)) + "%" }} />
      <b style={{ left: at(current) + "%" }} />
    </div>}
    <small>{low === high ? "Repère habituel " + forecastMoney(reference.central) : "Fourchette habituelle " + forecastMoney(low) + " – " + forecastMoney(high)}</small>
  </figure>;
}
