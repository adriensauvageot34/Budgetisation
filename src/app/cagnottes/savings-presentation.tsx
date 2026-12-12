import Image from "next/image";
import { savingsMoney, savingsProjects, savingsProgressPercent, savingsTravelTopics, summarizeSavingsGoals,
  type SavingsGoal, type SavingsProject, type SavingsTravelTopic } from "@/domain/phase2/savings-goals";
import styles from "./savings.module.css";

export const projectArt: Record<SavingsProject, string> = {
  birthday: "/planned-visuals/builder/clay/social/birthday.webp",
  christmas: "/planned-visuals/composer/presets/gift-present.webp",
  travel: "/planned-visuals/builder/clay/intent/travel.webp",
  other: "/analyse-globale/clay/expenses.webp",
};

const travelArt: Record<SavingsTravelTopic, string> = {
  flights: "/planned-visuals/builder/clay/transport/plane.webp",
  bags: "/planned-visuals/builder/clay/clothing/bag.webp",
  equipment: "/analyse-globale/clay/categories.webp",
  documents: "/cagnottes/clay/passport.webp",
  other: projectArt.travel,
};

export const savingsProjectKeys = Object.keys(savingsProjects) as SavingsProject[];
export const savingsTravelTopicKeys = Object.keys(savingsTravelTopics) as SavingsTravelTopic[];

export function goalArt(goal: SavingsGoal) {
  return goal.project === "travel" ? travelArt[goal.travelTopic ?? "other"] : projectArt[goal.project];
}

export function FundingTrack({ budget, funded, planned, label }: {
  budget: number; funded: number; planned: number; label: string;
}) {
  const percent = savingsProgressPercent(funded, budget);
  if (percent === null) return null;
  return <div className={styles.track} role="progressbar" aria-label={label} aria-valuenow={percent}
    aria-valuemin={0} aria-valuemax={100}
    aria-valuetext={`${savingsMoney(funded)} financés sur ${savingsMoney(budget)} · ${savingsMoney(planned)} prévus`}>
    <span style={{ width: `${100 * Math.min(budget, funded) / budget}%` }} />
    <span style={{ width: `${100 * Math.min(Math.max(0, budget - funded), planned) / budget}%` }} />
  </div>;
}

function ProjectAmounts({ total }: { total: ReturnType<typeof summarizeSavingsGoals> }) {
  return <dl className={styles.projectTotals}>
    <div><dt>{total.unpriced && total.budget ? "Budget cible chiffré" : "Budget cible"}</dt>
      <dd>{total.budget || !total.unpriced ? savingsMoney(total.budget) : "À chiffrer"}</dd></div>
    <div><dt>Déjà acheté</dt><dd>{savingsMoney(total.purchased)}</dd></div>
    <div><dt>Disponible sur le livret</dt><dd>{savingsMoney(total.saved)}</dd></div>
    <div data-funding-remainder><dt>{total.unpriced && total.budget ? "Reste sur les postes chiffrés" : "Reste à financer"}</dt>
      <dd data-budget-amount="comparison">{total.unpriced && !total.budget ? "À chiffrer" : savingsMoney(total.remaining)}</dd></div>
  </dl>;
}

function ProgressSummary({ total, label }: { total: ReturnType<typeof summarizeSavingsGoals>; label: string }) {
  const pending = total.unpriced > 0;
  const pricedCovered = pending && total.percent === 100 && total.remaining === 0;
  return <div className={styles.projectProgress}>
    {pending && <p className={styles.fundingUnknown}>
      <strong>Financement global à déterminer</strong>
      <span>{total.unpriced} {total.unpriced === 1 ? "poste à chiffrer" : "postes à chiffrer"}</span>
    </p>}
    <p>
      {total.percent !== null && <span>{pricedCovered ? "Postes chiffrés couverts" : `${total.percent} % financés${pending ? " sur les postes chiffrés" : ""}`}</span>}
      {total.count > 0 && <span className={styles.purchaseCount}>{total.completed} sur {total.count} {total.count > 1 ? "achats terminés" : "achat terminé"}</span>}
      {total.estimated > 0 && <span>{total.estimated} {total.estimated === 1 ? "budget estimé" : "budgets estimés"}</span>}
      {total.optional > 0 && <span>{total.optional} {total.optional === 1 ? "poste facultatif" : "postes facultatifs"}</span>}
      {total.exceeded > 0 && <span className={styles.overrun}>{savingsMoney(total.exceeded)} de dépassement</span>}
    </p>
    <FundingTrack budget={total.budget} funded={total.covered} planned={total.plannedWithinTarget}
      label={`${pending ? "Financement des postes chiffrés" : "Financement"} · ${label}`} />
  </div>;
}

export function ProjectSummary({ project, goals, season, compact, matching }: {
  project: SavingsProject; goals: readonly SavingsGoal[]; season?: number; compact?: boolean; matching?: number;
}) {
  const total = summarizeSavingsGoals(goals);
  return <header className={styles.projectHeader} data-compact={compact || undefined}>
    {!compact && <div className={styles.projectHeading}>
      <h2>{savingsProjects[project]}{season && ` ${season}`}</h2>
      {matching !== undefined && <span>{matching} {matching === 1 ? "poste" : "postes"}</span>}
    </div>}
    <ProjectAmounts total={total} />
    <ProgressSummary total={total} label={savingsProjects[project]} />
  </header>;
}

export function TravelTopicSummary({ topic, goals }: { topic: SavingsTravelTopic; goals: readonly SavingsGoal[] }) {
  const total = summarizeSavingsGoals(goals);
  return <header className={styles.topicHeader}>
    <div className={styles.topicTitle}>
      <Image src={travelArt[topic]} alt="" width={46} height={46} unoptimized />
      <h3 id={`voyage-${topic}`}>{savingsTravelTopics[topic]}</h3>
    </div>
    <ProjectAmounts total={total} />
    <ProgressSummary total={total} label={savingsTravelTopics[topic]} />
  </header>;
}
