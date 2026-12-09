"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { LockKeyhole, LockKeyholeOpen, Plus, SlidersHorizontal, Undo2 } from "lucide-react";
import { allocationBalance, allocationDecimal, allocationLabels, allocationPosts, changeEnvelope, changeProject,
  envelopeFloor, maximumAllocation, maximumProjects, projectAllocation, readAllocationAmount, rebalanceAllocation,
  type AllocationDraft, type AllocationEnvelope, type AllocationFacts, type AllocationPost,
  type AllocationProject, type SavedAllocation } from "@/domain/phase2/month-allocation";
import { readCategoryTargets, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { monthGoalPosts } from "@/domain/phase2/month-goal-tracking";
import { allocationChanges, type AllocationInsights } from "@/domain/phase2/month-allocation-insights";
import { applyMonthAllocation } from "./actions";
import { AllocationContextCards, AllocationEnvelopeInsights, AllocationProjectComparison, AllocationProposals } from "./allocation-insights";
import styles from "./allocation.module.css";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const eur = (c: number) => money.format(c / 100);
const signed = (c: number) => (c > 0 ? "+" : c < 0 ? "−" : "") + eur(Math.abs(c));
const amount = (c: number) => allocationDecimal(c).replace(/\.00$/u, "").replace(".", ",");

function AmountInput({ cents, name, onCommit, disabled = false }: {
  cents: number; name: string; onCommit: (cents: number) => void; disabled?: boolean;
}) {
  const [text, setText] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  return <label className={styles.amount}>
    <span className="sr-only">{name}</span>
    <input inputMode="decimal" maxLength={12} value={text ?? amount(cents)} disabled={disabled}
      aria-invalid={invalid || undefined}
      onChange={event => { setText(event.currentTarget.value); setInvalid(false); }}
      onBlur={() => {
        if (text === undefined) return;
        const parsed = readAllocationAmount(text.trim());
        setInvalid(parsed === null);
        setText(undefined);
        if (parsed !== null) onCommit(parsed);
      }}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />
    <span aria-hidden>€</span>
  </label>;
}

function LockButton({ locked, label, onToggle, disabled }: { locked: boolean; label: string; onToggle: () => void; disabled?: boolean }) {
  const Icon = locked ? LockKeyhole : LockKeyholeOpen;
  return <button type="button" className={styles.iconButton} aria-label={"Verrouiller " + label}
    title={locked ? "Déverrouiller" : "Verrouiller"} aria-pressed={locked} onClick={onToggle} disabled={disabled}>
    <Icon size={16} aria-hidden />
  </button>;
}

type AllocationTemplate = Pick<AllocationDraft, "envelopes" | "minimum"> & { month: string; label: string };

export function AllocationWorkspace({ month, facts, initial, saved, revision, templates, insights }: {
  month: string; facts: AllocationFacts; initial: AllocationDraft; saved: SavedAllocation | null; revision: string;
  templates: readonly AllocationTemplate[]; insights?: AllocationInsights;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [history, setHistory] = useState<AllocationDraft[]>([]);
  const [tab, setTab] = useState<"impact" | "settings" | "projects">("impact");
  const [selected, setSelected] = useState<AllocationPost>("groceries");
  const [projectId, setProjectId] = useState<string>(initial.projects[0]?.id ?? "");
  const [templateMonth, setTemplateMonth] = useState(templates[0]?.month);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(false);
  const [pending, start] = useTransition();
  const slider = useRef<{ key: AllocationPost; baseline: AllocationDraft; pushed: boolean } | null>(null);
  const balance = allocationBalance(facts, draft);
  const original = allocationBalance(facts, initial);
  const different = JSON.stringify(draft) !== JSON.stringify(initial);
  const valid = balance.free !== null && balance.free >= 0 && !balance.belowFloor.length && !balance.badProjects.length;
  const activeProject = draft.projects.find(row => row.id === projectId);
  const template = templates.find(row => row.month === templateMonth);

  function remember(previous: AllocationDraft) {
    setHistory(items => [...items.slice(-29), previous]);
  }
  function update(next: AllocationDraft) {
    if (JSON.stringify(next) === JSON.stringify(draft)) return;
    remember(draft);
    setMessage("");
    setDraft(next);
  }
  function editEnvelope(key: AllocationPost, fields: Partial<AllocationEnvelope>) {
    const row = { ...draft.envelopes[key], ...fields };
    const floor = envelopeFloor(facts, key, row);
    const next = { ...draft, envelopes: { ...draft.envelopes, [key]: row } };
    update(row.locked || row.cents >= floor ? next : changeEnvelope(facts, next, key, floor));
  }
  function undo() {
    const prior = history.at(-1);
    if (!prior) return;
    setDraft(prior);
    setHistory(items => items.slice(0, -1));
    setMessage("");
  }
  function moveSlider(key: AllocationPost, value: number) {
    const drag = slider.current;
    if (drag?.key !== key) { update(changeEnvelope(facts, draft, key, value)); return; }
    if (!drag.pushed) { remember(drag.baseline); drag.pushed = true; }
    setDraft(changeEnvelope(facts, drag.baseline, key, value));
    setMessage("");
  }
  function apply() {
    if (!valid || (!different && saved) || pending || reload) return;
    start(async () => {
      try {
        const response = await applyMonthAllocation(month, revision, draft);
        setMessage(response.message);
        if (response.ok) router.refresh();
        else setReload(!!response.reload);
      } catch {
        setMessage("L’enregistrement a été interrompu. Recharge la page pour vérifier le dernier état.");
        setReload(true);
      }
    });
  }
  const changes = allocationChanges(facts, initial, draft);
  const selectedRow = draft.envelopes[selected];
  return <>
    <div className={styles.metrics}>
      <div><span>Ressources chiffrées</span><strong>{balance.resources === null ? "À confirmer" : eur(balance.resources)}</strong></div>
      <div><span>Minimum à garder</span><AmountInput name="Minimum à garder en fin de mois" cents={draft.minimum} disabled={pending}
        onCommit={value => update(value > draft.minimum ? rebalanceAllocation(facts, { ...draft, minimum: value }) : { ...draft, minimum: value })} /></div>
      <div className={styles.available} aria-live="polite" data-over={balance.free !== null && balance.free < 0 || undefined}>
        <span>{balance.free !== null && balance.free < 0 ? "À libérer" : "Encore à répartir"}</span>
        <strong>{balance.free === null ? "À confirmer" : eur(Math.abs(balance.free))}</strong>
      </div>
      <fieldset className={styles.basis} disabled={pending}><legend className="sr-only">Hypothèse de ressources</legend>
        {(["central", "prudent"] as const).map(key => <button key={key} type="button" aria-pressed={draft.basis === key}
          disabled={facts[key] === null} onClick={() => update(key === "prudent" ? rebalanceAllocation(facts, { ...draft, basis: key }) : { ...draft, basis: key })}>
          {key === "central" ? "Centrale" : "Prudente"}
        </button>)}
      </fieldset>
    </div>

    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="allocation-envelopes">
        <h2 id="allocation-envelopes">Enveloppes du mois</h2>
        <div className={styles.protected}>
          <span><LockKeyhole size={13} aria-hidden /> Charges fixes <b>{eur(facts.fixed)}</b></span>
          <span><LockKeyhole size={13} aria-hidden /> Épargne réservée <b>{eur(facts.savings)}</b></span>
          {facts.protectedOther > 0 && <span>Autres dépenses couvertes <b>{eur(facts.protectedOther)}</b></span>}
        </div>
        <div className={styles.envelopes}>{allocationPosts.map(key => {
          const row = draft.envelopes[key], fact = facts.posts[key], floor = envelopeFloor(facts, key, row);
          const max = Math.min(maximumAllocation, Math.max(10000, row.cents, floor + 100, fact.high ?? 0, Math.floor((balance.resources ?? 0) * .28)));
          const meter = (value: number) => Math.min(100, 100 * value / max) + "%";
          return <div key={key} className={styles.envelope} data-allocation-row={key} data-under={row.cents < floor || undefined}>
            <div className={styles.rowTitle}><strong>{allocationLabels[key]}</strong><small>{fact.engaged > 0
              ? eur(fact.engaged) + " engagés" : fact.low !== undefined && fact.high !== undefined
                ? eur(fact.low) + " – " + eur(fact.high) + " estimés" : "Estimation " + eur(fact.estimate)}</small></div>
            <div className={styles.gauge}>
              <div className={styles.track} aria-hidden>
                <i className={styles.filled} style={{ width: meter(row.cents) }} />
                {fact.low !== undefined && fact.high !== undefined && <i className={styles.reference}
                  style={{ left: meter(fact.low), right: "calc(100% - " + meter(fact.high) + ")" }} />}
                {floor > 0 && <i className={styles.floor} style={{ left: meter(floor) }} />}
              </div>
              <input type="range" min={0} max={max} step={100} value={row.cents} aria-label={"Jauge " + allocationLabels[key]}
                aria-valuetext={eur(row.cents) + " sur un minimum de " + eur(floor)}
                disabled={row.locked || pending}
                onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); slider.current = { key, baseline: draft, pushed: false }; }}
                onPointerUp={() => { slider.current = null; }} onPointerCancel={() => { slider.current = null; }}
                onChange={event => moveSlider(key, Number(event.currentTarget.value))} />
            </div>
            <AmountInput name={"Montant " + allocationLabels[key]} cents={row.cents} disabled={row.locked || pending}
              onCommit={value => update(changeEnvelope(facts, draft, key, value))} />
            <LockButton locked={row.locked} label={allocationLabels[key]} onToggle={() => editEnvelope(key, { locked: !row.locked })} disabled={pending} />
            <button type="button" className={styles.iconButton} aria-label={"Régler " + allocationLabels[key]}
              title="Plancher et priorité" onClick={() => { setSelected(key); setTab("settings"); }}><SlidersHorizontal size={16} aria-hidden /></button>
          </div>;
        })}</div>
        <div className={styles.gaugeLegend} aria-label="Légende des jauges">
          <span><i data-symbol="target" aria-hidden /> Objectif</span>
          <span><i data-symbol="range" aria-hidden /> Fourchette estimée</span>
          <span><i data-symbol="floor" aria-hidden /> Plancher</span>
        </div>
      </section>

      <aside className={styles.panel} aria-label="Arbitrages du mois">
        <div className={styles.tabs} role="group" aria-label="Détail des objectifs">
          <button type="button" aria-pressed={tab === "impact"} onClick={() => setTab("impact")}>Arbitrage</button>
          <button type="button" aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>Réglages</button>
          <button type="button" aria-pressed={tab === "projects"} onClick={() => setTab("projects")}>Projets ({draft.projects.length})</button>
        </div>
        {tab === "impact" && <div className={styles.sideContent}>
          <h2>Reste prévu au budget</h2>
          <div className={styles.result} aria-live="polite">
            {original.remainder !== null && original.remainder !== balance.remainder &&
              <span>{eur(original.remainder)} <span aria-hidden>→</span></span>}
            <strong>{balance.remainder === null ? "À confirmer" : eur(balance.remainder)}</strong>
            {balance.free !== null && balance.free < 0 && <span className={styles.warning}>
              Il manque {eur(-balance.free)} pour atteindre {eur(draft.minimum)}.
            </span>}
          </div>
          {balance.resources === null && <small className={styles.note}>Complète les ressources du mois dans les Prévisions pour calculer la marge.</small>}
          {facts.partial && <small className={styles.note}>Le calcul utilise les montants chiffrés. Une dépense ou une ressource à confirmer peut faire évoluer le reste.</small>}
          {balance.belowFloor.length > 0 && <p className={styles.warning}>Plancher à couvrir pour {balance.belowFloor.map(key => allocationLabels[key]).join(", ")}.</p>}
          {balance.badProjects.length > 0 && <p className={styles.warning}>Montant engagé à couvrir pour {balance.badProjects.map(row => row.label).join(", ")}.</p>}
          {changes.length > 0 && <ChangeList changes={changes} />}
          <AllocationProposals facts={facts} draft={draft} pending={pending} onChoose={update} />
          <AllocationContextCards month={month} facts={facts} draft={draft} saved={saved} cash={insights?.cash} />
          {template && <details className={styles.insightDetails} name="allocation-reading"><summary>Reprendre un mois précédent</summary><div className={styles.previous}>
            <label>Mois de référence<select value={templateMonth} disabled={pending} onChange={event => setTemplateMonth(event.currentTarget.value)}>
              {templates.map(row => <option value={row.month} key={row.month}>{row.label}</option>)}
            </select></label>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => {
              const next = { ...draft, minimum: template.minimum, envelopes: Object.fromEntries(allocationPosts.map(key => {
                const old = template.envelopes[key];
                return [key, { ...old, cents: Math.max(old.cents, envelopeFloor(facts, key, old)) }];
              })) as AllocationDraft["envelopes"] };
              update(next);
            }}>Reprendre les réglages</button>
          </div></details>}
        </div>}
        {tab === "settings" && <div className={styles.sideContent}>
          <label>Enveloppe<select value={selected} onChange={event => setSelected(event.currentTarget.value as AllocationPost)}>
            {allocationPosts.map(key => <option key={key} value={key}>{allocationLabels[key]}</option>)}
          </select></label>
          <div className={styles.inline}>Plancher personnel <AmountInput name="Montant du plancher" cents={selectedRow.floor}
            key={selected} disabled={pending} onCommit={floor => editEnvelope(selected, { floor })} /></div>
          <small>Minimum effectif {eur(envelopeFloor(facts, selected, selectedRow))} · tient compte des montants déjà engagés.</small>
          <label>Ordre de réduction<select value={selectedRow.priority} disabled={pending}
            onChange={event => editEnvelope(selected, { priority: event.currentTarget.value as AllocationEnvelope["priority"] })}>
            <option value="first">Réduire en premier</option><option value="normal">Ordre normal</option><option value="last">Préserver autant que possible</option>
          </select></label>
          <LockButton label={allocationLabels[selected]} locked={selectedRow.locked} disabled={pending}
            onToggle={() => editEnvelope(selected, { locked: !selectedRow.locked })} />
          <AllocationEnvelopeInsights month={month} selected={selected} facts={facts} draft={draft} insights={insights} />
        </div>}
        {tab === "projects" && <div className={styles.sideContent}>
          <div className={styles.projectSelect}>{draft.projects.length > 0 && <label className="sr-only" htmlFor="active-allocation-project">Projet à afficher</label>}
            {draft.projects.length > 0 && <select id="active-allocation-project" value={activeProject?.id ?? ""}
              onChange={event => setProjectId(event.currentTarget.value)}>
              <option value="">Nouveau projet</option>
              {draft.projects.map(project => <option key={project.id} value={project.id}>{project.label}</option>)}
            </select>}
            {activeProject && <button type="button" className={styles.secondary} onClick={() => setProjectId("")}>Nouveau</button>}
          </div>
          <ProjectEditor key={activeProject?.id ?? "new"} month={month} today={insights?.today ?? month + "-01"}
            cash={insights?.cash.dated} project={activeProject} facts={facts} draft={draft} pending={pending}
            onCommit={(project, from) => { update(changeProject(facts, draft, project, from)); setProjectId(project.id); setTab("impact"); }}
            onRemove={id => { update({ ...draft, projects: draft.projects.filter(row => row.id !== id) }); setProjectId(""); }} />
        </div>}
        <div className={styles.footer}>
          {message && <small role="status">{message}</small>}
          <button type="button" className={styles.secondary} disabled={!history.length || pending} onClick={undo}><Undo2 size={15} aria-hidden /> Annuler</button>
          {reload
            ? <button type="button" className={styles.primary} onClick={() => { setReload(false); router.refresh(); }}>Recharger</button>
            : <button type="button" className={styles.primary} disabled={!valid || (!different && !!saved) || pending}
              onClick={apply}>{pending ? "Enregistrement…" : saved ? "Appliquer les modifications" : "Appliquer les objectifs"}</button>}
        </div>
      </aside>
    </div>
  </>;
}

