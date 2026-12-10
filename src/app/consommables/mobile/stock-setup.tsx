"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Check, ChevronRight, Download, LayoutGrid, Pencil, Search, Smartphone, X } from "lucide-react";
import { consumableGroups, productRows, type ConsumableGroup } from "@/domain/phase2/consumables";
import { mobileShortcutsExport, mobileStockFile, mobileStockStates, parseMobileShortcuts,
  type MobileStockReport,
} from "@/domain/phase2/consumables-mobile";
import { connectConsumablesMobile, disconnectConsumablesMobile } from "./actions";
import { consumableArtFraming } from "@/app/objectifs/consumable-art-framing";
import styles from "./stock-setup.module.css";

type Product = MobileStockReport["product"];
type State = MobileStockReport["state"];
const products = (Object.keys(productRows) as Product[]).sort((a, b) => productRows[a].label.localeCompare(productRows[b].label, "fr"));
const families = (Object.keys(consumableGroups) as ConsumableGroup[]).filter(group => group !== "custom");
const states = Object.keys(mobileStockStates) as State[];
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

function ProductArt({ product, size }: { product: Product; size: number }) {
  const { art } = productRows[product];
  return <span className={styles.art} style={{ "--art-size": `${size}px` } as React.CSSProperties}>
    <Image src={art} alt="" width={size} height={size} style={{ transform: consumableArtFraming[art] }} unoptimized draggable={false} />
  </span>;
}

function ShortcutEditor({ row, others, onSave, onClose }: {
  row: MobileStockReport; others: readonly MobileStockReport[];
  onSave: (row: MobileStockReport) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState(row);
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<ConsumableGroup>();
  const duplicate = others.some(other => other.product === draft.product && other.state === draft.state);
  const terms = normalize(query).split(/\s+/u).filter(Boolean);
  const visible = products.filter(key => (!family || productRows[key].group === family)
    && terms.every(term => normalize(productRows[key].label).includes(term)));

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (browsing && window.matchMedia("(pointer: fine)").matches) search.current?.focus();
  }, [browsing]);

  function closeCatalogue() {
    setBrowsing(false);
    requestAnimationFrame(() => change.current?.focus());
  }

  return <dialog ref={dialog} className={styles.editor} aria-labelledby="stock-editor-title" onClose={onClose}
    onCancel={event => {
      if (browsing) { event.preventDefault(); closeCatalogue(); }
    }}>
    <div className={styles.editorHead}>
      {browsing && <button className={styles.iconButton} type="button" aria-label="Revenir au raccourci" onClick={closeCatalogue}>
        <ArrowLeft size={20} aria-hidden />
      </button>}
      <h2 id="stock-editor-title">{browsing ? "Choisir un produit" : "Modifier le raccourci"}</h2>
      <button className={styles.iconButton} type="button" aria-label="Fermer" onClick={() => dialog.current?.close()}><X size={20} aria-hidden /></button>
    </div>
    {browsing ? <>
      <div className={styles.catalogControls}>
        <label className={styles.search}>
          <Search size={18} aria-hidden />
          <input ref={search} type="search" aria-label="Rechercher un produit" placeholder="Rechercher un produit" value={query}
            onChange={event => setQuery(event.currentTarget.value)} />
        </label>
        <div className={styles.families} role="group" aria-label="Familles de produits">
          <button type="button" aria-pressed={!family} onClick={() => setFamily(undefined)}>Tout</button>
          {families.map(key => <button key={key} type="button" aria-pressed={key === family} onClick={() => setFamily(key)}>
            {consumableGroups[key]}
          </button>)}
        </div>
      </div>
      <div className={styles.catalogScroll}>
        {visible.length ? <div className={styles.catalog}>{visible.map(key =>
          <button key={key} type="button" aria-pressed={draft.product === key} onClick={() => {
            setDraft({ ...draft, product: key });
            closeCatalogue();
          }}>
            <ProductArt product={key} size={52} />
            <span>{productRows[key].label}</span>
          </button>)}</div> : <p role="status">Aucun produit trouvé.</p>}
      </div>
    </> : <>
      <button ref={change} className={styles.changeProduct} type="button" onClick={() => {
        setQuery("");
        setFamily(undefined);
        setBrowsing(true);
      }}>
        <ProductArt product={draft.product} size={72} />
        <span><strong>{productRows[draft.product].label}</strong><small>Changer de produit</small></span>
        <ChevronRight size={19} aria-hidden />
      </button>
      <div className={styles.reportChoices} role="group" aria-label="État à signaler">
        {states.map(state => <button key={state} type="button" data-state={state} aria-pressed={draft.state === state}
          onClick={() => setDraft({ ...draft, state })}>
          <i aria-hidden />{mobileStockStates[state]}{draft.state === state && <Check size={16} aria-hidden />}
        </button>)}
      </div>
      {duplicate && <p role="status" className={styles.notice}>Ce produit a déjà un raccourci avec cet état.</p>}
      <div className={styles.editorFoot}>
        <button className={styles.primary} type="button" disabled={duplicate} onClick={() => {
          onSave(draft);
          dialog.current?.close();
        }}><Check size={17} aria-hidden /> Valider le raccourci</button>
      </div>
    </>}
  </dialog>;
}

