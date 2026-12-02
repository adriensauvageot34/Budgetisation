"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { changeKanbanCard } from "../planned-expenses-actions";
import { nextForecastMonth } from "@/domain/phase2/forecast-trial";
import type { TrackedCard } from "@/server/phase2/card-tracking";
import styles from "./card-kanban.module.css";

const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const format = (amount: string) => currency.format(Number(amount));
const Receipt = createContext<(text: string) => void>(() => {});

export function KanbanReceipt({ forecast, children }: { forecast: string; children: ReactNode }) {
  const [text, setText] = useState("");
  return <Receipt.Provider value={setText}>
    {text && <p className={styles.receipt} role="status">{text} <Link href={forecast}>Voir Prévisions</Link></p>}
    {children}
  </Receipt.Provider>;
}

export function KanbanTriage({ month, cutoff, card }: { month: string; cutoff: string; card: TrackedCard }) {
  const router = useRouter();
  const receipt = useContext(Receipt);
  const [date, setDate] = useState("");
  const [candidate, setCandidate] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const config = card.triage;
  if (!config) return null;
  const pending = card.lane === "overdue" || card.lane === "ready" || card.lane === "incomplete";
  const canDeclare = card.lane === "overdue" && !card.missing.includes("Prix");
  async function send(action: Parameters<typeof changeKanbanCard>[3], value?: string) {
    if (busy || !config) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await changeKanbanCard(month, card.id, config.version, action, value);
      if (!result.ok) { setMessage(result.message); return; }
      const actionLabel = { cancel: "Déclarée non réalisée", restore: "Remise au programme", move: "Reportée",
        declare: "Réalisation confirmée", match: "Rapprochement enregistré" }[action];
      receipt(actionLabel + " · " + card.label + ". "
        + (result.before !== null && result.after !== null
          ? "Marge du mois " + format(result.before) + " → " + format(result.after) + "."
          : "Effet sur la marge à confirmer."));
      router.refresh();
    } catch { setMessage("L’action a échoué. Actualisez le tableau avant de réessayer."); }
    finally { setBusy(false); }
  }
  return <details className={styles.triage}>
    <summary>{card.lane === "lost" ? "Rétablir" : "Suivre la carte"}</summary>
    <fieldset disabled={busy}>
      {canDeclare && <button type="button" onClick={() => void send("declare")}>Confirmer au montant prévu</button>}
      {config.candidates.length > 0 && <form onSubmit={event => { event.preventDefault(); void send("match", candidate); }}>
        <label>Paiement à rapprocher<select value={candidate} required onChange={event => setCandidate(event.target.value)}>
          <option value="">Choisir un paiement</option>
          {config.candidates.map(item => <option key={item.key} value={item.key}>{item.date} · {item.label} · {format(item.amount)}</option>)}
        </select></label>
        <button type="submit" disabled={!candidate}>Confirmer le rapprochement</button>
      </form>}
      {pending && <>
        <form onSubmit={event => { event.preventDefault(); void send("move", date); }}>
          <label>Nouvelle date<input type="date" required min={cutoff > month + "-01" ? cutoff : month + "-01"}
            max={nextForecastMonth(month) + "-" + new Date(Number(month.slice(0, 4)), Number(month.slice(5)) + 1, 0).getDate()}
            value={date} onChange={event => setDate(event.target.value)} /></label>
          <button type="submit">Reporter</button>
        </form>
        <button type="button" onClick={() => void send("cancel")}>Marquer non réalisée</button>
      </>}
      {card.lane === "lost" && <button type="button" onClick={() => void send("restore")}>Remettre au programme</button>}
      {message && <small role="alert">{message}</small>}
    </fieldset>
  </details>;
}
