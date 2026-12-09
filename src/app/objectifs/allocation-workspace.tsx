"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { AudioWaveform, LockKeyhole, Plus, Undo2 } from "lucide-react";
import { ClayIcon } from "@/components/layout/clay-icon";
import { adjustAllocationEnvelope, allocationBalance, allocationLabels, allocationPosts, changeEnvelope, changeProject,
  envelopeFloor, maximumProjects, projectAllocation, readAllocationAmount, rebalanceAllocation,
  type AllocationDraft, type AllocationEnvelope, type AllocationFacts, type AllocationPost,
  type AllocationProject, type SavedAllocation } from "@/domain/phase2/month-allocation";
import { readCategoryTargets, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { monthGoalPosts } from "@/domain/phase2/month-goal-tracking";
import { allocationChanges, type AllocationInsights } from "@/domain/phase2/month-allocation-insights";
import { applyMonthAllocation } from "./actions";
import { AllocationContextCards, AllocationEnvelopeInsights, AllocationProjectComparison, AllocationProposals } from "./allocation-insights";
import { AmountButton, EnvelopeGauge, LockButton, eur, signed } from "./allocation-gauges";
import { MovementSummary, TransferPaths } from "./allocation-motion";
import styles from "./allocation.module.css";

type AllocationTemplate = Pick<AllocationDraft, "envelopes" | "minimum"> & { month: string; label: string };
type EnvelopeGesture = { post: AllocationPost; direction: 1 | -1; at: number; step: boolean };
type DraftMovement = { from: AllocationDraft; gesture?: EnvelopeGesture; id: number };
const repeatInterval = 700;

export function AllocationWorkspace({ month, facts, initial, saved, revision, templates, insights }: {
  month: string; facts: AllocationFacts; initial: AllocationDraft; saved: SavedAllocation | null; revision: string;
  templates: readonly AllocationTemplate[]; insights?: AllocationInsights;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [history, setHistory] = useState<AllocationDraft[]>([]);
  const [movement, setMovement] = useState<DraftMovement>();
  const [movementDetails, setMovementDetails] = useState(false);
  const [waves, setWaves] = useState(true);
  const grid = useRef<HTMLDivElement>(null);
  const movementDetailId = useId();
  const [tab, setTab] = useState<"impact" | "settings" | "projects">("impact");
  const [selected, setSelected] = useState<AllocationPost>("groceries");
  const [projectId, setProjectId] = useState<string>(initial.projects[0]?.id ?? "");
  const [templateMonth, setTemplateMonth] = useState(templates[0]?.month);
  const [message, setMessage] = useState("");
  const [adjustmentNote, setAdjustmentNote] = useState("");
  const [reload, setReload] = useState(false);
  const [pending, start] = useTransition();
  const balance = allocationBalance(facts, draft);
  const original = allocationBalance(facts, initial);
  const different = JSON.stringify(draft) !== JSON.stringify(initial);
  const valid = balance.free !== null && balance.free >= 0 && !balance.belowFloor.length && !balance.badProjects.length;
  const activeProject = draft.projects.find(row => row.id === projectId);
  const template = templates.find(row => row.month === templateMonth);

  function update(next: AllocationDraft, gesture?: EnvelopeGesture) {
    setAdjustmentNote("");
    if (JSON.stringify(next) === JSON.stringify(draft)) return;
    setHistory(items => [...items.slice(-29), draft]);
    setMovement(previous => {
      const last = previous?.gesture;
      const repeats = gesture && last?.step && gesture.step && last.post === gesture.post &&
        last.direction === gesture.direction && gesture.at - last.at <= repeatInterval;
      return { from: repeats && previous ? previous.from : draft, gesture, id: (previous?.id ?? 0) + 1 };
    });
    setMessage("");
    setDraft(next);
  }
  function adjust(key: AllocationPost, value: number, step = false) {
    const change = adjustAllocationEnvelope(facts, draft, key, value);
    const direction = change.draft.envelopes[key].cents > draft.envelopes[key].cents ? 1 : -1;
    update(change.draft, { post: key, direction, at: performance.now(), step });
    if (change.missing > 0) setAdjustmentNote("Il reste " + eur(change.missing) + " à libérer pour atteindre le montant demandé.");
    setTab("impact");
  }
  function showEnvelope(key: AllocationPost) {
    setSelected(key);
    setTab("settings");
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
    setMovement(previous => ({ from: draft, id: (previous?.id ?? 0) + 1 }));
    setDraft(prior);
    setHistory(items => items.slice(0, -1));
    setMessage("");
    setAdjustmentNote("");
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
  const latest = movement ? allocationChanges(facts, movement.from, draft) : [];
  const deltas = new Map(latest.map(change => [change.key, change.delta]));
  const target = movement?.gesture?.post;
  const recipient = target && (deltas.get(target) ?? 0) > 0 ? target : undefined;
  const donors = recipient ? allocationPosts.filter(key => (deltas.get(key) ?? 0) < 0) : [];
  const showsPath = recipient !== undefined && donors.length > 0;
  const selectedRow = draft.envelopes[selected];
  const selectedFact = facts.posts[selected];
  const budgetState = balance.free === null ? "unknown" : balance.free < 0 ? "gap" : balance.free === 0 ? "even" : "surplus";
  const reservedProjects = draft.projects.filter(project => project.kind === "savings" && project.locked);
  const travel = facts.sources.find(source => source.kind === "savings" && /\bvoyage\b/iu.test(source.label)
    && source.covered <= facts.savings);
  const locked = allocationPosts.filter(key => draft.envelopes[key].locked).length;
  return <div className={styles.studio} data-view={tab} data-waves={waves ? "on" : "off"}
    data-has-movement={latest.length > 0 || undefined} data-has-transfer={showsPath || undefined}>
    <div className={styles.metrics}>
      <div className={styles.available} aria-live="polite" aria-atomic="true" data-budget-state={budgetState}>
        <span>Reste prévu en fin de mois</span>
        <strong>{balance.remainder === null ? "À confirmer" : eur(balance.remainder)}</strong>
        {balance.free !== null && <small>{budgetState === "gap" ? eur(-balance.free) + " à libérer pour atteindre " + eur(draft.minimum)
          : budgetState === "even" ? (draft.minimum === 0 ? "Équilibré · marge épuisée" : "Minimum à garder atteint")
          : eur(balance.free) + " encore disponibles à répartir"}</small>}
      </div>
      <div><span>Ressources chiffrées</span><strong>{balance.resources === null ? "À confirmer" : eur(balance.resources)}</strong>
        <small>{draft.basis === "central" ? "Hypothèse centrale" : "Hypothèse prudente"}</small></div>
      <div><span>Minimum à garder</span><AmountButton name="Minimum à garder en fin de mois" cents={draft.minimum} disabled={pending}
        onCommit={value => update(value > draft.minimum ? rebalanceAllocation(facts, { ...draft, minimum: value }) : { ...draft, minimum: value })} /></div>
    </div>

    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="allocation-envelopes">
        <div className={styles.sectionHeading}><h2 id="allocation-envelopes">Enveloppes du mois</h2>
          <div className={styles.envelopeToolbar}>
            {locked > 0 && <span>{locked} {locked === 1 ? "verrouillée" : "verrouillées"}</span>}
            <button type="button" className={styles.waveToggle} aria-pressed={waves}
              title={waves ? "Mettre les vagues en pause" : "Relancer les vagues"}
              onClick={() => setWaves(active => !active)}><AudioWaveform size={14} aria-hidden /> Vagues</button>
          </div>
        </div>
        <div className={styles.protected}>
          <span><LockKeyhole size={13} aria-hidden /> Charges fixes <b>{eur(facts.fixed)}</b></span>
          <span><ClayIcon name="savings" size={18} />
            <Link href="/cagnottes">{travel?.covered === facts.savings ? "Épargne Voyage" : "Épargne réservée"}</Link>
            <b>{eur(facts.savings)}</b>{travel && travel.covered < facts.savings && <> · dont Voyage {eur(travel.covered)}</>}</span>
          {reservedProjects.length > 0 && <button className={styles.protectedProjects} type="button" onClick={() => {
            setProjectId(reservedProjects[0]!.id); setTab("projects");
          }}><LockKeyhole size={13} aria-hidden /> {reservedProjects.length === 1 ? reservedProjects[0]!.label : reservedProjects.length + " cagnottes protégées"}</button>}
          {facts.protectedOther > 0 && <span>Autres dépenses couvertes <b>{eur(facts.protectedOther)}</b></span>}
        </div>
        <MovementSummary changes={latest} post={target} expanded={tab === "impact" && movementDetails}
          detailId={movementDetailId} onDetails={() => {
            setMovementDetails(tab !== "impact" || !movementDetails); setTab("impact");
          }} />
        <div className={styles.gaugeField}>
          <TransferPaths grid={grid} recipient={recipient} donors={donors} movementId={movement?.id ?? 0} />
          <div className={styles.envelopes} ref={grid}>{allocationPosts.map(key =>
          <EnvelopeGauge key={key} post={key} row={draft.envelopes[key]} initial={initial.envelopes[key]} facts={facts}
            delta={deltas.get(key) ?? 0} pending={pending} selected={tab === "settings" && selected === key}
            receivesTransfer={showsPath && recipient === key} onAdjust={(value, step) => adjust(key, value, step)}
            onLock={() => editEnvelope(key, { locked: !draft.envelopes[key].locked })}
            onSelect={() => tab === "settings" && selected === key ? setTab("impact") : showEnvelope(key)} />)}
          </div>
        </div>
        <div className={styles.gaugeLegend} aria-label="Légende des jauges">
          <span><i data-symbol="target" aria-hidden /> Objectif</span>
          <span><i data-symbol="range" aria-hidden /> Fourchette estimée</span>
          <span><i data-symbol="floor" aria-hidden /> Plancher</span><span className={styles.stepLegend}>Flèches par pas de 5 €</span>
        </div>
      </section>

      <aside className={styles.panel} aria-label="Arbitrages du mois">
        <div className={styles.tabs} role="group" aria-label="Détail des objectifs">
          <button type="button" aria-pressed={tab === "impact"} onClick={() => setTab("impact")}>Arbitrage</button>
          <button type="button" aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>Réglages</button>
          <button type="button" aria-pressed={tab === "projects"} onClick={() => setTab("projects")}>Projets ({draft.projects.length})</button>
        </div>
        {tab === "impact" && <div className={styles.sideContent}>
          {adjustmentNote && <p className={styles.warning} role="status">{adjustmentNote}</p>}
          {balance.resources === null && <small className={styles.note}>Complète les ressources du mois dans les Prévisions pour calculer la marge.</small>}
          {facts.partial && <small className={styles.note}>Le calcul utilise les montants chiffrés. Une dépense ou une ressource à confirmer peut faire évoluer le reste.</small>}
          {balance.belowFloor.length > 0 && <p className={styles.warning}>Plancher à couvrir pour {balance.belowFloor.map(key => allocationLabels[key]).join(", ")}.</p>}
          {balance.badProjects.length > 0 && <p className={styles.warning}>Montant engagé à couvrir pour {balance.badProjects.map(row => row.label).join(", ")}.</p>}
          {latest.length > 0 && movementDetails && <section className={styles.insight} id={movementDetailId} aria-label="Détail du dernier ajustement">
            <h3>Dernier ajustement</h3><ChangeList changes={latest} />
          </section>}
          <AllocationProposals facts={facts} draft={draft} pending={pending} onChoose={update} />
          <AllocationContextCards month={month} facts={facts} draft={draft} saved={saved} cash={insights?.cash} pending={pending}
            onUseBasis={basis => update(rebalanceAllocation(facts, { ...draft, basis }))} onSelect={showEnvelope} />
          {changes.length > 0 && <details className={styles.insightDetails} name="allocation-reading">
            <summary>Bilan du brouillon {original.remainder !== null && balance.remainder !== null &&
              original.remainder !== balance.remainder && <span>{eur(original.remainder)} → {eur(balance.remainder)}</span>}</summary>
            <ChangeList changes={changes} />
          </details>}
          {template && <details className={styles.insightDetails} name="allocation-reading"><summary>Reprendre un mois précédent</summary><div className={styles.previous}>
            <label>Mois de référence<select value={templateMonth} disabled={pending} onChange={event => setTemplateMonth(event.currentTarget.value)}>
              {templates.map(row => <option value={row.month} key={row.month}>{row.label}</option>)}
            </select></label>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => {
              const next = { ...draft, minimum: template.minimum, envelopes: Object.fromEntries(allocationPosts.map(key => {
                const old = template.envelopes[key];
                return [key, draft.envelopes[key].locked ? draft.envelopes[key]
                  : { ...old, cents: Math.max(old.cents, envelopeFloor(facts, key, old)) }];
              })) as AllocationDraft["envelopes"] };
              update(next);
            }}>Reprendre les réglages</button>
          </div></details>}
        </div>}
        {tab === "settings" && <div className={styles.sideContent}>
          <label>Enveloppe<select value={selected} onChange={event => setSelected(event.currentTarget.value as AllocationPost)}>
            {allocationPosts.map(key => <option key={key} value={key}>{allocationLabels[key]}</option>)}
          </select></label>
          <div className={styles.inline}>Plancher personnel <AmountButton name="Montant du plancher" cents={selectedRow.floor}
            key={selected} disabled={pending} onCommit={floor => editEnvelope(selected, { floor })} /></div>
          <small>Plancher effectif <b>{eur(envelopeFloor(facts, selected, selectedRow))}</b>
            {selectedFact.engaged > 0 && <> · {eur(selectedFact.engaged)} déjà engagés</>}</small>
          <small>{selectedFact.low !== undefined && selectedFact.high !== undefined
            ? <>Fourchette estimée <b>{eur(selectedFact.low)} – {eur(selectedFact.high)}</b></>
            : <>Estimation <b>{eur(selectedFact.estimate)}</b></>}</small>
          <label>Ordre de réduction<select value={selectedRow.priority} disabled={pending}
            onChange={event => editEnvelope(selected, { priority: event.currentTarget.value as AllocationEnvelope["priority"] })}>
            <option value="first">Réduire en premier</option><option value="normal">Ordre normal</option><option value="last">Préserver autant que possible</option>
          </select></label>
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
  </div>;
}

function ChangeList({ changes }: { changes: readonly { key: string; label: string; delta: number }[] }) {
  const [page, setPage] = useState(0);
  const size = 3, max = Math.ceil(changes.length / size) - 1, index = Math.min(page, max);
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
    <label className={styles.projectName} htmlFor={labelId}>Nom du projet<input id={labelId} maxLength={70} value={value.label} required
      placeholder="Week-end à Fontès" onChange={event => setValue({ ...value, label: event.currentTarget.value })} /></label>
    <div className={styles.projectBudget} data-locked={value.locked || undefined}>
      <label>Type<select value={value.kind} disabled={value.locked} onChange={event => setValue({ ...value, kind: event.currentTarget.value as AllocationProject["kind"], links: [] })}>
        <option value="outing">Sortie ou achat</option><option value="savings">Cagnotte</option>
      </select></label>
      <div className={styles.inline}>Budget <AmountButton cents={value.cents} name="Budget du projet" disabled={value.locked || pending}
        onCommit={cents => setValue(current => ({ ...current, cents }))} /></div>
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