export function MobileStockSetup({ initial, active, canPair }: {
  initial: readonly MobileStockReport[]; active: boolean; canPair: boolean;
}) {
  const [shortcuts, setShortcuts] = useState(initial);
  const [connected, setConnected] = useState(active);
  const [downloaded, setDownloaded] = useState(initial);
  const [editing, setEditing] = useState<number>();
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const valid = parseMobileShortcuts(shortcuts) !== null;
  const changed = shortcuts.some((row, index) => row.product !== downloaded[index]?.product || row.state !== downloaded[index]?.state);

  function update(slot: number, shortcut: MobileStockReport) {
    setShortcuts(items => items.map((row, index) => index === slot ? shortcut : row));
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
        setDownloaded(shortcuts);
        setMessage("Fichier téléchargé.");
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
    <section className={styles.panel} aria-labelledby="mobile-stock-heading">
      <header className={styles.heading}>
        <span className={styles.phone}><Smartphone size={23} aria-hidden /></span>
        <div><h1 id="mobile-stock-heading">Consommables mobile</h1><p>Les raccourcis de ton écran d’accueil</p></div>
      </header>
      <div className={styles.favourites}>
        {shortcuts.map((row, slot) => <button className={styles.tile} key={slot} type="button" data-state={row.state}
          aria-label={`Modifier ${productRows[row.product].label} · ${mobileStockStates[row.state]}`} aria-haspopup="dialog"
          disabled={pending} onClick={() => setEditing(slot)}>
          <span className={styles.editMark}><Pencil size={15} aria-hidden /></span>
          <ProductArt product={row.product} size={146} />
          <strong>{productRows[row.product].label}</strong>
          <span className={styles.badge}><i aria-hidden />{mobileStockStates[row.state]}</span>
        </button>)}
        <div className={styles.tile} data-state="catalogue">
          <div className={styles.catalogArt}><LayoutGrid size={44} strokeWidth={1.5} aria-hidden /></div>
          <strong>Autre produit</strong>
          <span className={styles.badge}>Catalogue sur Android</span>
        </div>
      </div>
      <footer className={styles.footer}>
        <div className={styles.controls}>
          <button type="button" className={styles.primary} onClick={download} disabled={pending || !canPair || !valid}>
            <Download size={19} aria-hidden /> {connected ? "Remplacer le fichier" : "Télécharger les raccourcis"}
          </button>
          {connected && <button className={styles.revoke} type="button" onClick={disconnect} disabled={pending}>Désactiver l’accès</button>}
        </div>
        <span className={styles.status} data-active={connected && !changed || undefined}>
          <i aria-hidden /> {connected ? changed ? "Modifications à télécharger" : "Accès Android autorisé" : "Accès Android inactif"}
        </span>
      </footer>
      {!canPair && <p className={styles.notice}>Un foyer doit être associé à ton compte pour activer les raccourcis.</p>}
      {!valid && <p className={styles.notice}>Chaque raccourci doit avoir un produit ou un état différent.</p>}
      <p role="status" className={styles.notice}>{message}</p>
    </section>
    {editing !== undefined && <ShortcutEditor row={shortcuts[editing]} others={shortcuts.filter((_, slot) => slot !== editing)}
      onSave={row => update(editing, row)} onClose={() => setEditing(undefined)} />}
  </div>;
}
