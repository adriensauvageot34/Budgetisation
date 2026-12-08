"use client";

import { createContext, Suspense, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ChevronDown, X } from "lucide-react";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { useLayoutMotion } from "@/components/layout/use-layout-motion";
import { replaceViewSearch } from "@/components/layout/view-search";
import { startDetailTiming } from "@/components/layout/detail-timing";
import { focusCategoryRankingRow } from "@/components/layout/category-ranking";
import { prepareHistoryDetail } from "@/components/runtime/query-client";
import { addDays, addMonths, parseLocalDate, type LocalDate } from "@/core/time";
import { queryResourceKeys } from "@/query-api";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import type { YearMonth } from "@/core/time";
import type { Money } from "@/core/money";
import { savingsMoney } from "@/domain/phase2/savings-goals";
import type { MomentLifeMoneySummary, MonthBalanceSummaryReadModel, MonthCategoriesReadModel, MonthLifeMoneyReadModel, MonthSpendingNatureReadModel } from "@/query-api";
import { BalanceDetail, type BalanceTarget, type DetailSelection, type OpenDetail } from "./balance-dashboard-details";
import { AmountBar, AmountBars, BalanceCollections, BalancePurchaseReturn, DetailRows, PagedRows, chartMaximum, formatDelta, metricValue, moneyAmount, stateValue, visibleValue } from "./balance-dashboard-widgets";
import { DailySpendingTrend, MonthTimeline, SpendingComparison, categoryColors } from "./balance-dashboard-charts";
import { formatCount, formatFrenchDate, formatFrenchDateRange, formatHistoricalRank, spendingPresentationLabel } from "./presentation";
import { useAdaptiveColumn } from "@/components/layout/content-density";
import { BalanceAtom, BalanceLayout } from "./balance-density";
import { publicationMetasAreCoherent } from "./publication-coherence";
import { MoneyMetric, formatMoney } from "./renderers";
import { historyV2Href, overlayTargetKey, parseHistoryOverlaySearch } from "./route-state";
import type { BalanceDailySeries, HistoryOverlayTarget, HistoryV2InitialState } from "./types";
import { useHistoryPageState } from "./use-history-page-state";
import type { RealizedBudgetPart, RealizedBudgetReading } from "./realized-budget-reading";
import { RealizedPostCards } from "./realized-post-cards";
import { MonthGoalComparison, MonthGoalGroups, type MonthGoalGroup } from "@/components/layout/month-goal-comparison";
import { isAdditionalMonthGoalPost, type MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import styles from "./balance-dashboard.module.css";

type PanelKind = "budget" | "account" | "summary" | "categories" | "life" | "review" | "goals";
type Explorer = Extract<PanelKind, "summary" | "categories" | "life" | "review" | "goals">;
type Placement = "distribution" | "budget";
type SavedAllocation = { id: string; label: string; cents: number; accounted: boolean };
type LivretFlow = { deposits: number; withdrawals: number; net: number };
type LivretReading = { net: number; accounts: readonly (LivretFlow & { id: string; label: string })[] };
const emptyLinks: ReadonlySet<string> = new Set();

const linkedDetailLabels: Record<HistoryOverlayTarget["kind"], string> = {
  bridge: "Écart avec mon compte",
  category: "Détail de la catégorie",
  segment: "Détail du poste",
  activity: "Détail de l’activité",
  moment: "Détail du moment",
  place: "Détail du lieu",
  journal: "Détail du jour",
};

function detailKey(target: BalanceTarget) {
  return target.kind === "minimal" ? "minimal" : overlayTargetKey(target);
}

function panelFor(selection?: DetailSelection): PanelKind | undefined {
  if (selection?.placement === "distribution") return "categories";
  if (selection?.placement === "budget") return "budget";
  switch (selection?.target.kind) {
    case "bridge": return "account";
    case "journal":
    case "minimal": return "summary";
    case "category": return "categories";
    case "segment": return "categories";
    case undefined: return undefined;
    default: return "life";
  }
}

const BalanceInteraction = createContext<{
  readonly root?: DetailSelection;
  readonly revision: number;
  readonly isActive: (target: BalanceTarget, placement?: Placement) => boolean;
  readonly onOpen: OpenDetail;
  readonly onLayout: (update: () => void) => void;
  readonly prepare: (target?: BalanceTarget) => void;
  readonly reset: () => void;
  readonly detail: ReactNode;
  readonly linkedMoments: ReadonlySet<string>;
}>({ revision: 0, isActive: () => false, onOpen: () => {}, onLayout: update => update(), prepare: () => {}, reset: () => {}, detail: null, linkedMoments: emptyLinks });

function DetailSlot({ kind, target, placement }: {
  readonly kind?: BalanceTarget["kind"];
  readonly target?: BalanceTarget;
  readonly placement?: Placement;
}) {
  const { root, isActive, detail } = useContext(BalanceInteraction);
  if (root?.placement !== placement) return null;
  return (target ? isActive(target, placement) : root?.target.kind === kind) ? detail : null;
}

export function ComposerBalanceDashboard({ month, initialState, initialDetail, subcategoryLabels, dailySeries, includeFixed, forecastReview, goals, goalsAction, budgetReading, savings = [], livret, toolbarActions, toolbarClassName }: {
  readonly month: YearMonth;
  readonly initialState: Extract<HistoryV2InitialState, { kind: "balance" }>;
  readonly initialDetail?: HistoryOverlayTarget;
  readonly subcategoryLabels: Readonly<Record<string, string>>;
  readonly dailySeries: Promise<BalanceDailySeries | null>;
  readonly includeFixed?: boolean;
  readonly forecastReview?: ReactNode;
  readonly goals?: MonthGoalReport;
  readonly goalsAction?: ReactNode;
  readonly budgetReading: RealizedBudgetReading;
  readonly savings?: readonly SavedAllocation[];
  readonly livret?: LivretReading;
  readonly toolbarActions: ReactNode;
  readonly toolbarClassName?: string;
}) {
  const state = useHistoryPageState(month, initialState);
  const { revision, changeLayout } = useLayoutMotion("balance-layout");
  const left = useAdaptiveColumn(revision, "[data-fit-detail], .inline-balance-data", "balance-layout", undefined, "pages");
  const right = useAdaptiveColumn(revision, ".inline-balance-data", "balance-layout", undefined, "pages");
  const [explorer, setExplorer] = useState<Explorer | undefined>("goals");
  const [goalGroup, setGoalGroup] = useState<MonthGoalGroup>("main");
  const [narrowView, setNarrowView] = useState<"budget" | "explanations">(initialDetail ? "explanations" : "budget");
  const [stack, setStack] = useState<readonly DetailSelection[]>(() =>
    initialDetail ? [{ target: initialDetail, label: linkedDetailLabels[initialDetail.kind] }] : []);
  const id = useId();
  const opener = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef<PanelKind | undefined>(undefined);
  const restoreCategory = useRef<string>(undefined);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const dashboard = useRef<HTMLDivElement>(null);
  const returnPurchase = useRef<string>(undefined);
  const returnNested = useRef<string>(undefined);
  const restored = useRef(false);
  const timing = useRef<ReturnType<typeof startDetailTiming>>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const [journalLinks, setJournalLinks] = useState<{ date: LocalDate; momentIds: ReadonlySet<string> }>();
  const root = stack[0];
  const current = stack.at(-1);
  const origin = panelFor(root);
  const activeExplorer = origin === "summary" || origin === "categories" || origin === "life" ? origin
    : origin === "account" ? undefined : explorer;
  const goalRows = Object.values(goals ?? {}).filter(row => row && (row.key !== "end" || row.target !== null));
  const groupedGoals = goalRows.some(row => isAdditionalMonthGoalPost(row.key))
    && goalRows.some(row => !isAdditionalMonthGoalPost(row.key));
  const linkedMoments = root?.target.kind === "journal" && root.target.date === journalLinks?.date ? journalLinks.momentIds : emptyLinks;
  const onJournalLinks = useCallback((date: LocalDate, momentIds: readonly string[]) => setJournalLinks({ date, momentIds: new Set(momentIds) }), []);
  const onDetailReady = useCallback(() => {
    timing.current?.visible("content");
    requestAnimationFrame(() => {
      const purchase = returnPurchase.current;
      const nested = returnNested.current;
      if (!purchase && !nested) return;
      returnPurchase.current = undefined;
      returnNested.current = undefined;
      const selector = purchase ? "[data-balance-purchase]" : "[data-balance-trigger]";
      const source = Array.from(dashboard.current?.querySelectorAll<HTMLElement>(selector) ?? [])
        .find(element => purchase ? element.dataset.balancePurchase === purchase : element.dataset.balanceTrigger === nested);
      (source ?? detailTitle.current)?.focus({ preventScroll: true });
    });
  }, []);
  const rememberPurchase = useCallback((purchase: string) => replaceViewSearch({ achat: purchase }), []);

  useLayoutEffect(() => () => {
    if (previewTimer.current !== null) clearTimeout(previewTimer.current);
    timing.current?.cancel();
  }, []);

  useLayoutEffect(() => {
    if (!restored.current) {
      restored.current = true;
      const search = Object.fromEntries(new URLSearchParams(window.location.search));
      returnPurchase.current = search.achat;
      const target = parseHistoryOverlaySearch(search);
      const parent = search.origine ? parseHistoryOverlaySearch(Object.fromEntries(new URLSearchParams(search.origine))) : undefined;
      if (target && (parent || !current || detailKey(target) !== detailKey(current.target))) {
        setStack([...(parent ? [{ target: parent, label: linkedDetailLabels[parent.kind] }] : []), { target, label: linkedDetailLabels[target.kind] }]);
        return;
      }
    }
    const url = new URL(historyV2Href({
      month, view: "balance", surface: "composer",
      overlay: current?.target.kind === "minimal" ? undefined : current?.target,
    }), window.location.origin);
    const parent = stack.length > 1 && root && root.target.kind !== "minimal" ? new URL(historyV2Href({ month, view: "balance", surface: "composer", overlay: root.target }), window.location.origin).searchParams : undefined;
    parent?.delete("month");
    replaceViewSearch({ ...Object.fromEntries(["journal", "entity", "entityId", "axis", "bucket", "necessity", "behavior"]
      .map(key => [key, url.searchParams.get(key) ?? undefined])), origine: parent?.toString() });
    if (current) {
      timing.current?.visible("structure");
      const heading = detailTitle.current;
      if (!returnPurchase.current && !returnNested.current && !heading?.parentElement?.contains(document.activeElement)) heading?.focus({ preventScroll: true });
    } else if (restoreFocus.current) {
      const source = opener.current;
      const category = restoreCategory.current;
      if (!category || !focusCategoryRankingRow(dashboard.current, category)) {
        const target = source?.isConnected && source.getClientRects().length > 0 ? source : document.getElementById(id + "-" + restoreFocus.current + "-heading");
        target?.focus({ preventScroll: true });
      }
      restoreFocus.current = undefined;
      restoreCategory.current = undefined;
    }
  }, [current, id, month, root, stack.length]);

  if (state.kind !== "balance") return null;

  const summary = stateValue(state.summary);
  const categories = stateValue(state.categories);
  const spending = stateValue(state.spendingNature);
  const life = stateValue(state.lifeMoney);
  const moments = visibleValue(life?.moments);
  const relatedMoments = moments?.status === "KNOWN" || moments?.status === "PARTIAL" ? moments.items : [];
  const publications = [summary, categories, spending, life].flatMap(model => model ? [model.publicationMeta] : []);
  if (publications.length && !publicationMetasAreCoherent(publications)) {
    return <>
      <AppToolbarContent className={toolbarClassName}>{toolbarActions}</AppToolbarContent>
      <p role="alert" className={styles.unavailable}>Le bilan rassemble des versions de données différentes. Actualise la page pour le consulter.</p>
    </>;
  }

  function reset() {
    timing.current?.cancel();
    replaceViewSearch({ achat: undefined });
    returnPurchase.current = undefined;
    returnNested.current = undefined;
    restoreFocus.current = origin;
    restoreCategory.current = root?.target.kind === "category" ? root.target.categoryId : undefined;
    setStack([]);
  }

  function closeDetail() {
    changeLayout(reset);
  }

  function previousDetail() {
    if (stack.length <= 1) closeDetail();
    else changeLayout(() => {
      returnNested.current = current && detailKey(current.target);
      replaceViewSearch({ achat: undefined });
      setStack(items => items.slice(0, -1));
    });
  }

  function isActive(target: BalanceTarget, placement?: Placement) {
    return root?.placement === placement && !!root && detailKey(root.target) === detailKey(target);
  }

  function showDetail(selection: DetailSelection) {
    if (isActive(selection.target, selection.placement) && (root?.anchor === selection.anchor || selection.target.kind === "moment")) {
      closeDetail();
      return;
    }
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    timing.current?.cancel();
    timing.current = startDetailTiming("bilan");
    replaceViewSearch({ achat: undefined });
    returnPurchase.current = undefined;
    returnNested.current = undefined;
    changeLayout(() => {
      const panel = panelFor(selection);
      if (panel === "summary" || panel === "categories" || panel === "life") setExplorer(panel);
      setNarrowView(panel === "budget" ? "budget" : "explanations");
      setStack([selection]);
    });
  }

  function toggleExplorer(panel: Explorer) {
    changeLayout(() => {
      if (root && origin !== "budget") reset();
      setExplorer(activeExplorer === panel ? undefined : panel);
    });
  }

  function prepare(target?: BalanceTarget) {
    if (previewTimer.current !== null) clearTimeout(previewTimer.current);
    if (target?.kind !== "journal" && target?.kind !== "category") return;
    const scope = { subject: { kind: "household" as const }, time: { kind: "month" as const, month } };
    previewTimer.current = setTimeout(() => {
      const request = target.kind === "journal"
        ? prepareHistoryDetail({ resource: queryResourceKeys.historyDayJournal, scope, params: { date: target.date } })
        : prepareHistoryDetail({ resource: queryResourceKeys.historyCategoryDetail, scope, params: { categoryId: target.categoryId } });
      void request.catch(() => undefined);
    }, 180);
  }

  const detailId = id + "-detail";
  const detail = current && <section className={styles.inlineDetail} id={detailId} data-detail-kind={current.target.kind} aria-labelledby={detailId + "-title"}>
    <div className={styles.detailHeader}>
      {stack.length > 1 && <button type="button" aria-label="Revenir au détail précédent"
        onClick={previousDetail}><ArrowLeft aria-hidden size={16} /></button>}
      <h3 id={detailId + "-title"} ref={detailTitle} tabIndex={-1}>{current.label}</h3>
      <button type="button" aria-label="Fermer le détail" className={styles.close} onClick={closeDetail}><X aria-hidden size={17} /></button>
    </div>
    <BalanceDetail key={detailKey(current.target)} selection={current} month={month} bankReading={budgetReading}
      subcategoryLabels={subcategoryLabels} onReady={onDetailReady} onJournalLinks={onJournalLinks}
      onOpen={selection => {
        timing.current?.cancel();
        timing.current = startDetailTiming("bilan");
        changeLayout(() => setStack(items => [...items, selection]));
      }} />
  </section>;

  return <BalanceLayout.Provider value={changeLayout}><BalanceInteraction.Provider value={{ root, revision, isActive, onOpen: showDetail, onLayout: changeLayout, prepare, reset, detail, linkedMoments }}>
    <BalancePurchaseReturn.Provider value={rememberPurchase}>
    <AppToolbarContent className={toolbarClassName}>
      <MonthResult month={month} reading={budgetReading} canReviewAccount={!!summary} />
      {toolbarActions}
    </AppToolbarContent>
    <div ref={dashboard} className={styles.dashboard} data-month-balance data-focus={origin} data-narrow-view={narrowView}
      onKeyDown={event => {
        if (event.key !== "Escape" || !current) return;
        event.preventDefault();
        previousDetail();
      }}>
      <div className={styles.narrowViews} role="group" aria-label="Lecture du bilan">
        <button type="button" aria-pressed={narrowView === "budget"} onClick={() => changeLayout(() => setNarrowView("budget"))}>Budget réalisé</button>
        <button type="button" aria-pressed={narrowView === "explanations"} onClick={() => changeLayout(() => setNarrowView("explanations"))}>Comprendre le mois</button>
      </div>
      <div className={styles.panelGrid}>
        <div ref={left} className={styles.column} data-side="left">
          <BalanceRegion kind="budget" headingId={id + "-budget-heading"} title="Budget réalisé" icon="overview">
            {budgetReading.rows.length ? <RealizedBudgetRows reading={budgetReading} savings={savings} livret={livret} moments={relatedMoments} />
              : <BalanceAtom name="budget-status" priority={100} minimum={1}><p className={styles.note}>Détail des dépenses indisponible pour ce mois.</p></BalanceAtom>}
          </BalanceRegion>
        </div>
        <div ref={right} className={styles.column} data-side="right">
          {goalRows.length > 0 && <BalanceRegion kind="goals" headingId={id + "-goals-heading"} title="Objectifs du mois" icon="overview"
            expanded={activeExplorer === "goals"} onToggle={() => toggleExplorer("goals")}>
            {groupedGoals && <BalanceAtom name="goal-groups" priority={115} minimum={1}>
              <MonthGoalGroups selected={goalGroup} onSelect={group => changeLayout(() => setGoalGroup(group))} />
            </BalanceAtom>}
            {goalRows.filter(row => !groupedGoals || isAdditionalMonthGoalPost(row.key) === (goalGroup === "additional"))
              .map(row => <BalanceAtom key={row.key} name={"goal-" + row.key} priority={105} minimum={1}>
              <MonthGoalComparison reading={row} />
            </BalanceAtom>)}
            {goalsAction && <BalanceAtom name="goal-next-month" priority={90}>
              <div className={styles.goalsAction}>{goalsAction}</div>
            </BalanceAtom>}
          </BalanceRegion>}
          <BalanceRegion kind="account" headingId={id + "-account-heading"} title="À comprendre ce mois-ci" icon="expenses">
            <MonthExplanation reading={budgetReading} canReviewAccount={!!summary} />
          </BalanceRegion>
          <BalanceRegion kind="categories" headingId={id + "-categories-heading"} title="Répartition et écarts à l’habitude" icon="categories"
            expanded={activeExplorer === "categories"} onToggle={() => toggleExplorer("categories")}>
            {root?.target.kind === "segment" && !root.placement && <BalanceAtom name="linked-segment" priority={115} minimum={1}><DetailSlot kind="segment" /></BalanceAtom>}
            <CategoryCard model={categories} spending={spending} failed={state.categories.status === "error"} uncertain={budgetReading.uncategorizedShare !== undefined} />
          </BalanceRegion>
          <BalanceRegion kind="summary" headingId={id + "-summary-heading"} title="Dépenses par jour" icon="overview"
            expanded={activeExplorer === "summary"} onToggle={() => toggleExplorer("summary")}>
            {summary ? <SummaryCard model={summary} dailySeries={dailySeries} onOpen={showDetail} includeFixed={includeFixed}
              onPreview={date => prepare(date ? { kind: "journal", date: parseLocalDate(date) } : undefined)} />
              : <DataStatus failed={state.summary.status === "error"} />}
          </BalanceRegion>
          <BalanceRegion kind="life" headingId={id + "-life-heading"} title="Moments du mois" icon="events"
            expanded={activeExplorer === "life"} onToggle={() => toggleExplorer("life")}>
            {life ? <LifeCard model={life} month={month} /> : <DataStatus failed={state.lifeMoney.status === "error"} />}
          </BalanceRegion>
          {forecastReview && <BalanceRegion kind="review" headingId={id + "-review-heading"} title="Prévu et réel" icon="overview"
            expanded={activeExplorer === "review"} onToggle={() => toggleExplorer("review")}>
            <BalanceAtom name="forecast-review" priority={100} minimum={1}>{forecastReview}</BalanceAtom>
          </BalanceRegion>}
        </div>
      </div>
    </div>
  </BalancePurchaseReturn.Provider></BalanceInteraction.Provider></BalanceLayout.Provider>;
}

function BalanceRegion({ kind, title, icon, headingId, expanded, onToggle, children }: {
  readonly kind: PanelKind;
  readonly title: string;
  readonly icon: ClayIconName;
  readonly headingId: string;
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly children: ReactNode;
}) {
  const { root } = useContext(BalanceInteraction);
  return <section className={styles.panel} data-panel={kind} data-adaptive-region
    data-adaptive-active={panelFor(root) === kind || expanded || undefined} aria-labelledby={headingId}>
    <div className={styles.panelBody} data-adaptive-flow>
      <BalanceAtom name="heading" priority={120} minimum={1}>
        <h2 id={headingId} className={styles.headingRow} tabIndex={-1}>
          {onToggle ? <button type="button" className={styles.explorerButton} aria-expanded={expanded} onClick={onToggle}>
            <ClayIcon name={icon} size={25} className={styles.clayHeading} /><span>{title}</span><ChevronDown size={14} aria-hidden />
          </button> : <><ClayIcon name={icon} size={34} className={styles.clayHeading} /><span>{title}</span></>}
        </h2>
      </BalanceAtom>
      {(!onToggle || expanded) && children}
    </div>
  </section>;
}

function DataStatus({ failed }: { readonly failed: boolean }) {
  return <BalanceAtom name="status" priority={98}>
    <p role="status" className={styles.note}>{failed ? "Données indisponibles pour ce mois." : "Chargement…"}</p>
  </BalanceAtom>;
}

function MonthResult({ month, reading, canReviewAccount }: {
  readonly month: YearMonth;
  readonly reading: RealizedBudgetReading;
  readonly canReviewAccount: boolean;
}) {
  const { isActive, onOpen } = useContext(BalanceInteraction);
  const { account } = reading;
  const last = addDays(parseLocalDate(addMonths(month, 1) + "-01"), -1);
  const total = reading.rows.find(row => row.key === "total")?.amount;
  const facts = <>
    <span className={styles.resultFigures}>
      <span className={styles.resultLabel}>{account?.source === "reconstructed" ? "Solde reconstitué" : "Solde du compte"} au {formatFrenchDate(last, false)}</span>
      <strong className={styles.resultAmount} data-negative={account ? Number(account.closing) < 0 || undefined : undefined}>
        {account ? formatMoney(account.closing) : "Solde indisponible"}
      </strong>
    </span>
    {account ? <span className={styles.resultContext}><span><strong>{formatDelta(account.variation)}</strong> sur le mois</span>
      <span>{formatMoney(account.opening)} au départ</span></span>
      : total && <span className={styles.resultContext}>Dépenses du budget <strong><MoneyMetric metric={total} /></strong></span>}
  </>;
  return <section className={styles.monthResult} aria-label="Résultat du mois">
    {account || canReviewAccount ? <button className={styles.resultContent} type="button"
      aria-expanded={isActive({ kind: "bridge" })} onClick={() => onOpen({ target: { kind: "bridge" }, label: "Passage du budget au compte" })}>
      {facts}
      <span className="sr-only">Voir le compte du mois</span>
      <ChevronDown size={14} aria-hidden />
    </button> : <div className={styles.resultContent}>{facts}</div>}
  </section>;
}

function MonthExplanation({ reading, canReviewAccount }: { readonly reading: RealizedBudgetReading; readonly canReviewAccount: boolean }) {
  const { isActive, onOpen, root } = useContext(BalanceInteraction);
  const { account, uncategorizedShare, rows } = reading;
  const total = rows.find(row => row.key === "total");
  const bridge = rows.find(row => row.key === "bridge");
  const uncategorized = rows.find(row => row.key === "uncategorized");
  const bankOpen = isActive({ kind: "bridge" });
  return <>
    {(account || canReviewAccount || bankOpen) && <BalanceAtom name="account-reconciliation" priority={115} minimum={1}>
      <div className={styles.explanationCard} data-open={bankOpen || undefined}>
        <button className={styles.explanationTrigger} type="button" aria-expanded={bankOpen}
          onClick={() => onOpen({ target: { kind: "bridge" }, label: "Passage du budget au compte" })}>
          <span>{bridge ? "Comment on arrive au solde" : "Mouvements du compte"}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
        {!bankOpen && account && <dl className={styles.explanationAmounts}>
          <div><dt>Débits du compte</dt><dd>{formatMoney(account.debits)}</dd></div>
          {total && <div><dt>Dépenses du budget</dt><dd><MoneyMetric metric={total.amount} /></dd></div>}
        </dl>}
        <DetailSlot kind="bridge" />
      </div>
    </BalanceAtom>}
    {uncategorized && <BalanceAtom name="uncategorized-note" priority={103} minimum={root ? 0 : 1}>
      <p className={styles.coverageNote}><strong><MoneyMetric metric={uncategorized.amount} /></strong> à catégoriser
        {uncategorizedShare !== undefined && <> · {uncategorizedShare} % des dépenses du budget</>}</p>
    </BalanceAtom>}
    {!account && !canReviewAccount && !uncategorized && <BalanceAtom name="account-unavailable" priority={100} minimum={1}>
      <p className={styles.note}>Le relevé du compte est indisponible pour ce mois.</p>
    </BalanceAtom>}
  </>;
}
const balanceBudgetLabels = {
  salary: { label: "Salaires reçus", icon: "expenses" },
  income: { label: "Autres revenus identifiés", icon: "expenses" },
  fixed: { label: "Charges fixes", icon: "housing" },
  savings: { label: "Épargne et cagnottes", icon: "savings" },
  groceries: { label: "Courses alimentaires", icon: "groceries" },
  "tobacco-vape": { label: "Tabac et vape", icon: "tobacco" },
  vehicle: { label: "Voiture", icon: "car" },
  transport: { label: "Train, transports et VTC", icon: "travel" },
  license: { label: "Permis de conduire", icon: "car" },
  taxes: { label: "Impôts", icon: "expenses" },
  contracts: { label: "Assurances et abonnements", icon: "housing" },
  health: { label: "Santé et pharmacie", icon: "health" },
  daily: { label: "Autre quotidien indispensable", icon: "housing" },
  "work-adrien": { label: "Dépenses de travail · Adrien", icon: "profiles" },
  "work-manon": { label: "Dépenses de travail · Manon", icon: "profiles" },
  "work-other": { label: "Autres dépenses de travail", icon: "profiles" },
  restaurants: { label: "Restaurants et livraisons", icon: "restaurant" },
  activities: { label: "Activités et sorties", icon: "activity" },
  travel: { label: "Voyages et hébergements", icon: "travel" },
  clothing: { label: "Vêtements et accessoires", icon: "clothing" },
  care: { label: "Soins personnels et animaux", icon: "health" },
  home: { label: "Maison et équipement", icon: "home" },
  digital: { label: "Achats et services numériques", icon: "purchase" },
  gifts: { label: "Cadeaux et dons", icon: "savings" },
  mixed: { label: "Achats multi-catégories", icon: "purchase" },
  constrained: { label: "Charges variables contraintes", icon: "car" },
  essential: { label: "Quotidien indispensable", icon: "groceries" },
  optional: { label: "Loisirs et achats facultatifs", icon: "activity" },
  other: { label: "Autres dépenses", icon: "categories" },
  uncategorized: { label: "Dépenses à catégoriser", icon: "categories" },
  total: { label: "Total dépensé", icon: "overview" },
  bridge: { label: "Écart entre dépenses et débits bancaires", icon: "categories" },
  closing: { label: "Solde bancaire en fin de mois", icon: "expenses" },
} satisfies Record<RealizedBudgetPart["key"], { label: string; icon: ClayIconName }>;

function RealizedBudgetRows({ reading: { basis, rows }, savings, livret, moments }: {
  readonly reading: RealizedBudgetReading;
  readonly savings: readonly SavedAllocation[];
  readonly livret?: LivretReading;
  readonly moments: readonly MomentLifeMoneySummary[];
}) {
  const [selected, setSelected] = useState<RealizedBudgetPart["key"]>();
  const { root, onOpen, onLayout, reset } = useContext(BalanceInteraction);
  const id = useId();
  const restLabel = basis === "income" ? "Reste disponible sur les revenus" : "Reste à ventiler";
  const groups = [
    { label: "Charges contraintes", keys: ["groceries", "tobacco-vape", "vehicle", "transport", "license", "taxes", "contracts", "health", "daily", "constrained", "essential"] },
    { label: "Dépenses liées au travail", keys: ["work-adrien", "work-manon", "work-other"] },
    { label: "Loisirs et achats", keys: ["restaurants", "activities", "travel", "clothing", "care", "home", "digital", "gifts", "mixed", "optional", "other"] },
  ];
  const budgetRows = rows.filter(row => row.key !== "bridge" && row.key !== "closing")
    .map(({ key, amount, rest, contributors, params, detail, noClassifiedExpense }) => {
      const { label, icon } = balanceBudgetLabels[key];
      const active = selected === key && root?.placement === "budget";
      const open = selected === key && (!root || active);
      const related = key === "activities" && !detail?.operations.length ? moments : undefined;
      const expandable = key === "savings" || !!params || !!contributors?.length || !!detail || !!related?.length;
      const heading = groups.find(group => group.keys.find(name => rows.some(row => row.key === name)) === key)?.label;
      const positiveMovement = key !== "total" && Number(metricValue(amount)) > 0;
      const shortfall = basis === "income" && Number(metricValue(rest)) < 0;
      const trigger = <>
        <span className={styles.budgetRealizedLabel}><ClayIcon name={icon} size={22} />
          <span title={label}>{label}</span>{expandable && <ChevronDown size={12} aria-hidden />}</span>
        <span className={styles.budgetRealizedMoney}>{noClassifiedExpense
          ? <small>{detail?.commute ? "Trajets estimés" : "Aucun montant classé"}</small>
          : <>{positiveMovement && "+"}<MoneyMetric metric={amount} partialDisplay="value-only" /></>}</span>
        <span className={styles.budgetRealizedRest} data-shortfall={shortfall || undefined}>
          {noClassifiedExpense ? "—" : rest && <>
            <span className="sr-only">{restLabel} </span><MoneyMetric metric={rest} partialDisplay="value-only" />
          </>}
        </span>
      </>;
      const panelId = id + "-" + key;
      return <BalanceAtom key={key} name={"realized-" + key} priority={key === "total" ? 114 : key === "savings" ? 99 : 98}
        pairable={!open && !heading && key !== "savings" && key !== "total"}
        minimum={key === "total" || active || !root || root.placement !== "budget" ? 1 : 0}>
        {heading && <h3 className={styles.budgetGroup}>{heading}</h3>}
        <div className={styles.budgetRealizedRow} data-realized-post={key} data-open={open || undefined}>
          {expandable ? <button className={styles.budgetRealizedLine} type="button" aria-expanded={open} aria-controls={open ? panelId : undefined}
            onClick={() => onLayout(() => {
              if (root) reset();
              setSelected(open ? undefined : key);
            })}>{trigger}</button> : <div className={styles.budgetRealizedLine}>{trigger}</div>}
          {open && <div className={styles.budgetRealizedDetail} id={panelId} data-budget-reveal>
            {key === "savings" && <SavingsDetails savings={savings} livret={livret} />}
            {!active && (detail || !!contributors?.length || !!related?.length) &&
              <RealizedPostCards label={label} icon={icon} detail={detail} contributors={contributors} moments={related} onLayout={onLayout} />}
            {!active && params && <button type="button" className={styles.textButton}
              onClick={() => onOpen({ target: { kind: "segment", params }, label, placement: "budget" })}>Voir le détail du poste <span aria-hidden>→</span></button>}
            {active && <DetailSlot kind="segment" placement="budget" />}
          </div>}
        </div>
      </BalanceAtom>;
    });
  return <>
    <BalanceAtom name="realized-columns" priority={100} minimum={root ? 0 : 1}>
      <div className={styles.budgetRealizedColumns}>
        <span>Poste</span><span>Montant</span>
        <span>{restLabel}</span>
      </div>
    </BalanceAtom>
    <div className={styles.budgetRowList} data-adaptive-row-list>{budgetRows.filter(row => row.key !== "total")}</div>
    {budgetRows.find(row => row.key === "total")}
  </>;
}
function SavingsDetails({ savings, livret }: { savings: readonly SavedAllocation[]; livret?: LivretReading }) {
  return <div className={styles.savedAllocations}>
    {livret && <ul aria-label="Mouvements des livrets importés">
      {livret.accounts.map(account => <li key={account.id}><strong>{account.label}</strong>
        <span>{savingsMoney(account.deposits)} versés · {savingsMoney(account.withdrawals)} retirés</span>
        <strong>{signedSavings(account.net)}</strong></li>)}
    </ul>}
    {!!savings.length && <PagedRows items={savings} size={3} label="Affectations aux cagnottes">{entries => <ul>
      {entries.map(entry => <li key={entry.id}><span>{entry.label}{entry.accounted && " · Déjà compté"}</span>
        <strong>{savingsMoney(entry.cents)}</strong></li>)}
    </ul>}</PagedRows>}
    <Link className={styles.textButton} href="/cagnottes">Voir les cagnottes <span aria-hidden>→</span></Link>
  </div>;
}

function signedSavings(cents: number) {
  return (cents > 0 ? "+" : cents < 0 ? "−" : "") + savingsMoney(Math.abs(cents));
}
function SummaryCard({ model, onOpen, dailySeries, onPreview, includeFixed }: {
  readonly model: MonthBalanceSummaryReadModel;
  readonly onOpen: OpenDetail;
  readonly dailySeries: Promise<BalanceDailySeries | null>;
  readonly includeFixed?: boolean;
  readonly onPreview: (date?: string) => void;
}) {
  const { root, isActive, linkedMoments } = useContext(BalanceInteraction);
  const actual = visibleValue(model.actualValue);
  const typical = visibleValue(model.typicalValue);
  const comparison = metricValue(visibleValue(model.actualVsTypical));
  const delta = comparison?.delta;
  const direction = delta === undefined ? undefined : Math.sign(Number(delta));
  const zone = metricValue(visibleValue(model.usualZone));
  const rank = metricValue(visibleValue(model.historicalRank));
  const minimum = metricValue(visibleValue(model.minimalValue));
  return <>
    {delta !== undefined && <BalanceAtom name="total" priority={70}>
      <div className={styles.spentHeader}>
        <span className={styles.delta} data-direction={direction}>
          {direction === -1 ? <ArrowDownRight size={15} aria-hidden /> : direction === 1 ? <ArrowUpRight size={15} aria-hidden /> : null}
          {direction === 0 ? "Au niveau habituel" : `${formatMoney((Number(delta) < 0 ? delta.slice(1) : delta) as typeof delta)} ${direction === -1 ? "sous" : "au-dessus de"} l’habitude`}
        </span>
        {rank?.presentation === "RANKED" && <span className={styles.zone}>{formatHistoricalRank(rank.rank, rank.universeCount)}</span>}
      </div>
    </BalanceAtom>}
    {(metricValue(actual) !== undefined || metricValue(typical) !== undefined) && <BalanceAtom name="habit" priority={81}>
      <SpendingComparison actual={metricValue(actual)} typical={metricValue(typical)} range={zone} />
    </BalanceAtom>}
    <BalanceAtom name="days" priority={89} minimum={1}>
      <Suspense fallback={<div className={styles.dailyPlaceholder} role="status">Chargement des dépenses par jour…</div>}>
        <DailySpendingTrend series={dailySeries} reference={model.publicationMeta} activeDate={root?.target.kind === "journal" ? root.target.date : undefined} linked={linkedMoments.size > 0} includeFixed={includeFixed} onPreview={onPreview} onInspect={(date, label) =>
          onOpen({ target: { kind: "journal", date }, label })} />
      </Suspense>
      <DetailSlot kind="journal" />
    </BalanceAtom>
    {minimum !== undefined && <BalanceAtom name="minimum" priority={44} minimum={root?.target.kind === "minimal" ? 1 : 0}>
      <button type="button" className={styles.textButton} aria-expanded={isActive({ kind: "minimal" })} onClick={() => onOpen({ target: { kind: "minimal" }, label: "Minimum estimé" })}>
        Minimum estimé <strong>{formatMoney(minimum)}</strong>
      </button>
      <DetailSlot kind="minimal" />
    </BalanceAtom>}
    {model.importedSummary.text && <BalanceAtom name="editorial" priority={27}>
      <p className={styles.longNote} title={model.importedSummary.text}>{model.importedSummary.text}</p>
    </BalanceAtom>}
  </>;
}


const distributionModes = {
  categories: "Catégories",
  behavior: "Fixes et variables",
  necessity: "Degré de nécessité",
  lifeScope: "Quotidien et hors quotidien",
} as const;
type DistributionMode = keyof typeof distributionModes;

function CategoryCard({ model, spending, failed, uncertain }: {
  readonly model?: MonthCategoriesReadModel;
  readonly spending?: MonthSpendingNatureReadModel;
  readonly failed: boolean;
  readonly uncertain: boolean;
}) {
  const { root, isActive, onOpen, onLayout, prepare, reset } = useContext(BalanceInteraction);
  const [mode, setMode] = useState<DistributionMode>("categories");
  const collection = visibleValue(model?.categories);
  const categories = collection?.status === "KNOWN" || collection?.status === "PARTIAL" ? collection.items : [];
  const axis = mode === "categories" ? undefined : visibleValue(spending?.[mode]);
  const rows = categories.map(item => ({
    id: item.categoryId, label: item.label, amount: item.actual, share: metricValue(item.shareOfActual),
    target: { kind: "category", categoryId: item.categoryId } as const,
  })).toSorted((a, b) => Number(metricValue(b.amount) ?? 0) - Number(metricValue(a.amount) ?? 0));
  const buckets = metricValue(axis?.result) ?? [];
  const segments = mode !== "categories" && spending && "segments" in spending ? visibleValue(spending.segments) : undefined;
  const segmentPreviews = segments?.status === "KNOWN" || segments?.status === "PARTIAL" ? segments.items.flatMap(item => {
    if (item.segment.axis !== mode || !item.segment.bucket) return [];
    const contributors = visibleValue(item.contributors);
    if (contributors?.status !== "KNOWN" && contributors?.status !== "PARTIAL") return [];
    return contributors.items.length ? [{
      key: item.segment.bucket,
      label: spendingPresentationLabel(item.segment.bucket),
      rows: contributors.items.slice(0, 3).map(row => ({
        id: row.contributorId, label: row.label, amount: moneyAmount(row.amount),
      })),
    }] : [];
  }) : [];
  const placement = mode === "categories" ? undefined : "distribution";
  const expanded = mode === "categories" ? rows.some(row => isActive(row.target))
    : buckets.some(bucket => isActive({ kind: "segment", params: { axis: mode, bucket: bucket.key } }, placement));
  const selectedIndex = mode === "categories" ? rows.findIndex(row => isActive(row.target)) : -1;
  const selected = selectedIndex === -1 ? undefined : rows[selectedIndex];
  const maximum = chartMaximum(rows);
  const previewMaximum = chartMaximum(segmentPreviews.flatMap(preview => preview.rows));
  const deviations = categories.flatMap(row => {
    const delta = metricValue(row.delta);
    return delta === undefined || Number(delta) === 0 ? [] : [{ id: row.categoryId, label: row.label, delta }];
  }).toSorted((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta))).slice(0, 3);
  const maximumDeviation = Math.max(1, ...deviations.map(row => Math.abs(Number(row.delta))));
  const other = mode === "categories" ? visibleValue(model?.otherAmount) : undefined;
  const unclassified = mode === "categories" ? visibleValue(model?.unclassifiedAmount)
    : axis ? moneyAmount(axis.unclassifiedAmount) : undefined;
  function categoryRow(row: (typeof rows)[number], index: number, active = false) {
    return <li key={row.id} data-expanded={active || undefined}
      style={{ "--category-color": categoryColors[index % categoryColors.length] } as CSSProperties}>
      <button type="button" data-category-trigger={row.id}
        onFocus={() => prepare(row.target)} onBlur={() => prepare()}
        onPointerEnter={event => { if (event.pointerType === "mouse") prepare(row.target); }} onPointerLeave={() => prepare()}
        onClick={() => onOpen({ target: row.target, label: row.label, placement })} aria-expanded={active}>
        <i aria-hidden /><AmountBar row={row} maximum={maximum} /><ChevronDown size={14} aria-hidden />
      </button>
      {active && <DetailSlot target={row.target} placement={placement} />}
    </li>;
  }

  return <>
    <BalanceAtom name="distributionModes" priority={105} minimum={1}>
      <div className={styles.distributionModes} role="group" aria-label="Mode de répartition"
        data-distribution-mode={mode} data-has-previews={segmentPreviews.length > 0}>
        {(Object.keys(distributionModes) as DistributionMode[]).map(value => <button key={value} type="button"
          aria-pressed={value === mode} onClick={() => {
            if (value === mode) return;
            onLayout(() => {
              if (root?.target.kind === "category" || root?.placement === "distribution") reset();
              setMode(value);
            });
          }}>{distributionModes[value]}</button>)}
      </div>
    </BalanceAtom>
    {(mode === "categories" ? rows.length : buckets.length) === 0 ? (mode === "categories" && !model ? <DataStatus failed={failed} />
      : <BalanceAtom name="status" priority={95}><p className={styles.note}>Aucun montant détaillé pour cette répartition.</p></BalanceAtom>) :
      mode === "categories" ? <>
        {selected && <BalanceAtom name="selectedCategory" priority={115} minimum={1}>
          <ul className={`${styles.categoryPlot} ${styles.categoryPinned}`} data-open-category aria-label="Catégorie ouverte">
            {categoryRow(selected, selectedIndex, true)}
          </ul>
        </BalanceAtom>}
        <BalanceAtom name="categories" priority={100} minimum={selected ? 0 : 1}>
          <div hidden={!!selected}>
            <PagedRows items={rows} size={4} label="Pages de catégories">{page =>
              <ul className={styles.categoryPlot} aria-label="Catégories · parts des dépenses du mois">
                {page.map(row => categoryRow(row, rows.indexOf(row)))}
              </ul>}
            </PagedRows>
          </div>
        </BalanceAtom>
      </> : <BalanceAtom name="distribution" priority={100} minimum={1}>
        <CompositionSegments key={mode} axis={mode} label={distributionModes[mode]} buckets={buckets} coverage={axis?.coverageRatio} unclassified={axis?.unclassifiedAmount} placement="distribution" />
        {expanded && <DetailSlot kind="segment" placement="distribution" />}
      </BalanceAtom>}
    {mode === "categories" && [other, unclassified].some(value => Number(metricValue(value) ?? 0) !== 0) && <BalanceAtom name="coverage" priority={97} minimum={1}>
      <div className={styles.panelFoot}>
        {other && Number(metricValue(other) ?? 0) !== 0 && <span className={styles.zone}>Autres catégories <strong><MoneyMetric metric={other} /></strong></span>}
        {unclassified && Number(metricValue(unclassified) ?? 0) !== 0 && <span className={styles.zone}>Non classé <strong><MoneyMetric metric={unclassified} /></strong></span>}
      </div>
    </BalanceAtom>}
    {mode !== "categories" && !expanded && segmentPreviews.length > 0 && <BalanceAtom name="contributors" priority={75}>
      <section className={styles.distributionPreview}>
        <h3>Principaux postes</h3>
        <div>{segmentPreviews.map(group => <section key={group.key}>
          <h4>{group.label}</h4>
          <AmountBars rows={group.rows} maximum={previewMaximum} />
        </section>)}</div>
      </section>
    </BalanceAtom>}
    {mode === "categories" && !expanded && deviations.length > 0 && <BalanceAtom name="deviations" priority={36}>
      <div className={styles.deviationPreview}>
        <h3>Plus grands écarts à l’habitude</h3>
        {uncertain && <p className={styles.note}>Le classement incomplet peut fausser ces écarts.</p>}
        <ul className={styles.adjustments}>
          {deviations.map(row => <li key={row.id}>
            <button type="button" className={styles.deviationButton}
              onClick={() => onOpen({ target: { kind: "category", categoryId: row.id }, label: row.label })}>
              <span>{row.label}</span><strong>{formatDelta(row.delta)}</strong>
              <span className={styles.adjustmentTrack} aria-hidden><i data-negative={Number(row.delta) < 0}
                style={{ width: String(Math.abs(Number(row.delta)) / maximumDeviation * 50) + "%" }} /></span>
            </button>
          </li>)}
        </ul>
      </div>
    </BalanceAtom>}
  </>;
}

