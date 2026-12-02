import { CreditCard } from "lucide-react";
import { BENEFIT_PROVIDERS, type BenefitProvider } from "@/domain/phase2/benefit-wallets";
import { makeAsOfContext } from "@/server/phase2/forecast-opportunities";
import type { BenefitWalletProjection, BenefitWalletProjections } from "@/server/phase2/benefit-wallet-funding";
import type { ForecastModule } from "./forecast-dashboard";
import { MonthControlLink } from "./month-control-center";
import { ForecastBenefitTicket } from "./forecast-benefit-ticket";
import { day, forecastMoney } from "./forecast-budget";
import styles from "./forecast-benefit-wallets.module.css";

const names: Record<BenefitProvider, string> = { SWILE: "Swile", EDENRED: "Edenred" };

export function forecastBenefitWallets({ wallets, personNames, month, cutoff, firstPurchaseDate, readOnly }: {
  wallets: BenefitWalletProjections;
  personNames: Readonly<Record<string, string>>;
  month: string;
  cutoff: string;
  firstPurchaseDate?: string;
  readOnly?: boolean;
}): ForecastModule {
  const { monthStart, monthEnd } = makeAsOfContext(month, cutoff);
  const start = firstPurchaseDate ?? (cutoff > monthStart ? cutoff : monthStart);
  const models = BENEFIT_PROVIDERS.map(provider => {
    const wallet = wallets[provider];
    return { wallet, provider, name: names[provider],
      holder: wallet.ownerPersonId ? personNames[wallet.ownerPersonId] ?? null : null };
  });
  return {
    id: "benefit-wallets", title: "Titres-restaurant", icon: "restaurant", variant: "plan",
    rows: [{ id: "benefit-ticket", label: "Simuler un panier", readout: <span className={styles.overview}>
      <span className={styles.cards}>{models.map(({ wallet, provider, name, holder }) => {
        const remaining = wallet.mealsForecastAvailable ? wallet.remainingCapacityAfterForecast.central : null;
        const balance = wallet.currentBalanceKnowledge;
        return <span key={provider} data-benefit-provider={provider} className={styles.card}>
          <span className={styles.cardName}><CreditCard aria-hidden size={16} /><b>{name}</b>
            <span>{holder ?? "Titulaire à confirmer"}</span></span>
          <span className={styles.cardBalance}><span>Solde au {day(balance.asOfDate)}</span>
            <strong>{forecastMoney(balance.amount)}</strong></span>
          <span className={styles.cardNumbers}>
            <span>Achats déjà réservés <b>{forecastMoney(wallet.plannedReserved)}</b></span>
            <span>Repas estimés <b>{forecastMoney(wallet.mealsForecastAvailable && balance.amount !== null ? wallet.forecastExpectedUse.central : null)}</b></span>
            <span>Encore utilisables <b>{forecastMoney(remaining)}</b></span>
          </span>
        </span>;
      })}</span>
      <span className={styles.hint}>{start <= monthEnd ? "Simuler un panier" : "Voir le financement du mois"}</span>
    </span>, detail: <>
      {start <= monthEnd && <ForecastBenefitTicket firstDate={start} lastDate={monthEnd}
        wallets={models.map(({ wallet, provider, name, holder }) => ({
          provider, name, holder, availability: wallet.additionalPurchaseByDate,
          dailyCap: wallet.policy.dailyCap, policy: wallet.policy,
        }))} />}
      <div className={styles.fundingDetails}>
        {models.map(({ wallet, provider, name }) => <WalletFundingNote key={provider} wallet={wallet} name={name} readOnly={readOnly} />)}
      </div>
    </> }],
  };
}

function WalletFundingNote({ wallet, name, readOnly }: { wallet: BenefitWalletProjection; name: string; readOnly?: boolean }) {
  const balanceUnknown = wallet.currentBalanceKnowledge.amount === null;
  const futureLoadingDate = Number(wallet.futureKnownLoading) > 0 ? wallet.expectedLoading?.expectedDate : null;
  if (!futureLoadingDate && (!balanceUnknown || readOnly && !wallet.latestObservation)) return null;
  return <section aria-label={name}>
    <strong>{name}</strong>
    {futureLoadingDate && <span>Chargement prévu le {day(futureLoadingDate)} <b>{forecastMoney(wallet.futureKnownLoading)}</b></span>}
    {balanceUnknown && wallet.latestObservation &&
      <span>Dernier solde connu <b>{forecastMoney(wallet.latestObservation.amount)} · {day(wallet.latestObservation.asOfDate)}</b></span>}
    {balanceUnknown && !readOnly && <MonthControlLink section="update" focus={wallet.provider} className={styles.update}>
      Renseigner le solde {name}
    </MonthControlLink>}
  </section>;
}
