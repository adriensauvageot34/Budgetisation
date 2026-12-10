"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Download, ShieldCheck, Smartphone } from "lucide-react";
import { productRows } from "@/domain/phase2/consumables";
import { mobileShortcutsExport, mobileStockFile, mobileStockStates, parseMobileShortcuts,
  type MobileStockReport,
} from "@/domain/phase2/consumables-mobile";
import { connectConsumablesMobile, disconnectConsumablesMobile } from "./actions";
import styles from "./stock-setup.module.css";

const products = Object.entries(productRows).sort(([, a], [, b]) => a.label.localeCompare(b.label, "fr"));

export function MobileStockSetup({ initial, active, canPair }: {
  initial: readonly MobileStockReport[]; active: boolean; canPair: boolean;
}) {
  const [shortcuts, setShortcuts] = useState(initial);
  const [connected, setConnected] = useState(active);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const valid = parseMobileShortcuts(shortcuts) !== null;

  function update(slot: number, patch: Partial<MobileStockReport>) {
    setShortcuts(items => items.map((row, index) => index === slot ? { ...row, ...patch } : row));
    setMessage("");
  }

  function download() {
    if (connected && !window.confirm("Remplacer les raccourcis actifs ? L’ancien fichier cessera de fonctionner.")) return;
    start(async () => {
      try {
        const result = await connectConsumablesMobile(shortcuts);
        if ("error" in result) { setMessage(result.error ?? "Le fichier est indisponible."); return; }
        setConnected(true);
        const configuration = mobileShortcutsExport(window.location.origin, result.token, shortcuts);
        const url = URL.createObjectURL(new Blob([JSON.stringify(configuration, null, 2)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = mobileStockFile;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setMessage("Fichier prêt. Importe-le sur le Samsung pour activer les raccourcis.");
      } catch {
        setMessage("Le téléchargement a échoué. Réessaie.");
      }
    });
  }

  function disconnect() {
    if (!window.confirm("Couper l’accès des raccourcis Android au stock du foyer ?")) return;
    start(async () => {
      try {
        const result = await disconnectConsumablesMobile();
        if (result.ok) setConnected(false);
        setMessage(result.ok ? "Accès Android désactivé." : "Impossible de désactiver l’accès. Réessaie.");
      } catch {
        setMessage("Impossible de désactiver l’accès. Réessaie.");
      }
    });
  }

  return <div className={styles.page}>
    <Link href="/consommables" className={styles.back}><ArrowLeft size={16} aria-hidden /> Consommables</Link>
    <header className={styles.heading}>
      <span className={styles.phone}><Smartphone size={25} aria-hidden /></span>
      <div><h1>Consommables mobile</h1><p>Signale un produit en un geste depuis l’écran d’accueil du Samsung.</p></div>
    </header>
    <div className={styles.layout}>
      <section className={styles.panel} aria-labelledby="stock-favourites">
        <h2 id="stock-favourites">Mes raccourcis</h2>
        <div className={styles.favourites}>{shortcuts.map((row, slot) => <div className={styles.favourite} key={slot}>
          <div className={styles.preview} data-empty={row.state === "empty" || undefined}>
            <Image src={productRows[row.product].art} alt="" width={86} height={86} unoptimized />
            <strong>{productRows[row.product].label}</strong>
            <span>{mobileStockStates[row.state]}</span>
          </div>
          <label>Produit <select value={row.product} aria-label={`Produit du raccourci ${slot + 1}`} disabled={pending}
            onChange={event => update(slot, { product: event.currentTarget.value as MobileStockReport["product"] })}>
            {products.map(([key, product]) => <option key={key} value={key}>{product.label}</option>)}
          </select></label>
          <label>État à signaler <select value={row.state} aria-label={`État du raccourci ${slot + 1}`} disabled={pending}
            onChange={event => update(slot, { state: event.currentTarget.value as MobileStockReport["state"] })}>
            {Object.entries(mobileStockStates).map(([state, name]) => <option key={state} value={state}>{name}</option>)}
          </select></label>
        </div>)}</div>
        <p className={styles.catalogHint}><strong>Autre produit</strong> ouvre la liste du catalogue et le choix de l’état sur le Samsung.</p>
        <div className={styles.controls}>
          <button type="button" className={styles.primary} onClick={download} disabled={pending || !canPair || !valid}>
            <Download size={17} aria-hidden /> {connected ? "Remplacer et télécharger" : "Télécharger les raccourcis"}
          </button>
          {connected && <button className={styles.revoke} type="button" onClick={disconnect} disabled={pending}>Désactiver l’accès</button>}
        </div>
        {!canPair && <p>Un foyer doit être associé à ton compte pour activer les raccourcis.</p>}
        {!valid && <p>Chaque raccourci doit avoir un produit ou un état différent.</p>}
        <p role="status" className={styles.feedback}>{message}</p>
        <div className={styles.status} data-active={connected || undefined}><i aria-hidden /> {connected ? "Accès Android autorisé" : "Accès Android inactif"}</div>
      </section>
      <section className={styles.panel} aria-labelledby="stock-installation">
        <h2 id="stock-installation">Sur le Samsung</h2>
        <ol className={styles.steps}>
          <li><a href="https://play.google.com/store/apps/details?id=ch.rmy.android.http_shortcuts" target="_blank" rel="noreferrer">Installer HTTP Request Shortcuts</a>.</li>
          <li>Transférer le fichier sur le Samsung, puis l’ouvrir dans <strong>Importer / Exporter</strong> dans HTTP Request Shortcuts. Pour une nouvelle configuration, choisir la fusion.</li>
          <li>Faire un appui long sur chaque raccourci et l’ajouter à l’écran d’accueil. Une pression suffit ensuite pour signaler le stock.</li>
        </ol>
        <div className={styles.scope}><ShieldCheck size={18} aria-hidden /><p>Le fichier autorise les signalements de stock du catalogue. Les réachats restent à ajouter depuis Consommables.</p></div>
      </section>
    </div>
  </div>;
}