const necessityColors: Record<string, string> = { CONSTRAINED: "#7650b5", INDISPENSABLE: "#798cc1", OPTIONAL: "#be73a1" };

function CompositionSegments({ axis, label, buckets, coverage, unclassified, placement }: {
  readonly axis: "behavior" | "necessity" | "lifeScope";
  readonly label: string;
  readonly buckets: readonly { readonly key: string; readonly amount: Money; readonly shareOfActual?: number }[];
  readonly coverage?: number;
  readonly unclassified?: Money;
  readonly placement?: Placement;
}) {
  const { isActive, onOpen } = useContext(BalanceInteraction);
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const entries = buckets.map((bucket, index) => {
    const target = { kind: "segment", params: { axis, bucket: bucket.key } } as const;
    return { ...bucket, target, label: spendingPresentationLabel(bucket.key), color: necessityColors[bucket.key] ?? categoryColors[index % categoryColors.length], active: isActive(target, placement) };
  });
  const highlight = hovered ?? focused;
  const hasUnclassified = unclassified !== undefined && Number(unclassified) !== 0;
  const shareOfUnclassified = coverage !== undefined && hasUnclassified ? Math.max(0, 1 - coverage) : 0;

  return <div className={styles.composition} data-composition={axis} data-distribution={placement || undefined} data-budget-reveal={placement || undefined}
    onPointerLeave={() => setHovered(undefined)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined); }}>
    <div className={styles.stack} role="group" aria-label={label}>
      {entries.map(entry => entry.shareOfActual === undefined || entry.shareOfActual <= 0 ? null : <button key={entry.key}
        type="button" tabIndex={-1} aria-label={entry.label} aria-expanded={entry.active} data-highlight={highlight === entry.key}
        style={{ width: `${Math.min(1, entry.shareOfActual) * 100}%`, background: entry.color }}
        onPointerEnter={() => setHovered(entry.key)} onFocus={() => setFocused(entry.key)}
        onClick={() => onOpen({ target: entry.target, label: entry.label, placement })} />)}
      {shareOfUnclassified > 0 && <span className={styles.unclassified} style={{ width: `${shareOfUnclassified * 100}%` }} aria-hidden />}
    </div>
    <div className={styles.legend}>
      {entries.map(entry => <button key={entry.key} type="button" aria-expanded={entry.active} data-highlight={highlight === entry.key}
        onPointerEnter={() => setHovered(entry.key)} onFocus={() => setFocused(entry.key)}
        onClick={() => onOpen({ target: entry.target, label: entry.label, placement })}>
        <i style={{ background: entry.color }} aria-hidden />{entry.label} <strong>{formatMoney(entry.amount)}</strong>
        {entry.shareOfActual !== undefined && <small>{Math.round(entry.shareOfActual * 100)} %</small>}
      </button>)}
      {hasUnclassified && <span className={styles.unclassifiedLabel}><i className={styles.unclassified} aria-hidden />Non classé <strong>{formatMoney(unclassified)}</strong></span>}
    </div>
  </div>;
}