function ChangeList({ changes }: { changes: readonly { key: string; label: string; delta: number }[] }) {
  const [page, setPage] = useState(0);
  const size = 5, max = Math.ceil(changes.length / size) - 1, index = Math.min(page, max);
  return <div>
    <ul className={styles.changes}>{changes.slice(index * size, (index + 1) * size).map(row =>
      <li key={row.key}><span>{row.label}</span><b data-reduction={row.delta < 0 || undefined}>{signed(row.delta)}</b></li>)}</ul>
    {max > 0 && <nav className={styles.changePages} aria-label="Autres arbitrages">
      <button type="button" disabled={index === 0} onClick={() => setPage(index - 1)}>Précédents</button>
      <span>{index + 1} / {max + 1}</span><button type="button" disabled={index === max} onClick={() => setPage(index + 1)}>Suivants</button>
    </nav>}
  </div>;
}

function ProjectEditor({ month, today, cash, project, facts, draft, pending, onCommit, onRemove }: {
  month: string; today: string;
  cash?: AllocationInsights["cash"]["dated"];
  project?: AllocationProject; facts: AllocationFacts; draft: AllocationDraft; pending: boolean;
  onCommit: (project: AllocationProject, from?: AllocationPost) => void; onRemove: (id: string) => void;
}) {
  const labelId = useId();
  const [value, setValue] = useState<AllocationProject>(() => project ?? { id: "", label: "", cents: 0, kind: "outing", locked: false, links: [] });
  const [from, setFrom] = useState<AllocationPost>();
  const coverage = projectAllocation(facts, value);
  const sources = facts.sources.filter(source => source.kind === value.kind);
  const occupied = new Set(draft.projects.filter(other => other.id !== value.id).flatMap(other => other.links));
  const missing = value.links.filter(id => !sources.some(source => source.id === id));
  const complete = value.label.trim().length > 0 && value.cents >= coverage.engaged && missing.length === 0;
  const preview = complete && allocationBalance(facts, changeProject(facts, draft, { ...value, id: value.id || "draft" }, from));
  return <form className={styles.projectForm} onSubmit={event => {
    event.preventDefault();
    if (complete && !pending && (project || draft.projects.length < maximumProjects))
      onCommit({ ...value, id: value.id || crypto.randomUUID(), label: value.label.trim() }, from);
  }}>
    <label htmlFor={labelId}>Nom du projet<input id={labelId} maxLength={70} value={value.label} required
      placeholder="Week-end à Fontès" onChange={event => setValue({ ...value, label: event.currentTarget.value })} /></label>
    <div className={styles.inline}>
      <label>Type<select value={value.kind} disabled={value.locked} onChange={event => setValue({ ...value, kind: event.currentTarget.value as AllocationProject["kind"], links: [] })}>
        <option value="outing">Sortie ou achat</option><option value="savings">Cagnotte</option>
      </select></label>
      <div className={styles.inline}>Budget <AmountInput cents={value.cents} name="Budget du projet" disabled={value.locked} onCommit={cents => setValue(current => ({ ...current, cents }))} /></div>
      <LockButton locked={value.locked} label={value.label || "le projet"} onToggle={() => setValue({ ...value, locked: !value.locked })} />
    </div>
    <label className={styles.projectChoice}>Financement<select value={from ?? ""} onChange={event => setFrom(event.currentTarget.value as AllocationPost || undefined)}>
      <option value="">Utiliser la marge puis répartir</option>
      {allocationPosts.filter(key => !draft.envelopes[key].locked).map(key => <option key={key} value={key}>Prendre sur {allocationLabels[key]}</option>)}
    </select></label>
    <label className={styles.projectChoice}>{value.kind === "outing" ? "Rattacher une carte du mois" : "Rattacher un versement déjà prévu"}
      <select value="" disabled={value.locked || value.links.length >= 12} onChange={event => {
        const id = event.currentTarget.value;
        const linked = { ...value, links: [...value.links, id] };
        setValue({ ...linked, cents: Math.max(value.cents, projectAllocation(facts, linked).engaged) });
      }}>
        <option value="">{value.kind === "outing" ? "Choisir une carte" : "Choisir une réservation"}</option>
        {sources.filter(row => !value.links.includes(row.id) && !occupied.has(row.id)).map(row =>
          <option value={row.id} key={row.id}>{row.label} · {eur(row.covered)}</option>)}
      </select>
    </label>
    {value.links.length > 0 && <div className={styles.linked}>
      <span>Déjà pris en compte <b>{eur(coverage.covered)}</b></span>
      {value.links.length > 0 && <select aria-label="Retirer un rattachement" value="" disabled={value.locked}
        onChange={event => setValue({ ...value, links: value.links.filter(id => id !== event.currentTarget.value) })}>
        <option value="">Retirer un rattachement</option>
        {value.links.map(id => <option key={id} value={id}>{sources.find(source => source.id === id)?.label ?? "Rattachement devenu indisponible"}</option>)}
      </select>}
    </div>}
    <small>À ajouter aux enveloppes <b>{eur(coverage.additional)}</b>{missing.length > 0 && " · Rattachement à vérifier"}
      {preview && preview.free !== null && <> · {preview.free < 0 ? "Reste à libérer " : "Marge après arbitrage "}<b>{eur(Math.abs(preview.free))}</b></>}
    </small>
    {value.cents > 0 && !missing.length && <AllocationProjectComparison month={month} today={today} facts={facts} draft={draft} project={value} cash={cash} />}
    <div className={styles.projectActions}>
      <button className={styles.secondary} type="submit" disabled={!complete || pending || !project && draft.projects.length >= maximumProjects}>
        {!project && <Plus size={14} aria-hidden />}{project ? "Mettre à jour le projet" : "Ajouter au brouillon"}
      </button>
      {project && <button type="button" disabled={project.locked || pending} onClick={() => onRemove(project.id)}>Retirer du brouillon</button>}
      {value.kind === "savings" && <Link href="/cagnottes">Ouvrir Cagnottes</Link>}
    </div>
  </form>;
}

