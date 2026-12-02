"use client";

import { useId, useState, type CSSProperties } from "react";
import { CreditCard, ReceiptText, Wallet } from "lucide-react";
import { projectBenefitBasket, type BasketMerchantAcceptance } from "@/domain/phase2/benefit-basket";
import { walletDateEligible, type BenefitWalletUsagePolicy } from "@/domain/phase2/benefit-wallet-policy";
import type { BenefitProvider } from "@/domain/phase2/benefit-wallets";
import styles from "./forecast-benefit-wallets.module.css";

type WalletChoice = Readonly<{
  provider: BenefitProvider;
  name: string;
  holder: string | null;
  availability: Readonly<Record<string, string | null>>;
  dailyCap: string;
  policy: BenefitWalletUsagePolicy;
}>;
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const money = (value: string) => euro.format(Number(value));

export function ForecastBenefitTicket({ wallets, firstDate, lastDate }: {
  wallets: readonly WalletChoice[]; firstDate: string; lastDate: string;
}) {
  const id = useId();
  const [provider, setProvider] = useState(wallets[0]!.provider);
  const wallet = wallets.find(choice => choice.provider === provider) ?? wallets[0]!;
  const [date, setDate] = useState(firstDate);
  const [total, setTotal] = useState("");
  const [eligible, setEligible] = useState("");
  const [acceptance, setAcceptance] = useState<BasketMerchantAcceptance>("");
  const dateInRange = date >= firstDate && date <= lastDate;
  const allowed = dateInRange && walletDateEligible(date, wallet.policy);
  const capacity = dateInRange ? allowed ? wallet.availability[date] ?? null : "0.00" : null;
  const result = projectBenefitBasket({ total, eligible, acceptance, available: capacity });
  const notes = result.status === "invalid-total" ? "Saisis un montant avec deux décimales au maximum."
    : result.status === "invalid-eligible" ? "La part éligible doit être comprise entre zéro et le total."
    : !dateInRange ? "Choisis une date dans la période affichée."
    : !allowed ? "Les titres ne sont pas utilisables ce jour selon la règle du foyer."
    : acceptance === "no" ? "L’enseigne n’accepte pas cette carte."
    : result.status === "empty" ? "Saisis le montant du panier pour voir le partage."
    : !acceptance && result.status !== "split" ? "Précise si l’enseigne accepte cette carte."
    : !eligible && result.status !== "split" ? "Indique le montant des produits éligibles."
    : capacity === null && result.status !== "split" ? wallet.holder ? "Capacité à confirmer pour cette date." : "Titulaire de la carte à confirmer."
    : null;

  return <div className={styles.simulator} data-benefit-simulator>
    <fieldset className={styles.inputs}>
      <legend>Simuler un panier</legend>
      <div className={styles.choices} aria-label="Carte utilisée" role="group">
        {wallets.map(choice => <button key={choice.provider} type="button" aria-pressed={choice.provider === wallet.provider}
          onClick={() => { if (choice.provider !== wallet.provider) { setProvider(choice.provider); setAcceptance(""); } }}>
          {choice.name}{choice.holder && <span> · {choice.holder}</span>}
        </button>)}
      </div>
      <div className={styles.fields}>
        <label>Date d’achat<input type="date" min={firstDate} max={lastDate} value={date} onChange={event => setDate(event.target.value)} /></label>
        <label>Panier total (€)<input type="text" inputMode="decimal" placeholder="72,00" maxLength={12}
          value={total} onChange={event => setTotal(event.target.value)} aria-invalid={result.status === "invalid-total" || undefined} /></label>
        <label>Produits éligibles (€)<input type="text" inputMode="decimal" maxLength={12} value={eligible}
          onChange={event => setEligible(event.target.value)} aria-invalid={result.status === "invalid-eligible" || undefined} /></label>
      </div>
      <div className={styles.confirm}>
        <button type="button" className={styles.textButton} onClick={() => setEligible(total)} disabled={!total}>Tout le panier est éligible</button>
        <fieldset className={styles.merchant}>
          <legend>L’enseigne accepte {wallet.name} ?</legend>
          {(["yes", "no"] as const).map(value => <label key={value}>
            <input type="radio" name={id} checked={acceptance === value} onChange={() => setAcceptance(value)} />
            {value === "yes" ? "Oui" : "Non"}
          </label>)}
        </fieldset>
      </div>
    </fieldset>
    <section className={styles.ticket} aria-label="Ticket simulé" aria-live="polite">
      <header><ReceiptText size={17} aria-hidden /> Total du panier <strong>{result.status === "split" || result.status === "unknown" ? money(result.total) : "—"}</strong></header>
      <div className={styles.split} style={result.status === "split" ? { "--titles-share": result.share + "%" } as CSSProperties : undefined}>
        <div><CreditCard size={14} aria-hidden /><span>En titres-restaurant</span><strong>{result.status === "split" ? money(result.titles) : "—"}</strong></div>
        <div><Wallet size={14} aria-hidden /><span>Sur le compte</span><strong>{result.status === "split" ? money(result.bank) : "—"}</strong></div>
      </div>
      <footer>{notes ?? (capacity !== null ? money(capacity) + " utilisables à cette date" : "Paiement comptant dans cet essai")}
        {allowed && <small>Plafond de {money(wallet.dailyCap)} par jour et par titulaire</small>}</footer>
    </section>
  </div>;
}
