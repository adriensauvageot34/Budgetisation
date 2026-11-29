import type { CSSProperties, ReactNode } from "react";
import { budgetStagePositions, difference, type BudgetJourney, type ForecastDecision, type ForecastStage } from "@/server/phase2/forecast-budget-presentation";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import { plannedDayLabel } from "./composer/display";
import { ForecastFacts, ForecastStatuses, type ForecastModule } from "./forecast-dashboard";
import { ForecastRoom } from "./forecast-room";
import { previewForecastExtra } from "./forecast-extra-action";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const forecastMoney = (amount: string | number | null) => amount === null ? "À confirmer" : euros.format(Number(amount));
export const day = (date: string | null) => (date ? plannedDayLabel(date) : null) ?? "Date à confirmer";

const stages: Record<ForecastStage, { label: string; short: string; icon: ClayIconName; anchor?: string; variable?: boolean; tone: "income" | "cost" | "reserve" | "margin" }> = {
  resources: { label: "Ressources du mois", short: "Ressources", icon: "expenses", anchor: "resources-title", tone: "income" },
  fixed: { label: "Charges fixes du mois", short: "Charges fixes", icon: "housing", anchor: "outflows-title", tone: "cost" },
  groceries: { label: "Courses alimentaires", short: "Courses", icon: "groceries", variable: true, tone: "cost" },
  "tobacco-vape": { label: "Tabac et vape", short: "Tabac", icon: "tobacco", variable: true, tone: "cost" },
  essential: { label: "Autres dépenses du quotidien", short: "Autre quotidien", icon: "car", anchor: "necessary-title", variable: true, tone: "cost" },
  savings: { label: "Cagnottes réservées", short: "Cagnottes", icon: "savings", tone: "reserve" },
  optional: { label: "Activités et dépenses variables", short: "Activités", icon: "activity", anchor: "flexible-title", variable: true, tone: "cost" },
  projects: { label: "Supplément des achats prévus", short: "Achats en plus", icon: "purchase", tone: "cost" },
  margin: { label: "Projection de fin de mois", short: "Marge finale", icon: "overview", tone: "margin" },
};

export function budgetModule(journey: BudgetJourney, notes: Partial<Record<ForecastStage, string>>, details: Partial<Record<ForecastStage, ReactNode>>): ForecastModule {
  const positions = budgetStagePositions(journey.amounts);
  const partial = journey.amounts.resources === null || journey.amounts.margin === null;
  const bounds = positions.flatMap(term => term.span ? [term.span.start, term.span.end] : []);
  const min = Math.min(0, ...bounds), max = Math.max(0, ...bounds);
  const at = (amount: number) => max === min ? 0 : 100 * (amount - min) / (max - min);
  return { id: "journey", title: "Parcours du budget", note: "Les suppléments des postes sont regroupés dans « Achats en plus ».", icon: "overview", variant: "journey",
    outlook: journey.range && journey.range.expensive !== journey.range.quiet ? <dl className={styles.scenarioMarks} aria-label="Marge selon le scénario">
      {([["Mois plus coûteux", journey.range.expensive], ["Habituel", journey.range.usual], ["Mois calme", journey.range.quiet]] as const)
        .map(([label, amount]) => <div key={label} data-negative={Number(amount) < 0 || undefined}>
          <dt>{label}</dt><dd>{forecastMoney(amount)}</dd>
        </div>)}
    </dl> : undefined,
    rows: positions.map((position, index) => {
      const { id, amount, span } = position;
      const stage = stages[id];
      const previous = positions[index - 1]?.span;
      return {
        id, label: stage.label, shortLabel: stage.short, illustration: stage.icon, anchor: stage.anchor, value: (stage.tone !== "income" && stage.tone !== "margin" && Number(amount) > 0 ? "−" : "") + forecastMoney(amount),
        scope: stage.variable && Number(journey.evidence?.[id]?.planned) > 0 && Number(journey.amounts.projects) > 0 ? "Hors suppléments" : undefined,
        note: notes[id], evidence: journey.evidence?.[id], detail: details[id],
        step: span && { from: at(span.start), to: at(span.end), zero: at(0), tone: stage.tone,
          continues: positions[index + 1]?.span !== undefined,
          previous: previous ? at(previous.end) : undefined,
          balance: forecastMoney(partial && stage.tone !== "income" ? Math.abs(span.end) : span.end), partial },
      };
    }) };
}

export function ForecastBudgetSummary({ month, cutoff, journey, decision, current, simulation, warning, actions, composerHref }: {
  month: string; cutoff: string; journey: BudgetJourney; decision: ForecastDecision; current: boolean; simulation?: boolean;
  warning?: string; actions?: ReactNode; composerHref?: string;
}) {
  const range = journey.range;
  const unpriced = decision.unpriced ? decision.unpriced + (decision.unpriced === 1 ? " carte à chiffrer" : " cartes à chiffrer") : undefined;
  const margin = journey.amounts.margin;
  const committed = decision.commitments;
  return <header className={styles.budgetHeader}>
    <div className={styles.controls}>
      <div className={styles.intro}>
        <h2>Prévisions <span>{month}</span></h2>
        <p>{simulation ? "Simulation au" : current ? "Point au" : "Référence au"} <time dateTime={cutoff}>{day(cutoff)}</time>{warning && <> · {warning}</>}</p>
      </div>
      {actions}
    </div>
    <div className={styles.figures}>
      <div className={styles.milestone} data-figure="essential">
        <ClayIcon className={styles.figureIcon} name="housing" size={60} />
        <h3>À assurer</h3>
        <strong>{forecastMoney(decision.essentialRemaining)}</strong>
        <small>{current ? "Charges et quotidien encore à couvrir" : "Charges et quotidien estimés"}</small>
        {current && journey.observed !== null && <small>{forecastMoney(journey.observed)} déjà observés dans la projection</small>}
      </div>
      <div className={styles.milestone} data-figure="engaged">
        <ClayIcon className={styles.figureIcon} name="savings" size={60} />
        <h3>Déjà engagé</h3>
        <ForecastStatuses evidence={committed} showZero />
        {decision.savings !== "0.00" && <small>Cagnottes réservées <b>{forecastMoney(decision.savings)}</b></small>}
        {unpriced && <small>{unpriced}</small>}
      </div>
      <div className={styles.roomColumn}>
        <ForecastRoom margin={margin} bankEnd={decision.bankEnd}
          warning={margin === null ? "Des montants restent à confirmer" : unpriced ? "Estimation provisoire" : undefined}
          range={range ? [range.expensive, range.quiet] : null} composerHref={composerHref}
          previewAction={previewForecastExtra.bind(null, margin, decision.bankEnd)} />
        {decision.restaurantEstimate !== null && <p className={styles.restaurantRepere}>
          <ClayIcon name="activity" size={22} /><span>Restaurants et livraisons déjà estimés dans le budget</span>
          <strong>{forecastMoney(decision.restaurantEstimate)}</strong>
        </p>}
      </div>
    </div>
  </header>;
}

export function ForecastScenarios({ journey, children }: { journey: BudgetJourney; children?: ReactNode }) {
  const range = journey.range;
  return <>
    {range && <ForecastFacts rows={[[ "Mois plus coûteux", forecastMoney(range.expensive) ],
      [ "Habituel", forecastMoney(range.usual) ], [ "Mois calme", forecastMoney(range.quiet) ]]} />}
    {children}
  </>;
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