function LifeCard({ model, month }: { readonly model: MonthLifeMoneyReadModel; readonly month: YearMonth }) {
  const { onOpen, isActive, root, linkedMoments } = useContext(BalanceInteraction);
  const [open, setOpen] = useState<string>();
  const [previewMoment, setPreviewMoment] = useState<string>();
  const activities = visibleValue(model.activities);
  const moments = visibleValue(model.moments);
  const places = visibleValue(model.places);
  const activityList = activities?.status === "KNOWN" || activities?.status === "PARTIAL" ? activities.items : [];
  const momentList = moments?.status === "KNOWN" || moments?.status === "PARTIAL" ? moments.items.toSorted((a, b) => a.startDate.localeCompare(b.startDate)) : [];
  const placeList = places?.status === "KNOWN" || places?.status === "PARTIAL" ? places.items : [];
  const activeMoment = root?.target.kind === "moment" ? root.target.momentId : undefined;

  return <BalanceCollections.Provider value={{ open, setOpen }}>
    {momentList.length > 0 && <BalanceAtom name="moments" priority={100} minimum={1}>
      <MonthTimeline month={month} moments={momentList} activeId={activeMoment} previewId={previewMoment} linkedIds={linkedMoments} onPreview={setPreviewMoment}
        onOpen={moment => onOpen({ target: { kind: "moment", momentId: moment.momentId }, label: moment.title, anchor: "timeline" })} />
      {root?.anchor === "timeline" && <DetailSlot kind="moment" />}
      <DetailRows items={momentList} label="Moments marquants" listKey="moments" cards>{items =>
      <ul className={styles.lifeCards} aria-label="Moments marquants">
        {items.map(moment => {
          const target = { kind: "moment", momentId: moment.momentId } as const;
          return <li key={moment.momentId}><button type="button" aria-expanded={isActive(target)}
            data-previewed={previewMoment === moment.momentId || undefined} data-linked={linkedMoments.has(moment.momentId) || undefined}
            onPointerEnter={() => setPreviewMoment(moment.momentId)} onPointerLeave={() => setPreviewMoment(undefined)}
            onFocus={() => setPreviewMoment(moment.momentId)} onBlur={() => setPreviewMoment(undefined)} onClick={() => onOpen({ target, label: moment.title })}>
            <span><ClayIcon name="events" size={22} />{formatFrenchDateRange(moment.startDate, moment.endDate, false)}</span>
            <strong title={moment.title}>{moment.title}</strong>
            {metricValue(moment.causalCost) === undefined ? <small>Coût non établi</small> : <MoneyMetric metric={moment.causalCost} />}
          </button></li>;
        })}
      </ul>}</DetailRows>
      {root?.anchor !== "timeline" && <DetailSlot kind="moment" />}
    </BalanceAtom>}
    {activityList.length > 0 && <BalanceAtom name="activities" priority={82} minimum={root?.target.kind === "activity" || open === "activities" ? 1 : 0}>
      <h3 className={styles.railTitle}>Activités du mois</h3>
      <DetailRows items={activityList} label="Activités du mois" listKey="activities" cards>{items =>
      <ul className={styles.lifeCards} aria-label="Activités du mois">
        {items.map(activity => {
          const target = { kind: "activity", activityTypeKey: activity.activityTypeKey } as const;
          return <li key={activity.activityTypeKey}><button type="button" aria-expanded={isActive(target)} onClick={() => onOpen({ target, label: activity.label })}>
            <span><ClayIcon name="activity" size={22} />{formatCount(activity.occurrences, "fois", "fois")}</span>
            <strong title={activity.label}>{activity.label}</strong>
            {metricValue(activity.cost) !== undefined && <small>{activity.costKind === "CAUSAL" ? "Lié" : "Associé"} · <MoneyMetric metric={activity.cost} /></small>}
          </button></li>;
        })}
      </ul>}</DetailRows>
      <DetailSlot kind="activity" />
    </BalanceAtom>}
    {placeList.length > 0 && <BalanceAtom name="places" priority={76} minimum={root?.target.kind === "place" || open === "places" ? 1 : 0}>
      <h3 className={styles.railTitle}>Lieux fréquentés</h3>
      <DetailRows items={placeList} label="Lieux fréquentés" listKey="places" cards>{items =>
      <ul className={styles.lifeCards} aria-label="Lieux fréquentés">
        {items.map(place => {
          const target = { kind: "place", placeId: place.placeId } as const;
          return <li key={place.placeId}><button type="button" aria-expanded={isActive(target)} onClick={() => onOpen({ target, label: place.label })}>
            <span><ClayIcon name="travel" size={22} />{formatCount(place.presenceDays, "jour")}</span>
            <strong title={place.label}>{place.label}</strong>
          </button></li>;
        })}
      </ul>}</DetailRows>
      <DetailSlot kind="place" />
    </BalanceAtom>}
    {!momentList.length && !activityList.length && !placeList.length && <BalanceAtom name="status" priority={80}>
      <p className={styles.note}>Aucune activité, aucun moment ni lieu renseigné.</p>
    </BalanceAtom>}
  </BalanceCollections.Provider>;
}