export function ClosedAllocation({ settings }: { settings: MonthDecisionSettings }) {
  const targets = Object.entries(readCategoryTargets(settings)).flatMap(([key, value]) => {
    if (!Object.hasOwn(monthGoalPosts, key)) return [];
    const parsed = readAllocationAmount(value);
    return parsed === null ? [] : [[key as keyof typeof monthGoalPosts, parsed] as const];
  });
  const opening = settings.allocation?.opening.targets;
  return <section className={styles.closed} aria-label="Objectifs enregistrés">
    {targets.length ? <table>
      <thead><tr><th>Enveloppe</th>{opening && <th>Objectif de départ</th>}<th>Dernier objectif</th></tr></thead>
      <tbody>{targets.map(([key, value]) => <tr key={key}><th scope="row">{monthGoalPosts[key]}</th>
        {opening && <td>{opening[key] === undefined ? "—" : eur(opening[key])}</td>}<td>{eur(value)}</td></tr>)}</tbody>
    </table> : <p>Aucun objectif enregistré pour ce mois.</p>}
    {settings.allocation?.projects.length ? <ul className={styles.changes}>{settings.allocation.projects.map(project =>
      <li key={project.id}><span>{project.label}</span><b>{eur(project.cents)}</b></li>)}</ul> : null}
  </section>;
}
