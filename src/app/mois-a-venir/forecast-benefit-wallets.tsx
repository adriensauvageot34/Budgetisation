import { CreditCard } from "lucide-react";
import { BENEFIT_PROVIDERS, type BenefitProvider } from "@/domain/phase2/benefit-wallets";
import type { BenefitSpendingPost, BenefitWalletProjection, BenefitWalletProjections } from "@/server/phase2/benefit-wallet-funding";
import type { ForecastRow } from "./forecast-dashboard";
import { ForecastBreakdown } from "./forecast-breakdown";
import { MonthControlLink } from "./month-control-center";
import { ForecastJump } from "./forecast-decision";
import { day, forecastMoney } from "./forecast-budget";
import styles from "./forecast-benefit-wallets.module.css";

const names: Record<BenefitProvider, string> = { SWILE: "Swile", EDENRED: "Edenred" };
const postLabels: Record<BenefitSpendingPost, string> = {
  groceries: "Courses alimentaires", leisure: "Restaurants et sorties", "work-adrien": "Repas au travail · Adrien",
  "work-manon": "Repas au travail · Manon", other: "Autres achats en titres",
};

function usedLabel(amount: string | null, partial: boolean) {
  return amount !== null && partial && Number(amount) > 0 ? "Au moins " + forecastMoney(amount) : forecastMoney(amount);
}

function usable(wallet: BenefitWalletProjection) {
  return wallet.mealsForecastAvailable ? wallet.remainingCapacityAfterForecast.central : wallet.availableCapacity;
}

export function ForecastBenefitWallets({ wallets, personNames, readOnly, loadings }: {
  wallets: BenefitWalletProjections;
  personNames: Readonly<Record<string, string>>;
  readOnly?: boolean;
  loadings: readonly ForecastRow[];
}) {
  const models = BENEFIT_PROVIDERS.map(provider => {
    const wallet = wallets[provider];
    return { wallet, provider, name: names[provider],
      holder: wallet.ownerPersonId ? personNames[wallet.ownerPersonId] ?? null : null };
  });
  return <section className={styles.overview} aria-label="Titres-restaurant du mois">
    <h3>Titres-restaurant</h3>
    <div className={styles.cards}>{models.map(({ wallet, provider, name, holder }) => {
      const activity = wallet.monthlyUse;
      const remaining = usable(wallet);
      return <div key={provider} data-benefit-provider={provider} className={styles.card}>
        <span className={styles.cardName}><CreditCard aria-hidden size={16} /><b>{name}</b>
          <span>{holder ?? "Titulaire à confirmer"}</span></span>
        <span className={styles.cardBalance}>
          <span>{remaining !== null && !wallet.mealsForecastAvailable ? "Avant estimation des repas" : "Reste utilisable ce mois"}</span>
          <strong>{forecastMoney(remaining)}</strong></span>
        <span className={styles.cardNumbers}>
          <span>Utilisés{activity.future ? "" : " au " + day(wallet.currentBalanceKnowledge.asOfDate)}
            <b>{activity.future ? "À venir" : usedLabel(activity.used, activity.partial)}</b></span>
          <span>Prévus sur les cartes <b>{forecastMoney(activity.planned)}</b></span>
          {Number(activity.pending) > 0 && <span>Cartes à rapprocher <b>{forecastMoney(activity.pending)}</b></span>}
        </span>
      </div>;
    })}</div>
    <ForecastBreakdown rows={[{ id: "benefit-usage", label: loadings.length ? "Voir les usages et les chargements" : "Voir les usages du mois",
      detail: <>
        <div className={styles.fundingDetails}>
          {models.map(({ wallet, provider, name }) => <WalletFundingDetails key={provider} wallet={wallet} name={name} readOnly={readOnly} />)}
        </div>
        {loadings.length > 0 && <ForecastBreakdown rows={loadings} />}
      </>,
    }]} />
  </section>;
}

function WalletFundingDetails({ wallet, name, readOnly }: { wallet: BenefitWalletProjection; name: string; readOnly?: boolean }) {
  const balanceUnknown = wallet.currentBalanceKnowledge.amount === null;
  const futureLoadingDate = Number(wallet.futureKnownLoading) > 0 ? wallet.expectedLoading?.expectedDate : null;
  const { posts, partial, future } = wallet.monthlyUse;
  return <section aria-label={name}>
    <strong>{name}</strong>
    <span>Solde au {day(wallet.currentBalanceKnowledge.asOfDate)} <b>{forecastMoney(wallet.currentBalanceKnowledge.amount)}</b></span>
    {futureLoadingDate && <span>Chargement prévu le {day(futureLoadingDate)} <b>{forecastMoney(wallet.futureKnownLoading)}</b></span>}
    {balanceUnknown && wallet.latestObservation &&
      <span>Dernier solde connu <b>{forecastMoney(wallet.latestObservation.amount)} · {day(wallet.latestObservation.asOfDate)}</b></span>}
    {wallet.mealsForecastAvailable && <span>Repas encore estimés <b>{forecastMoney(balanceUnknown ? null : wallet.forecastExpectedUse.central)}</b></span>}
    {Number(wallet.fundingToComplete) > 0 && <span>Financement des cartes à confirmer <b>{forecastMoney(wallet.fundingToComplete)}</b></span>}
    {partial && !future && <small>Historique des paiements incomplet</small>}
    {Object.entries(posts).map(([post, amounts]) => <div key={post} className={styles.postUse}>
      <strong>{postLabels[post as BenefitSpendingPost]}</strong>
      <BenefitUseAmounts amounts={amounts} partial={partial} />
    </div>)}
    {balanceUnknown && !readOnly && <MonthControlLink section="update" focus={wallet.provider} className={styles.update}>
      Renseigner le solde {name}
    </MonthControlLink>}
  </section>;
}

function BenefitUseAmounts({ amounts, partial }: {
  amounts: NonNullable<BenefitWalletProjection["monthlyUse"]["posts"][BenefitSpendingPost]>; partial: boolean;
}) {
  return <span className={styles.useAmounts}>
    {Number(amounts.used) > 0 && <span>{usedLabel(amounts.used, partial)} utilisés</span>}
    {Number(amounts.planned) > 0 && <span>{forecastMoney(amounts.planned)} sur les cartes</span>}
    {Number(amounts.pending) > 0 && <span>{forecastMoney(amounts.pending)} à rapprocher</span>}
  </span>;
}

export function BenefitPostFunding({ wallets, post }: { wallets: BenefitWalletProjections; post: BenefitSpendingPost }) {
  const traced = BENEFIT_PROVIDERS.flatMap(provider => {
    const wallet = wallets[provider], amounts = wallet.monthlyUse.posts[post];
    return amounts ? [{ provider, wallet, amounts }] : [];
  });
  if (!traced.length && post !== "groceries" && post !== "leisure") return null;
  return <section className={styles.budgetFunding} aria-label="Titres-restaurant de ce poste">
    <strong>Titres-restaurant</strong>
    {traced.length ? traced.map(({ provider, wallet, amounts }) => <div className={styles.postUse} key={provider}>
      <strong>{names[provider]}</strong>
      <BenefitUseAmounts amounts={amounts} partial={wallet.monthlyUse.partial} />
    </div>) : <span>Aucun paiement ni montant affecté dans les données disponibles pour ce poste.</span>}
    <ForecastJump row="resources">Reste du mois · {BENEFIT_PROVIDERS.map(provider =>
      names[provider] + " " + forecastMoney(usable(wallets[provider]))).join(" · ")}</ForecastJump>
  </section>;
}
