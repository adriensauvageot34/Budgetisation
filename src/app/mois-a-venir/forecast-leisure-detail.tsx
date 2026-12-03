import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import type { ForecastLeisureDetail, LeisureType } from "@/server/phase2/forecast-leisure-detail";
import { forecastMoney } from "./forecast-budget";
import { ForecastStatuses } from "./forecast-dashboard";
import styles from "./forecast-leisure-detail.module.css";

const visuals: Record<LeisureType, { label: string; icon: ClayIconName }> = {
  restaurant: { label: "Restaurants", icon: "restaurant" },
  takeaway: { label: "Fast-food et livraisons", icon: "delivery" },
  bar: { label: "Bars et apéros", icon: "bar" },
  night: { label: "Soirées et événements", icon: "night" },
  activity: { label: "Activités et loisirs", icon: "activity" },
  clothing: { label: "Vêtements", icon: "clothing" },
  gift: { label: "Cadeaux", icon: "savings" },
  other: { label: "Autres achats", icon: "purchase" },
};

function priceRange(value: { low: string; high: string }) {
  return value.low === value.high ? forecastMoney(value.low) : `${forecastMoney(value.low)} à ${forecastMoney(value.high)}`;
}

export function ForecastLeisureTiles({ rows }: { rows: readonly ForecastLeisureDetail[] }) {
  if (!rows.length) return null;
  return <section className={styles.module} data-adaptive-detail-layout aria-label="Repères par type de sortie ou d’achat">
    <header>
      <h3>Combien coûtent vos sorties et achats&nbsp;?</h3>
      <p>Les fourchettes couvrent la moitié centrale des montants observés. Le repère mensuel concerne les mois où cette dépense a été relevée.</p>
    </header>
    <ul className={styles.tiles} aria-label="Fourchettes par type de dépense" tabIndex={0}>
      {rows.map(row => {
        const { label, icon } = visuals[row.type];
        return <li key={row.type} className={styles.tile} data-leisure-type={row.type}>
          <div className={styles.title}><ClayIcon name={icon} size={38} /><h4>{label}</h4></div>
          <dl className={styles.prices}>
            {row.transaction ? <div className={styles.primary}>
              <dt>Par paiement</dt><dd>{priceRange(row.transaction)}</dd>
              <small>Repère médian {forecastMoney(row.transaction.central)} · {row.payments} paiements</small>
            </div> : <div className={styles.primary}><dt>Par paiement</dt><dd className={styles.sparse}>Historique limité</dd></div>}
            {row.monthly && <div className={styles.month}>
              <dt>Par mois avec achat</dt><dd>{priceRange(row.monthly)}</dd><small>{row.months} mois observés</small>
            </div>}
          </dl>
          {(row.observed !== null || row.planned !== null || row.reserved !== null || row.unpriced > 0) && <div className={styles.statuses} aria-label="Ce mois-ci">
            {row.observedPartial && row.observed !== null && <small>Au moins {forecastMoney(row.observed)} observés</small>}
            <ForecastStatuses evidence={{ paid: row.observedPartial ? null : row.observed, planned: row.planned, pending: row.reserved }} compact />
            {row.unpriced > 0 && <small>{row.unpriced} {row.unpriced === 1 ? "carte à chiffrer" : "cartes à chiffrer"}</small>}
          </div>}
        </li>;
      })}
    </ul>
  </section>;
}
