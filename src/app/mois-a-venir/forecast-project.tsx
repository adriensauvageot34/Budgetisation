import { ArrowUpRight, PiggyBank } from "lucide-react";
import { savingsMoney } from "@/domain/phase2/savings-goals";
import type { ForecastSavingsProject } from "@/server/phase2/forecast-savings";
import type { ForecastSavingsPayment } from "@/server/phase2/savings-goals";
import { day } from "./forecast-budget";
import { forecastGoalHref, forecastPaymentHref } from "./forecast-links";
import { ForecastBreakdown } from "./forecast-breakdown";
import { ForecastJump } from "./forecast-decision";
import { ForecastReservationTrial } from "./forecast-connections";
import { forecastWindowMonths } from "./month-entry";
import styles from "./forecast-connections.module.css";

export function ForecastProject({ project, payments, month, origin, canMove, cards = [], assignedToPurchases }: {
  project: ForecastSavingsProject;
  payments: readonly ForecastSavingsPayment[];
  month: string;
  origin: string;
  canMove: boolean;
  cards?: readonly { id: string; label: string }[];
  assignedToPurchases?: string;
}) {
  const destinations = forecastWindowMonths.filter(value => value > month
    && (!project.fundingDate || value <= project.fundingDate.slice(0, 7)));
  const reservation = project.reservations.length === 1 ? project.reservations[0] : undefined;
  return <section className={styles.goal} data-forecast-project>
    <header><PiggyBank size={16} aria-hidden /><strong>{project.label}</strong>
      <a href={forecastGoalHref(month, project.id, origin, reservation?.id)}>Ouvrir la cagnotte <ArrowUpRight size={12} aria-hidden /></a></header>
    <div className={styles.readouts}>
      <div><span>Réservé ce mois</span><strong>{savingsMoney(project.reserved + (project.recurring?.toReserve ?? 0))}</strong></div>
      <div><span>Encore sur le livret</span><strong>{savingsMoney(project.saved)}</strong></div>
      <div><span>{project.fundingDate ? "À financer d’ici le " + day(project.fundingDate) : "Reste à financer"}</span>
        <strong>{project.fundingDate ? project.gap === null ? "À confirmer" : savingsMoney(project.gap)
          : project.remaining === null ? "À chiffrer" : savingsMoney(project.remaining)}</strong></div>
    </div>
    {project.recurring && <p>Versement Voyage de {savingsMoney(project.recurring.target)} par mois. La part encore à réserver est protégée dans le budget.</p>}
    {assignedToPurchases && Number(assignedToPurchases) > 0 && <p>{savingsMoney(Math.round(Number(assignedToPurchases) * 100))} de cette réservation couvrent des achats prévus.</p>}
    {(payments.length > 0 || cards.length > 0) && <ForecastProjectPayments month={month} projectId={project.id} payments={payments} origin={origin} cards={cards} />}
    {canMove && project.eligible && destinations.length > 0 && (reservation
      ? <ForecastReservationTrial project={project} month={month} origin={origin} reservationId={reservation.id}
        available={reservation.cents} destination={{ first: destinations[0]!, last: destinations.at(-1)! }} />
      : project.reservations.length > 1 && <ForecastBreakdown rows={project.reservations.map(row => ({
        id: row.id, label: "Réservation", value: savingsMoney(row.cents),
        detail: <ForecastReservationTrial project={project} month={month} origin={origin} reservationId={row.id}
          available={row.cents} destination={{ first: destinations[0]!, last: destinations.at(-1)! }} />,
      }))} />)}
  </section>;
}

export function ForecastProjectPayments({ payments, month, origin, projectId, cards = [] }: {
  payments: readonly ForecastSavingsPayment[];
  month: string; origin: string; projectId: string;
  cards?: readonly { id: string; label: string }[];
}) {
  if (!payments.length && !cards.length) return null;
  return <section className={styles.goal} aria-label="Achats liés à la cagnotte">
    <header><strong>Achats liés</strong>
      {payments.length > 3 && <a href={forecastGoalHref(month, projectId, origin)}>Voir les {payments.length} paiements dans Cagnottes</a>}</header>
    <ul className={styles.paymentList}>{payments.slice(0, 3).map(payment => {
      const href = forecastPaymentHref(payment.date, payment.operationId, origin);
      return <li key={payment.operationId}><span>{day(payment.date)} · {payment.label}</span><b>{savingsMoney(payment.cents)}</b>
        {href && <a href={href}>Voir le paiement <ArrowUpRight size={12} aria-hidden /></a>}</li>;
    })}</ul>
    {cards.length > 0 && <div className={styles.goalLinks}>{cards.map(card =>
      <ForecastJump key={card.id} row="projects" item={card.id}>Voir {card.label} dans Prévisions</ForecastJump>)}</div>}
  </section>;
}
