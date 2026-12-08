"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { forecastFocusHref } from "../mois-a-venir/forecast-links";
import { registerForecastPurchase } from "../mois-a-venir/planned-expenses-actions";
import styles from "./savings.module.css";

export function PlannedGoalPurchase({ goalId, today, firstMonth, lastMonth, suggested }: {
  goalId: string; today: string; firstMonth: string; lastMonth: string; suggested?: string | null;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [saved, setSaved] = useState<{ id: string; month: string }>();
  const first = today > firstMonth + "-01" ? today : firstMonth + "-01";
  const last = lastMonth + "-" + new Date(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5)), 0).getDate();
  return <details className={styles.linkPurchase}>
    <summary>Prévoir un achat pour cette cagnotte</summary>
    <form className={styles.form} onChange={() => { if (!busy) { setSaved(undefined); setRequestId(""); } }} onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const fields = new FormData(event.currentTarget);
      const paymentDate = String(fields.get("date") ?? ""), month = paymentDate.slice(0, 7);
      const id = requestId || crypto.randomUUID();
      setRequestId(id);
      setBusy(true);
      setMessage("");
      try {
        const result = await registerForecastPurchase({ id, month, paymentDate, label: String(fields.get("label") ?? ""),
          amount: String(fields.get("amount") ?? ""), savings: { goalId, useReservation: fields.get("funding") === "reservation" } });
        if (result.ok) { setSaved({ id: result.id, month }); router.refresh(); }
        else setMessage(result.message);
      } catch { setMessage("Enregistrement indisponible. Réessayez pour reprendre cette saisie."); }
      finally { setBusy(false); }
    }}>
      <label>Achat prévu<input name="label" maxLength={120} required disabled={busy} /></label>
      <label>Prix (€)<input name="amount" inputMode="decimal" required disabled={busy} /></label>
      <label>Date de paiement<input name="date" type="date" min={first} max={last} required disabled={busy}
        defaultValue={suggested && suggested >= first && suggested <= last ? suggested : undefined} /></label>
      <label>Financement<select name="funding" disabled={busy}>
        <option value="bank">Sur le compte courant</option>
        <option value="reservation">Utiliser la réservation prévue pour ce poste ce mois-ci</option>
      </select></label>
      <p>Les fonds déjà sur le livret restent séparés du compte courant.</p>
      <button className={styles.quiet} disabled={busy || !!saved}>{busy ? "Enregistrement…" : "Ajouter aux cartes prévues"}</button>
      {saved && <Link className={styles.textLink} href={forecastFocusHref(saved.month, { row: "projects", item: saved.id })}>Voir l’achat et son effet dans Prévisions</Link>}
      {message && <p role="alert">{message}</p>}
    </form>
  </details>;
}
