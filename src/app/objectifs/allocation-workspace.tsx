"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { AudioWaveform, LockKeyhole, Plus, Undo2 } from "lucide-react";
import { ClayIcon } from "@/components/layout/clay-icon";
import { adjustAllocationEnvelope, allocationBalance, allocationLabels, allocationPosts, changeActivityPlan, changeEnvelope, changeProject,
  envelopeFloor, maximumProjects, projectAllocation, readAllocationAmount, rebalanceAllocation,
  type AllocationDraft, type AllocationEnvelope, type AllocationFacts, type AllocationPost,
  type AllocationProject, type SavedAllocation } from "@/domain/phase2/month-allocation";
import { activityFloors, activityRows, emptyActivityFacts, emptyActivityPlan, extraIncomeTotal, plannedBudget,
  type ActivityKey, type ActivityPlan } from "@/domain/phase2/month-activity-plan";
import { readCategoryTargets, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { monthGoalPosts } from "@/domain/phase2/month-goal-tracking";
import { allocationChanges, type AllocationInsights } from "@/domain/phase2/month-allocation-insights";
import { savingsGoalRef } from "@/domain/phase2/savings-goals";
import { applyMonthAllocation } from "./actions";
import { AllocationContextCards, AllocationEnvelopeInsights, AllocationProjectComparison } from "./allocation-insights";
import { AmountButton, EnvelopeGauge, FrozenGauge, LockButton, eur, signed } from "./allocation-gauges";
import { MovementSummary, TransferPaths } from "./allocation-motion";
import { BriefSection, useAllocationBrief, type BriefFocus } from "./allocation-brief";
import { EnvelopeActivities, ConsumablesSummary, MarginPlanner } from "./allocation-planning";
import styles from "./allocation.module.css";

type AllocationTemplate = Pick<AllocationDraft, "envelopes" | "minimum"> & { month: string; label: string };
type EnvelopeGesture = { post: AllocationPost; direction: 1 | -1; at: number; step: boolean };
type DraftMovement = { from: AllocationDraft; gesture?: EnvelopeGesture; id: number };
const repeatInterval = 700;
const briefOrder: readonly (BriefFocus | null)[] = [null, "margin", "consumables", "offers", "resources", "room",
  "cash", "envelope", "projects", "draft", "drift", "template"];
const noActivityPlan = emptyActivityPlan();
const noActivityFacts = emptyActivityFacts();
const expandablePosts = new Set<AllocationPost>(["vehicle", "work-adrien", "work-manon", "household-restaurants", "activities", "other-leisure"]);

export function AllocationWorkspace({ month, facts, initial, saved, revision, templates, insights }: {
  month: string; facts: AllocationFacts; initial: AllocationDraft; saved: SavedAllocation | null; revision: string;
  templates: readonly AllocationTemplate[]; insights?: AllocationInsights;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [history, setHistory] = useState<AllocationDraft[]>([]);
  const [movement, setMovement] = useState<DraftMovement>();
  const [waves, setWaves] = useState(true);
  const grid = useRef<HTMLDivElement>(null);
  const movementDetailId = useId();
  const gaugeDetailId = useId();
  const [focus, setFocus] = useState<BriefFocus | null>(null);
  const [gaugeFocus, setGaugeFocus] = useState<AllocationPost>();
  const drawerHeading = useRef<HTMLHeadingElement>(null);
  const headingMetrics = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const briefColumn = useAllocationBrief(briefOrder.indexOf(focus), headingMetrics, footer);
  const [selected, setSelected] = useState<AllocationPost>("groceries");
  const [projectId, setProjectId] = useState<string>(initial.projects[0]?.id ?? "");
  const [templateMonth, setTemplateMonth] = useState(templates[0]?.month);
  const [message, setMessage] = useState("");
  const [adjustmentNote, setAdjustmentNote] = useState("");
  const [reload, setReload] = useState(false);
  const [pending, start] = useTransition();
  const balance = allocationBalance(facts, draft);
  const plan = draft.activityPlan ?? noActivityPlan;
  const planFacts = facts.activityPlan ?? noActivityFacts;
  const planned = plannedBudget(plan, planFacts, draft.basis);
  const floors = activityFloors(facts, plan, draft.basis);
  const restocks = Object.values(plan.products).filter(item => item?.state === "buy").length;
  const conditionalInvalid = plan.extra && (extraIncomeTotal(plan.extra) > plan.extra.resources
    || plan.extra.destinations.saving > 0 && !plan.extra.goalId);
  const original = allocationBalance(facts, initial);
  const different = JSON.stringify(draft) !== JSON.stringify(initial);
  const withoutSimulation = (value: AllocationDraft) => ({ minimum: value.minimum, basis: value.basis, projects: value.projects,
    envelopes: value.envelopes, activityPlan: { ...noActivityPlan, ...value.activityPlan, extra: undefined } });
  const simulationOnly = different && JSON.stringify(withoutSimulation(draft)) === JSON.stringify(withoutSimulation(initial));
  const valid = balance.free !== null && balance.free >= 0 && !balance.belowFloor.length && !balance.badProjects.length
    && !planned.unpriced.length && !conditionalInvalid;
  const projects = draft.projects.filter(row => !row.marginGoal);
  const activeProject = projects.find(row => row.id === projectId);
  const template = templates.find(row => row.month === templateMonth);
  useLayoutEffect(() => {
    if (gaugeFocus) drawerHeading.current?.focus();
  }, [gaugeFocus]);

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
  }
  function editPlan(next: ActivityPlan, basis = draft.basis, onlyFree = false) {
    const change = changeActivityPlan(facts, draft, next, basis, onlyFree);
    if (change.locked) { setAdjustmentNote(allocationLabels[change.locked] + " est verrouillée."); return; }
    if (change.missing) { setAdjustmentNote("Il manque " + eur(change.missing) + " pour cet ajustement."); return; }
    const target = allocationPosts.find(key => change.draft.envelopes[key].cents > draft.envelopes[key].cents);
    update(basis !== draft.basis ? rebalanceAllocation(facts, change.draft) : change.draft,
      target ? { post: target, direction: 1, at: performance.now(), step: false } : undefined);
  }
  function reserve(amount: number) {
    if (amount > draft.minimum && (balance.free === null || amount - draft.minimum > balance.free)) {
      setAdjustmentNote("La marge actuelle ne couvre pas ce supplément de réserve.");
      return;
    }
    update({ ...draft, minimum: amount });
  }
  function savingsDraft(base: AllocationDraft, goalId: string, value: number, lock?: boolean): AllocationDraft | null {
    const destination = planFacts.savings.find(item => item.id === goalId);
    const previous = base.projects.find(project => project.marginGoal === goalId);
    if (!destination || !previous && base.projects.length >= maximumProjects || previous?.locked && previous.cents !== value) return null;
    const next = { id: previous?.id ?? crypto.randomUUID(), kind: "savings" as const, label: destination.label,
      cents: value, locked: lock ?? previous?.locked ?? true, links: [], marginGoal: goalId };
    const projects = base.projects.filter(row => row !== previous);
    if (value) projects.splice(previous ? base.projects.indexOf(previous) : projects.length, 0, next);
    return { ...base, projects };
  }
  function reserveSavings(goalId: string, value: number, lock?: boolean) {
    const next = savingsDraft(draft, goalId, value, lock);
    if (!next) { setAdjustmentNote("Vérifie la cagnotte choisie et son cadenas."); return; }
    const free = allocationBalance(facts, next).free;
    if (free === null || free < Math.min(0, balance.free ?? 0)) { setAdjustmentNote("La marge actuelle ne couvre pas cette réservation."); return; }
    update(next);
  }
  function realizeExtra() {
    const extra = plan.extra;
    if (!extra || balance.free === null || extraIncomeTotal(extra) > Math.min(balance.free, extra.resources)) return;
    const { clothes, friends, reserve, saving } = extra.destinations;
    const change = changeActivityPlan(facts, draft, { ...plan, extra: undefined,
      margin: { clothes: plan.margin.clothes + clothes, friends: plan.margin.friends + friends } }, draft.basis, true);
    if (change.locked || change.missing) { setAdjustmentNote("Vérifie les cadenas et la marge encore disponible."); return; }
    const candidate = { ...change.draft, minimum: draft.minimum + reserve };
    const currentSaving = draft.projects.find(row => row.marginGoal === extra.goalId)?.cents ?? 0;
    const result = saving && extra.goalId ? savingsDraft(candidate, extra.goalId, currentSaving + saving) : candidate;
    if (!result || (allocationBalance(facts, result).free ?? -1) < 0) { setAdjustmentNote("La répartition dépasse la marge ou la cagnotte est verrouillée."); return; }
    update(result);
  }
  function showEnvelope(key: AllocationPost) {
    setSelected(key);
    setFocus("envelope");
  }
  function closeGauge() {
    if (gaugeFocus) grid.current?.querySelector<HTMLButtonElement>(
      '[data-allocation-row="' + gaugeFocus + '"] button[aria-controls]')?.focus({ preventScroll: true });
    setGaugeFocus(undefined);
  }
  function selectGauge(key: AllocationPost) {
    if (!expandablePosts.has(key)) {
      setGaugeFocus(undefined);
      if (focus === "envelope" && selected === key) setFocus(null);
      else showEnvelope(key);
      return;
    }
    if (gaugeFocus === key) { closeGauge(); return; }
    setSelected(key);
    setFocus(null);
    setGaugeFocus(key);
  }
  function toggleFocus(id: BriefFocus) {
    setFocus(current => current === id ? null : id);
  }
  function editEnvelope(key: AllocationPost, fields: Partial<AllocationEnvelope>) {
    const row = { ...draft.envelopes[key], ...fields };
    const floor = envelopeFloor(floors, key, row);
    const next = { ...draft, envelopes: { ...draft.envelopes, [key]: row } };
    update(row.locked || row.cents >= floor ? next : changeEnvelope(facts, next, key, floor));
  }
  function undo() {
    const prior = history.at(-1);
    if (!prior) return;
    if (JSON.stringify(prior) === JSON.stringify(initial)) {
      setMovement(undefined);
      setFocus(current => current === "draft" ? null : current);
    } else setMovement(previous => ({ from: draft, id: (previous?.id ?? 0) + 1 }));
    setDraft(prior);
    setHistory(items => items.slice(0, -1));
    setMessage("");
    setAdjustmentNote("");
  }
  function apply() {
    if ((!valid && (!simulationOnly || conditionalInvalid)) || (!different && saved) || pending || reload) return;
    start(async () => {
      try {
        const response = await applyMonthAllocation(month, revision, draft, simulationOnly);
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
  const adjustmentCount = changes.length || latest.length;
  const deltas = new Map(latest.map(change => [change.key, change.delta]));
  const target = movement?.gesture?.post;
  const recipient = target && (deltas.get(target) ?? 0) > 0 ? target : undefined;
  const donors = recipient ? allocationPosts.filter(key => (deltas.get(key) ?? 0) < 0) : [];
  const showsPath = recipient !== undefined && donors.length > 0;
  const selectedRow = draft.envelopes[selected];
  const selectedFact = floors.posts[selected];
  const budgetState = balance.free === null ? "unknown" : balance.free < 0 ? "gap" : balance.free === 0 ? "even" : "surplus";
  const reservedProjects = draft.projects.filter(project => project.kind === "savings" && project.locked);
  const travelIds = new Set(planFacts.savings.filter(goal => goal.travel).map(goal => savingsGoalRef + goal.id));
  const travel = Math.min(facts.savings, facts.sources.filter(source =>
    source.kind === "savings" && (travelIds.has(source.id) || /\bvoyage\b/iu.test(source.label)))
    .reduce((sum, source) => sum + source.covered, 0));
  const otherSavings = facts.savings - travel;
  const frozenScale = Math.max(travel, facts.fixed);
  const locked = allocationPosts.filter(key => draft.envelopes[key].locked).length;
  return <div className={styles.studio} data-view={focus ?? "overview"} data-waves={waves ? "on" : "off"}
    data-has-movement={latest.length > 0 || undefined} data-has-transfer={showsPath || undefined}>
    <div className={styles.metrics} ref={headingMetrics}>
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
      <section className={styles.panel} data-gauge-focus={gaugeFocus || undefined} aria-labelledby="allocation-envelopes">
        <div className={styles.sectionHeading}><h2 id="allocation-envelopes">Enveloppes du mois</h2>
          <div className={styles.envelopeToolbar}>
            {locked > 0 && <span>{locked} {locked === 1 ? "verrouillée" : "verrouillées"}</span>}
            <button type="button" className={styles.waveToggle} aria-pressed={waves}
              title={waves ? "Mettre les vagues en pause" : "Relancer les vagues"}
              onClick={() => setWaves(active => !active)}><AudioWaveform size={14} aria-hidden /> Vagues</button>
          </div>
        </div>
        <div className={styles.protected}>
          {otherSavings > 0 && <span><ClayIcon name="savings" size={18} />
            <Link href="/cagnottes">Autre épargne réservée</Link> <b>{eur(otherSavings)}</b></span>}
          {reservedProjects.length > 0 && <button className={styles.protectedProjects} type="button" onClick={() => {
            const first = reservedProjects[0]!;
            if (first.marginGoal) setFocus("margin");
            else { setProjectId(first.id); setFocus("projects"); }
          }}><LockKeyhole size={13} aria-hidden /> {reservedProjects.length === 1 ? reservedProjects[0]!.label : reservedProjects.length + " cagnottes protégées"}</button>}
          {facts.protectedOther > 0 && <span>Autres dépenses couvertes <b>{eur(facts.protectedOther)}</b></span>}
        </div>
        <MovementSummary changes={latest} post={target} expanded={focus === "draft"}
          detailId={movementDetailId} onDetails={() => toggleFocus("draft")} />
        <div className={styles.gaugeField}>
          <TransferPaths grid={grid} recipient={recipient} donors={donors} movementId={movement?.id ?? 0} />
          <div className={styles.envelopes} ref={grid}>
          <FrozenGauge label="Charges fixes" cents={facts.fixed} scale={frozenScale} icon="housing" />
          <FrozenGauge label="Épargne Voyage" cents={travel} scale={frozenScale} icon="travel" href="/cagnottes" />
          {allocationPosts.map(key =>
          <EnvelopeGauge key={key} post={key} row={draft.envelopes[key]} initial={initial.envelopes[key]} facts={floors}
            delta={deltas.get(key) ?? 0} pending={pending} selected={gaugeFocus === key || !gaugeFocus && focus === "envelope" && selected === key}
            detailId={expandablePosts.has(key) ? gaugeDetailId : undefined}
            receivesTransfer={showsPath && recipient === key} onAdjust={(value, step) => adjust(key, value, step)}
            onLock={() => editEnvelope(key, { locked: !draft.envelopes[key].locked })}
            onSelect={() => selectGauge(key)} />)}
          </div>
        </div>
        {gaugeFocus && <section id={gaugeDetailId} className={styles.gaugeDrawer} aria-labelledby={gaugeDetailId + "-title"}
          onKeyDown={event => {
            if (event.key === "Escape") { event.preventDefault(); closeGauge(); }
          }}>
          <div className={styles.activityDetailHead}>
            <h3 id={gaugeDetailId + "-title"} tabIndex={-1} ref={drawerHeading}>{allocationLabels[gaugeFocus]}</h3>
            <div className={styles.gaugeDrawerActions}>
              <button type="button" className={styles.secondary} onClick={() => showEnvelope(gaugeFocus)}>Plancher et priorité</button>
              <button type="button" className={styles.secondary} onClick={closeGauge}>Replier</button>
            </div>
          </div>
          <EnvelopeActivities key={gaugeFocus} post={gaugeFocus} plan={plan} facts={planFacts} basis={draft.basis}
            parentAmount={draft.envelopes[gaugeFocus].cents} pending={pending} onChange={next => editPlan(next)} />
          {adjustmentNote && <small className={styles.warning}>{adjustmentNote}</small>}
        </section>}
        <div className={styles.gaugeLegend} aria-label="Légende des jauges">
          <span><i data-symbol="target" aria-hidden /> Objectif</span>
          <span><i data-symbol="range" aria-hidden /> Fourchette estimée</span>
          <span><i data-symbol="floor" aria-hidden /> Plancher</span><span className={styles.stepLegend}>Flèches par pas de 5 €</span>
        </div>
      </section>

      <aside className={styles.workspaceAside} aria-label="Piloter le mois">
        <div className={styles.briefColumn} ref={briefColumn} data-brief-focused={focus ?? undefined}>
          <BriefSection id="margin" title="Marge à répartir"
            summary={balance.free === null ? "À confirmer" : balance.free < 0 ? eur(-balance.free) + " à libérer"
              : <b>{eur(balance.free)} libres</b>}
            focus={focus} onFocus={toggleFocus} priority={97}>
            <MarginPlanner plan={plan} facts={planFacts} draft={draft} pending={pending} free={balance.free}
              onChange={next => editPlan(next, draft.basis, true)} onReserve={reserve} onSaving={reserveSavings} onRealize={realizeExtra}
              active={focus === "margin"} />
          </BriefSection>
          <BriefSection id="consumables" title="Consommables" summary={restocks ? restocks + " à racheter" : "Liste des réachats"}
            focus={focus} onFocus={toggleFocus}><ConsumablesSummary plan={plan} month={month} /></BriefSection>
          <AllocationContextCards month={month} facts={facts} draft={draft} saved={saved} cash={insights?.cash}
            pending={pending} focus={focus} onFocus={toggleFocus} onChoose={update}
            onUseBasis={basis => draft.activityPlan ? editPlan(plan, basis) : update(rebalanceAllocation(facts, { ...draft, basis }))} onSelect={showEnvelope} />
          <BriefSection id="envelope" title={allocationLabels[selected]} summary={<span>Plancher <b>{eur(envelopeFloor(floors, selected, selectedRow))}</b></span>}
            focus={focus} onFocus={toggleFocus}>
            {focus === "envelope" && <div className={styles.sideContent}>
              <div className={styles.settingGrid}>
                <label>Enveloppe<select value={selected} onChange={event => setSelected(event.currentTarget.value as AllocationPost)}>
                  {allocationPosts.map(key => <option key={key} value={key}>{allocationLabels[key]}</option>)}
                </select></label>
                <label>Ordre de réduction<select value={selectedRow.priority} disabled={pending}
                  onChange={event => editEnvelope(selected, { priority: event.currentTarget.value as AllocationEnvelope["priority"] })}>
                  <option value="first">Réduire en premier</option><option value="normal">Ordre normal</option><option value="last">Préserver autant que possible</option>
                </select></label>
              </div>
              <div className={styles.inline}>Plancher personnel <AmountButton name="Montant du plancher" cents={selectedRow.floor}
                key={selected} disabled={pending} onCommit={floor => editEnvelope(selected, { floor })} />
                {selectedFact.engaged > 0 && <small>{eur(selectedFact.engaged)} déjà engagés</small>}
              </div>
              <small>{selectedFact.low !== undefined && selectedFact.high !== undefined
                ? <>Fourchette estimée <b>{eur(selectedFact.low)} – {eur(selectedFact.high)}</b></>
                : <>Estimation <b>{eur(selectedFact.estimate)}</b></>}</small>
              <AllocationEnvelopeInsights month={month} selected={selected} facts={facts} draft={draft} insights={insights} />
            </div>}
          </BriefSection>
          <BriefSection id="projects" title="Projets et cagnottes"
            summary={projects.length > 0 ? <>{projects.length} {projects.length === 1 ? "projet" : "projets"} · <b>{eur(projects.reduce((sum, project) => sum + projectAllocation(facts, project).additional, 0))}</b> à financer</>
              : "Ajouter un projet"} focus={focus} onFocus={toggleFocus}>
            <div className={styles.sideContent} hidden={focus !== "projects"}>
              {projects.length > 0 && <div className={styles.projectSelect}>
                <select aria-label="Projet à afficher" value={activeProject?.id ?? ""} onChange={event => setProjectId(event.currentTarget.value)}>
                  <option value="">Nouveau projet</option>
                  {projects.map(project => <option key={project.id} value={project.id}>{project.label}</option>)}
                </select>
              </div>}
              <ProjectEditor key={activeProject?.id ?? "new"} month={month} today={insights?.today ?? month + "-01"}
                cash={insights?.cash.dated} project={activeProject} facts={facts} draft={draft} pending={pending}
                onCommit={(project, from) => { update(changeProject(facts, draft, project, from)); setProjectId(project.id); setFocus("draft"); }}
                onRemove={id => { update({ ...draft, projects: draft.projects.filter(row => row.id !== id) }); setProjectId(""); }} />
            </div>
            {focus !== "projects" && projects.length > 0 && <div className={styles.projectRail} data-brief-level="2">
              {projects.map(project => <button key={project.id} className={styles.briefLink} type="button" onClick={() => {
                setProjectId(project.id); setFocus("projects");
              }}>{project.locked && <LockKeyhole size={12} aria-hidden />}{project.label}</button>)}
            </div>}
          </BriefSection>
          {(latest.length > 0 || changes.length > 0) && <BriefSection id="draft" title="Dans le brouillon" focus={focus} onFocus={toggleFocus}
            summary={original.remainder !== null && balance.remainder !== null && original.remainder !== balance.remainder
              ? <>{eur(original.remainder)} → <b>{eur(balance.remainder)}</b></>
              : adjustmentCount + (adjustmentCount === 1 ? " ajustement" : " ajustements")}>
            <div className={styles.draftChanges} id={movementDetailId} data-brief-level="2">
              {latest.length > 0 && <div><small>Dernier mouvement</small><ChangeList changes={latest} /></div>}
              {changes.length > 0 && <div><small>Depuis le départ</small><ChangeList changes={changes} /></div>}
            </div>
          </BriefSection>}
          {template && <BriefSection id="template" title="Reprendre un mois" summary={template.label} focus={focus} onFocus={toggleFocus}>
            <div className={styles.previous} data-brief-level="2">
            <label>Mois de référence<select value={templateMonth} disabled={pending} onChange={event => setTemplateMonth(event.currentTarget.value)}>
              {templates.map(row => <option value={row.month} key={row.month}>{row.label}</option>)}
            </select></label>
            <button type="button" className={styles.secondary} disabled={pending} onClick={() => {
              const next = { ...draft, minimum: template.minimum, envelopes: Object.fromEntries(allocationPosts.map(key => {
                const old = template.envelopes[key];
                return [key, draft.envelopes[key].locked ? draft.envelopes[key]
                  : { ...old, cents: Math.max(old.cents, envelopeFloor(floors, key, old)) }];
              })) as AllocationDraft["envelopes"] };
              update(next);
            }}>Reprendre les réglages</button>
            </div>
          </BriefSection>}
        </div>
        <div className={styles.footer} ref={footer}>
          {adjustmentNote && <small role="status" className={styles.warning}>{adjustmentNote}</small>}
          {balance.belowFloor.length > 0 && <small className={styles.warning}>Plancher à couvrir · {balance.belowFloor.map(key => allocationLabels[key]).join(", ")}</small>}
          {balance.badProjects.length > 0 && <small className={styles.warning}>Montant engagé à couvrir · {balance.badProjects.map(row => row.label).join(", ")}</small>}
          {planned.unpriced.length > 0 && <small className={styles.warning}>Prix à compléter · {planned.unpriced.join(", ")}</small>}
          {conditionalInvalid && <small className={styles.warning}>Vérifie le montant et la cagnotte de la rentrée éventuelle.</small>}
          {facts.partial && <small className={styles.note}>Montants à confirmer dans les prévisions.</small>}
          {message && <small role="status">{message}</small>}
          <button type="button" className={styles.secondary} disabled={!history.length || pending} onClick={undo}><Undo2 size={15} aria-hidden /> Annuler</button>
          {reload
            ? <button type="button" className={styles.primary} onClick={() => { setReload(false); router.refresh(); }}>Recharger</button>
            : <button type="button" className={styles.primary}
              disabled={(!valid && (!simulationOnly || !!conditionalInvalid)) || (!different && !!saved) || pending}
              onClick={apply}>{pending ? "Enregistrement…" : simulationOnly ? "Enregistrer la simulation"
                : saved ? "Appliquer les modifications" : "Appliquer les objectifs"}</button>}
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
  const [compares, setCompares] = useState(false);
  const coverage = projectAllocation(facts, value);
  const sources = facts.sources.filter(source => source.kind === value.kind);
  const occupied = new Set(draft.projects.filter(other => other.id !== value.id).flatMap(other => other.links));
  const missing = value.links.filter(id => !sources.some(source => source.id === id));
  const complete = value.label.trim().length > 0 && value.cents >= coverage.engaged && missing.length === 0;
  const preview = complete && allocationBalance(facts, changeProject(facts, draft, { ...value, id: value.id || "draft" }, from));
  const comparing = compares && value.cents > 0 && missing.length === 0;
  return <form className={styles.projectForm} data-comparing={comparing || undefined} onSubmit={event => {
    event.preventDefault();
    if (complete && !pending && (project || draft.projects.length < maximumProjects))
      onCommit({ ...value, id: value.id || crypto.randomUUID(), label: value.label.trim() }, from);
  }}>
    <label className={styles.projectName} htmlFor={labelId} hidden={comparing}>Nom du projet<input id={labelId} maxLength={70} value={value.label} required
      placeholder="Week-end à Fontès" onChange={event => setValue({ ...value, label: event.currentTarget.value })} /></label>
    <label className={styles.projectChoice} hidden={comparing}>Type<select value={value.kind} disabled={value.locked} onChange={event => setValue({ ...value, kind: event.currentTarget.value as AllocationProject["kind"], links: [] })}>
        <option value="outing">Sortie ou achat</option><option value="savings">Cagnotte</option>
      </select></label>
    <div className={styles.projectBudget} hidden={comparing} data-locked={value.locked || undefined}>
      <div className={styles.inline}>Budget <AmountButton cents={value.cents} name="Budget du projet" disabled={value.locked || pending}
        onCommit={cents => setValue(current => ({ ...current, cents }))} /></div>
      <LockButton locked={value.locked} label={value.label || "le projet"} onToggle={() => setValue({ ...value, locked: !value.locked })} />
    </div>
    {!comparing && <label className={styles.projectChoice}>Financement<select value={from ?? ""} onChange={event => setFrom(event.currentTarget.value as AllocationPost || undefined)}>
      <option value="">Utiliser la marge puis répartir</option>
      {allocationPosts.filter(key => !draft.envelopes[key].locked).map(key => <option key={key} value={key}>Prendre sur {allocationLabels[key]}</option>)}
    </select></label>}
    {!comparing && <label className={styles.projectChoice}>{value.kind === "outing" ? "Rattacher une carte du mois" : "Rattacher un versement déjà prévu"}
      <select value="" disabled={value.locked || value.links.length >= 12} onChange={event => {
        const id = event.currentTarget.value;
        const linked = { ...value, links: [...value.links, id] };
        setValue({ ...linked, cents: Math.max(value.cents, projectAllocation(facts, linked).engaged) });
      }}>
        <option value="">{value.kind === "outing" ? "Choisir une carte" : "Choisir une réservation"}</option>
        {sources.filter(row => !value.links.includes(row.id) && !occupied.has(row.id)).map(row =>
          <option value={row.id} key={row.id}>{row.label} · {eur(row.covered)}</option>)}
      </select>
    </label>}
    {!comparing && value.links.length > 0 && <div className={styles.linked}>
      <span>Déjà pris en compte <b>{eur(coverage.covered)}</b></span>
      {value.links.length > 0 && <select aria-label="Retirer un rattachement" value="" disabled={value.locked}
        onChange={event => setValue({ ...value, links: value.links.filter(id => id !== event.currentTarget.value) })}>
        <option value="">Retirer un rattachement</option>
        {value.links.map(id => <option key={id} value={id}>{sources.find(source => source.id === id)?.label ?? "Rattachement devenu indisponible"}</option>)}
      </select>}
    </div>}
    <small>{comparing && <><strong>{value.label.trim() || "Projet"}</strong> · </>}
      À financer <b>{eur(coverage.additional)}</b>{missing.length > 0 && " · Rattachement à vérifier"}
      {preview && preview.free !== null && <> · {preview.free < 0 ? "Reste à libérer " : "Marge après arbitrage "}<b>{eur(Math.abs(preview.free))}</b></>}
    </small>
    {comparing && <AllocationProjectComparison month={month} today={today} facts={facts} draft={draft} project={value} cash={cash} />}
    <div className={styles.projectActions}>
      <button className={styles.secondary} type="submit" disabled={!complete || pending || !project && draft.projects.length >= maximumProjects}>
        {!project && <Plus size={14} aria-hidden />}{project ? "Mettre à jour le projet" : "Ajouter au brouillon"}
      </button>
      {project && <button type="button" disabled={project.locked || pending} onClick={() => onRemove(project.id)}>Retirer du brouillon</button>}
      {value.cents > 0 && !missing.length && <button type="button" className={styles.briefLink} aria-pressed={comparing}
        onClick={() => setCompares(current => !current)}>{comparing ? "Revoir le financement" : "Comparer deux dates"}</button>}
      {value.kind === "savings" && <Link href="/cagnottes">Ouvrir Cagnottes</Link>}
    </div>
  </form>;
}

export function ClosedAllocation({ settings, workMeals }: {
  settings: MonthDecisionSettings; workMeals?: { adrien: number; manon: number; partial: boolean };
}) {
  const targets = Object.entries(readCategoryTargets(settings)).flatMap(([key, value]) => {
    if (!Object.hasOwn(monthGoalPosts, key)) return [];
    const parsed = readAllocationAmount(value);
    return parsed === null ? [] : [[key as keyof typeof monthGoalPosts, parsed] as const];
  });
  const opening = settings.allocation?.opening.targets;
  const plan = settings.allocation?.activityPlan;
  const activities = Object.entries(plan?.activities ?? {}).filter(([, row]) => row.count > 0);
  return <section className={styles.closed} aria-label="Objectifs enregistrés">
    {targets.length ? <table>
      <thead><tr><th>Enveloppe</th>{opening && <th>Objectif de départ</th>}<th>Dernier objectif</th></tr></thead>
      <tbody>{targets.map(([key, value]) => <tr key={key}><th scope="row">{monthGoalPosts[key]}</th>
        {opening && <td>{opening[key] === undefined ? "—" : eur(opening[key])}</td>}<td>{eur(value)}</td></tr>)}</tbody>
    </table> : <p>Aucun objectif enregistré pour ce mois.</p>}
    {settings.allocation?.projects.length ? <ul className={styles.changes}>{settings.allocation.projects.map(project =>
      <li key={project.id}><span>{project.label}</span><b>{eur(project.cents)}</b></li>)}</ul> : null}
    {activities.length > 0 && <section>
      <h2>Activités et habitudes prévues</h2>
      <ul className={styles.changes}>{activities.map(([key, row]) => {
        const used = key === "adrien" || key === "manon" ? workMeals?.[key] : undefined;
        return <li key={key}><span>{activityRows[key as ActivityKey].label}</span>
          <b>{used === undefined ? "Prévu " + row.count : (workMeals?.partial ? "Au moins " : "") + used + " sur " + row.count}</b></li>;
      })}</ul>
      {plan?.workShared && workMeals && <p>{workMeals.adrien + workMeals.manon} repas repérés pour le couple · plafond 3</p>}
    </section>}
  </section>;
}
