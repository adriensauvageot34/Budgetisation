"use client";
import type {BarTarget} from "./bar-living-operations";
import {createPortal} from "react-dom";
import {BarLivingMount,useBarLivingHost} from "./bar-living-mount";
import {rememberBarView,type BarViewMemory} from "./bar-view-memory";
import {startBarReceptionProbe} from "./bar-reception-probe";
import { useContext, useState, useRef, useEffect, useLayoutEffect, useMemo, type DragEvent } from "react";
import { ArrowLeft, ArrowLeftRight, Undo2, Redo2, X, Sparkles, MoreHorizontal, LockKeyhole } from "lucide-react";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import type { ComposerUiModel, ComposerTransport, ComposerRequest, ComposerOperation, ComposerField } from "@/domain/phase2/planner/composer-ui-contract";
import type { ComposerAssetView, ComposerCardView, ComposerContextCardView, DropTarget } from "@/domain/phase2/planner/composer-contract";
import type { ComponentSelectionV1 } from "@/domain/phase2/planner/component-contract";
import { savedCardGooglePlaces } from "@/domain/phase2/planner/card-google-places";
import { SavedRoutePlaceSelect } from "./mobility-fields";
import { semanticStateDigest, type PlanSemanticStateV1 } from "@/domain/phase2/planner/semantic-state";
import { canonicalPlannerJson, plannerDigest } from "@/domain/phase2/planner/json";
import type { SemanticMutation, PlanBalanceSuggestions } from "@/domain/phase2/planner/adjustment-contract";
import { composerPreset, presetForContext, type ComposerPresetKey } from "@/domain/phase2/planner/composer-presets";
import { isClothingPurchase, isComposerProject, libraryOccurrences } from "@/domain/phase2/planner/composer-library-index";
import { PresetIllustration } from "./preset-illustration";
import { MonthReuse } from "./month-reuse";
import { ComposerLibrary } from "./composer-library";
import { CatalogDiscoveryProvider } from "./catalog-discovery-provider";
import { catalogBasketArticleTarget, type GuidedCatalogChoice } from "./catalog-discovery";
import { isPurchaseBasket, type BasketConcept } from "@/domain/phase2/planner/purchase-basket";
import { assetEditorTarget, editorOccurrenceId, admittedProjectMove } from "./asset-editor-routing";
import { ComposerSaveStatus } from "./composer-save-status";
import { reconstructedId } from "@/domain/phase2/planner/realized-month-entry";
import { composerCalendarHref, forecastWindowMonths } from "../month-entry";
import type { JulyPilotStatus } from "@/domain/phase2/planner/july-pilot";
import type { RealizedBoard } from "@/server/phase2/planner/realized-month";
import { RealizedFinancialTotals } from "./realized-financial-totals";
import { JulyEditorNavigation } from "./july-editor-navigation";
import { JulyPilotCardStatuses, ReconstructedCards } from "./reconstructed-cards";
import { proposeJulyCarTrips } from "./actions";
import { composerContextProgress, ContextProgress } from "./context-progress";
import { CommerceLibraryProvider } from "./commerce-library";
import { PersonalizationProvider } from "./personalization";
import { readDraftNavigation, rememberDraftNavigation } from "./draft-navigation-memory";
import { availableProjectStarters, evaluateProjectStarter, type ProjectStarter, type ProjectStarterChoices } from "./project-starters";
import { ProjectStarterPreview } from "./project-starter-preview";
import { ProjectCompletionPreference, type ProjectCompletionPriority } from "./project-completion";
import { WorkshopNavigationContext, intentionNavigationEntries } from "./workshop-navigation";
import { ComposerBoard } from "./composer-board";
import { ContextPalette } from "./context-palette";
import { ComposerCockpit } from "./composer-cockpit";
import { BudgetPreviewStatus, OpenMonthlyFinances } from "./intent-budget-impact";
import { ComposerFinancialInspector } from "./composer-financial-inspector";
import { BalanceLayer } from "./balance-layer";
import { ComposerResponseGate } from "./draft-controller";
import { monthLabel, plannedDayLabel } from "./display";
import styles from "./composer.module.css";
import { ComposerInteractionContext, preparedDrop, publishedDrop, presetDragSource, sameTarget,type ComposerDragSession } from "./interactions";
import { PlannerIcon } from "./planner-icons/planner-icon";
import { money } from "./display";
import { finishComparison, type ComparisonSnapshot } from "./comparison";
import { AtomicPopover } from "./atomic-popover";
import { forecastExtraLabels, type ForecastExtra } from "@/domain/phase2/forecast-extra";
import { monthGoalPosts } from "@/domain/phase2/month-goal-tracking";
import { MonthGoalBadge } from "../month-goal-display";
import { forecastFocusHref } from "../forecast-links";
import { stageForecastPurchase, stageLocalDecision, visualDraftModel, restaurantLocalRefusalMessage } from "./local-draft";
import { ComposerPreviewScheduler, composerInteractionReuseEnabled, type PreviewStatus } from "./preview-scheduler";
import { composerPreviewHttp } from "./preview-http";
import { editorChunks, type EditorChunkKind, type LoadedEditorChunks } from "./editor-chunks";
import { CardKnowledgePanel } from "./card-knowledge-panel";
import { useDurableDraft, type DraftTransport } from "./durable-draft";
import { composerDraftHttpTransport } from "./draft-http-transport";
import type { ComposerDraftSnapshot, StoredComposerDraft } from "@/domain/phase2/planner/composer-draft-contract";
import type { PlannerApplyCommand } from "@/domain/phase2/planner/compiler-contract";
import type { ComposerApplyReceipt } from "@/domain/phase2/planner/composer-ui-contract";
import { useCommittedEvent } from "./use-committed-event";
import { ComposerMonthNavigationContext } from "./month-navigation-guard";
import { EquipmentComponentEditor } from "./equipment-component-editor";
import { isBeautyProductContext, beautyProductEquipment } from "./beauty-product-edit";
import { WorkshopChoicesProvider } from "./workshop-choices";
import { WorkshopConfirmationProvider } from "./workshop-confirmation";
import { InlineEditContext, useOwnedInlineEdits } from "./inline-edit-registry";
import { assertRootRelationDraftAuthority, composerLocalFrameDigest, guardRootMemberTransition, parseComposerLocalFrame, type ComposerLocalFrame } from "@/domain/phase2/planner/root-relation-local";
import type { RootContextRelationV1, RootRelationCapabilities, RootRelationMutation } from "@/domain/phase2/planner/root-relation-contract";
import type { RootRelationAccess, RootRelationBinding, RootRelationTransport, RootRelationRequest } from "@/domain/phase2/planner/root-relation-ui-contract";
import { rootRelationHttp, rootRelationMessage } from "./root-relation-http";
import { RootRelationCommands, ROOT_COMMAND_BUFFER } from "./root-relation-commands";
import { readRootWorkspace, rememberRootWorkspace, discardRootWorkspace } from "./root-relation-workspace";
import relationStyles from "./root-relation-commands.module.css";

type Editor = { title: string; compact?: boolean; side?: boolean; fields: readonly ComposerField[]; values: Record<string, string>;
  equipment?: { asset: ComposerAssetView; target: DropTarget; repeating: boolean; selection?: ComponentSelectionV1; beautyProduct?: boolean }; page?: number; saved?: boolean; raw?: boolean;
  restaurantContextId?: string; restaurantCreating?: boolean; guidedCatalogChoice?: GuidedCatalogChoice; basketConcept?: BasketConcept;
  giftContextId?: string; nightContextId?: string; nightCreating?: boolean; nightAdmission?: number; familyContextId?: string; stayContextId?: string; catalogContextId?: string; catalogSelectionId?: string; familyMode?: string;
  barTarget?:BarTarget; barTargetRequest?:number; cardKey?: string;
  operation: (values: Record<string, string>) => ComposerOperation };
type DraftConfirmation = { kind: "ABANDON" | "RESTART" | "RESTORE" | "LOAD_SERVER"; draftId?: string; version?: number };
type PendingApply = { draft: PlanSemanticStateV1; command: PlannerApplyCommand; checkedAbsent?: boolean };
export function ComposerShell({ initialModel, transport: suppliedTransport, initialDrafts = null, draftTransport: suppliedDraftTransport = null, durableDraftHttp = false, snapshotMetrics = false, previewHttp = false, rootRelationAccess = null, rootRelationTransport = rootRelationHttp, reconstruction, julyPilot, initialEditCard, forecastExtra, forecastReport, returnHref }: {
  initialModel: ComposerUiModel; transport: ComposerTransport;
  initialDrafts?: ComposerDraftSnapshot | null; draftTransport?: DraftTransport | null; durableDraftHttp?: boolean;
  snapshotMetrics?: boolean; previewHttp?: boolean;
  rootRelationAccess?: RootRelationAccess | null; rootRelationTransport?: RootRelationTransport;
  reconstruction?: RealizedBoard;
  julyPilot?: RealizedBoard;
  initialEditCard?: string;
  returnHref?: string;
  forecastExtra?: ForecastExtra;
  forecastReport?: { id: string; label: string; date: string; externalId: string | null };
}) {
  const displayedReconstruction = julyPilot ?? reconstruction;
  const julyStatuses = useMemo(() => {
    if (!julyPilot) return undefined;
    const byId = new Map<string, JulyPilotStatus[]>();
    for (const card of julyPilot.cards) {
      if (!card.pilotSourceId || !card.pilotStatus) continue;
      const key = reconstructedId(julyPilot.month, card.pilotSourceId);
      byId.set(key, [...(byId.get(key) ?? []), card.pilotStatus]);
    }
    return byId;
  }, [julyPilot]);
  const reconstructedCards = useMemo(() => reconstruction && new Map(reconstruction.cards
    .map(card => [reconstructedId(reconstruction.month, card.id), card])), [reconstruction]);
  const [recovered] = useState(() => rootRelationAccess ? readRootWorkspace(rootRelationAccess.scopeKey) : undefined);
  const recoveredSession = !!recovered && recovered.relationSession !== false;
  const [relationSession, setRelationSession] = useState(recoveredSession), relationSessionRef = useRef(recoveredSession);
  const [rootWorkspacePending, setRootWorkspacePending] = useState(!!recovered);
  const [relationRevoked, setRelationRevoked] = useState(false);
  const rootRelationsAvailable = rootRelationAccess?.enabled === true && !relationRevoked;
  const [relations, setRelations] = useState<readonly RootContextRelationV1[]>(recovered?.frame.relations ?? []);
  const relationRef = useRef(relations), relationBinding = useRef<RootRelationBinding | null>(recovered?.binding ?? null);
  const [relationOpen, setRelationOpen] = useState(false), [relationCaps, setRelationCaps] = useState<RootRelationCapabilities | null>(null);
  const relationToken = useRef(""), relationSequence = useRef(0);
  const inlineEdits = useOwnedInlineEdits();
  const confirmationRequest = useRef<Parameters<typeof WorkshopConfirmationProvider>[0]["requestRef"]["current"]>(() => {});
  useEffect(() => { inlineEdits.registry.requestConfirmation = (message, accept, save) => confirmationRequest.current({ message, accept, save, acceptLabel: "Abandonner cette saisie" }); }, [inlineEdits.registry]);
  const draftTransport = durableDraftHttp ? composerDraftHttpTransport : suppliedDraftTransport;
  const transport: ComposerTransport = useCommittedEvent(async (request: ComposerRequest) => {
    const started = performance.now();
    const response = await (previewHttp && (request.kind === "READ" || request.kind === "SUGGESTIONS") ? composerPreviewHttp(request) : suppliedTransport(request));
    if (snapshotMetrics) {
      const settled = performance.now();
      // All stamps use the browser's monotonic clock. A resource is attributable
      // only when exactly one matching fetch occurred inside this action window.
      const requestPath = previewHttp && (request.kind === "READ" || request.kind === "SUGGESTIONS") ? "/api/composer/preview" : window.location.pathname;
      const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter(entry => entry.initiatorType === "fetch" && entry.startTime >= started && entry.responseEnd <= settled
          && new URL(entry.name).origin === window.location.origin
          && new URL(entry.name).pathname === requestPath)
        .slice(-8).map(entry => ({ startMs: entry.startTime, requestStartMs: entry.requestStart,
          responseStartMs: entry.responseStart, responseEndMs: entry.responseEnd,
          durationMs: entry.duration, decodedBytes: entry.decodedBodySize, transferBytes: entry.transferSize }));
      const metrics = (response as typeof response & { snapMetrics?: unknown }).snapMetrics;
      document.querySelector("[data-composer]")?.setAttribute("data-snap-action", JSON.stringify({
        kind: request.kind, sequence: request.sequence, startedMs: started, settledMs: settled, responseMs: settled - started,
        resources, afterResponseMs: resources.length === 1 ? settled - resources[0].responseEndMs : null,
        attribution: resources.length === 1 ? "SINGLE_MATCHING_FETCH" : "UNATTRIBUTED", ok: response.ok, metrics,
      }));
    }
    return response;
  });
  const [model, setModel] = useState(recovered?.model ?? initialModel), current = useRef(model);
  const [draftState, setDraftState] = useState(recovered?.frame.draft ?? initialModel.semanticState), localDraft = useRef(draftState);
  const [importingTrips, setImportingTrips] = useState(false);
  const [tripStatus, setTripStatus] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>(recovered ? "STALE" : initialModel.board.cockpit.applyReadiness === "BLOCKED" ? "BLOCKED" : "FRESH");
  const snapshotIntent = useRef<number | null>(null);
  const snapshotCommit = useRef<{ initialMs: number; statusMs: number } | null>(null);
  useLayoutEffect(() => {
    if (snapshotMetrics) { const now = performance.now();
      snapshotCommit.current = { initialMs: snapshotCommit.current?.initialMs ?? now, statusMs: now }; }
  }, [snapshotMetrics, previewStatus]);
  useEffect(() => {
    if (!snapshotMetrics) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      const navigation=performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (!performance.getEntriesByName("snap-board-usable").length) performance.mark("snap-board-usable");
      if (previewStatus === "FRESH" && !performance.getEntriesByName("snap-preview-fresh").length) performance.mark("snap-preview-fresh");
      const fresh = performance.getEntriesByName("snap-preview-fresh")[0];
      document.querySelector("[data-composer]")?.setAttribute("data-snap-browser", JSON.stringify({
        boardMs:performance.getEntriesByName("snap-board-usable")[0]?.startTime,
        freshMs:performance.getEntriesByName("snap-preview-fresh")[0]?.startTime,previewStatus,
        initialCommitMs:snapshotCommit.current?.initialMs,statusCommitMs:snapshotCommit.current?.statusMs,
        responseEndToFreshMs:fresh && navigation ? fresh.startTime-navigation.responseEnd : null,
        navigation:navigation?{type:navigation.type,ttfbMs:navigation.responseStart-navigation.requestStart,
          requestStartMs:navigation.requestStart,responseStartMs:navigation.responseStart,responseEndMs:navigation.responseEnd,
          responseMs:navigation.responseEnd-navigation.requestStart,transferBytes:navigation.transferSize,
          decodedBytes:navigation.decodedBodySize}:null}));
      if (previewStatus === "FRESH" && snapshotIntent.current !== null) {
        document.querySelector("[data-composer]")?.setAttribute("data-snap-intent", JSON.stringify({
          intentMs:snapshotIntent.current,commitMs:snapshotCommit.current?.statusMs,paintObservedMs:performance.now(),
          visualFreshMs:performance.now()-snapshotIntent.current}));
        snapshotIntent.current=null;
      }
    }); });
    return () => cancelAnimationFrame(frame);
  }, [snapshotMetrics, previewStatus]);
  const scheduler = useRef(new ComposerPreviewScheduler());
  const [busy, setBusy] = useState(false), busyRef = useRef(false);
  const [removingBarId,setRemovingBarId]=useState<string|undefined>();
  useEffect(()=>{
    if(typeof window==='undefined'||new URLSearchParams(window.location?.search??'').get('barProbe')!=='1')return;
    const root=document.querySelector<HTMLElement>('[data-composer]');if(root)return startBarReceptionProbe(root);
  },[]);
  const barViews=useRef(new Map<string,BarViewMemory>());
  const rememberCurrentBarView=useCommittedEvent((view:BarViewMemory)=>{
    if(livingBarId)rememberBarView(barViews.current,`${draftState.targetMonth}:${livingBarId}`,view);
  });
  const [selected, setSelected] = useState<string | null>(null), [message, setMessage] = useState("");
  const [focusedContext, setFocusedContext] = useState<string | null>(null);
  const [projectStarter, setProjectStarter] = useState<ProjectStarter | null>(null);
  const [dismissedExtra, setDismissedExtra] = useState<ForecastExtra>();
  const [extraError, setExtraError] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [past, setPast] = useState<ComposerLocalFrame[]>(recovered?.past ?? []), [future, setFuture] = useState<ComposerLocalFrame[]>(recovered?.future ?? []);
  const [editor, setEditor] = useState<Editor | null>(null), [balanceOpen, setBalanceOpen] = useState(false), [suggestions, setSuggestions] = useState<PlanBalanceSuggestions | null>(null);
  const [placeDeclines, setPlaceDeclines] = useState<readonly string[]>([]);
  const declinePlace = (key: string) => setPlaceDeclines(current => current.includes(key) ? current : [...current, key]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Record<string, readonly string[]>>({});
  const [projectSuggestionsEnabled, setProjectSuggestionsEnabled] = useState(true);
  const [projectSuggestionPriority, setProjectSuggestionPriority] = useState<ProjectCompletionPriority>("BALANCED");
  const [dismissedProjectSuggestions, setDismissedProjectSuggestions] = useState<Record<string, readonly string[]>>({});
  const projectSuggestionPreference = useMemo(() => ({ enabled: projectSuggestionsEnabled,
    priority: projectSuggestionPriority, prioritize: setProjectSuggestionPriority,
    toggle: () => setProjectSuggestionsEnabled(enabled => !enabled), dismissed: dismissedProjectSuggestions,
    dismiss: (id: string, key: string | null) => setDismissedProjectSuggestions(previous => ({
      ...previous, [id]: key === null ? [] : [...new Set([...(previous[id] ?? []), key])],
    })) }), [projectSuggestionsEnabled, projectSuggestionPriority, dismissedProjectSuggestions]);
  const updateSuggestionDismissal = (occurrenceId: string, key: string | null) => setDismissedSuggestions(current => ({
    ...current, [occurrenceId]: key === null ? [] : [...new Set([...(current[occurrenceId] ?? []), key])],
  }));
  const [nightDockHost,setNightDockHost] = useState<HTMLDivElement | null>(null);
  const [loadedEditors, setLoadedEditors] = useState<LoadedEditorChunks>({});
  const [editorLoadError, setEditorLoadError] = useState<EditorChunkKind | null>(null);
  const [editorLoadRetry, setEditorLoadRetry] = useState(0);
  const livingBarContext = editor?.nightContextId ? draftState.contexts.find(c=>c.contextOccurrenceId===editor.nightContextId) : undefined;
  const livingBarId = livingBarContext && presetForContext(livingBarContext)?.presetKey === "bar-apero" ? livingBarContext.contextOccurrenceId : undefined;
  const barHost=useBarLivingHost(livingBarId);
  const editorKind: EditorChunkKind | null = editor?.restaurantContextId ? "restaurant" : editor?.stayContextId ? "stay" : editor?.familyContextId ? "family"
    : editor?.giftContextId ? "gift" : livingBarId ? "bar" : editor?.nightContextId ? "night" : editor?.catalogContextId ? "catalog" : null;
  useEffect(() => {
    if (!editorKind || loadedEditors[editorKind]) return;
    let current = true;
    setEditorLoadError(null);
    void editorChunks[editorKind]().then(component => {
      if (current) setLoadedEditors(previous => ({ ...previous, [editorKind]: component }) as LoadedEditorChunks);
    }).catch(() => { if (current) setEditorLoadError(editorKind); });
    return () => { current = false; };
  }, [editorKind, editorLoadRetry, loadedEditors]);
  const FamilyVisitEditor = loadedEditors.family;
  const RestaurantEditor = loadedEditors.restaurant;
  const currentEditorId = editorOccurrenceId(editor);
  useEffect(() => { if (currentEditorId && !draftState.contexts.some(c => c.contextOccurrenceId === currentEditorId)) setEditor(null); }, [draftState.contexts, currentEditorId]);
  const ShortStayEditor = loadedEditors.stay, GiftEditor = loadedEditors.gift, CatalogContextEditor = loadedEditors.catalog;
  const NightOutEditor = loadedEditors.night, BarLivingEditor = loadedEditors.bar;
  const [projectionOpen, setProjectionOpen] = useState(false);
  const [financeReturnId, setFinanceReturnId] = useState<string | null>(null);
  const [unresolvedOpen, setUnresolvedOpen] = useState(false);
  const [reveal, setReveal] = useState<{ targetRef: string; sequence: number } | null>(null);
  const [hoverModel, setHoverModel] = useState<ComposerUiModel | null>(null), gate = useRef(new ComposerResponseGate()), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHover = useRef<{ key: string; draftDigest: string; worldVersion: string; sequence: number } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), invoker = useRef<HTMLElement | null>(null);
  const applyAttempt = useRef<{ key: string; applyRequestId: string } | null>(null);
  const [pendingApply, setPendingApply] = useState<PendingApply | null>(null);
  const [applyReceipt, setApplyReceipt] = useState<ComposerApplyReceipt | null>(null);
  const [comparison, setComparison] = useState<ComparisonSnapshot | null>(null);
  const durable = useDurableDraft(draftTransport, recovered?.drafts ?? initialDrafts, initialModel.semanticState.targetMonth, draftState, !!comparison || relationSession);
  const financialExitReady = useCommittedEvent(() => durable.status === "SAVED" && !durable.unsaved
    && durable.snapshot?.active?.digest === semanticStateDigest(localDraft.current));
  useLayoutEffect(() => {
    if (rootWorkspacePending && rootRelationAccess && relationBinding.current) rememberRootWorkspace(rootRelationAccess.scopeKey,
      { frame: { draft: draftState, relations }, model, past, future, binding: relationBinding.current, drafts: durable.snapshot, relationSession });
  }, [rootWorkspacePending, relationSession, rootRelationAccess, draftState, relations, model, past, future, durable.snapshot]);
  useEffect(() => {
    if (rootWorkspacePending && !relationSession && financialExitReady()) {
      if (rootRelationAccess) discardRootWorkspace(rootRelationAccess.scopeKey);
      setRootWorkspacePending(false);
    }
  }, [rootWorkspacePending, relationSession, rootRelationAccess, durable.status, durable.unsaved, durable.snapshot, financialExitReady]);
  const skipUnloadWarning = useRef(false);
  const savedReloadSafe = !relationSession && !!draftTransport && !comparison && durable.online && durable.status === "SAVED" && !durable.unsaved
    && durable.snapshot?.active?.digest === semanticStateDigest(draftState);
  const editorReloadSafe = editorLoadError !== null && savedReloadSafe;
  function reloadSavedComposer() {
    // A browser can remember a failed module import for this document. Reload
    // only a server-confirmed Draft, never an unconfirmed in-memory decision.
    if (inlineEdits.registry.count() || !savedReloadSafe || durable.snapshot?.active?.digest !== semanticStateDigest(localDraft.current)) return;
    skipUnloadWarning.current = true;
    window.location.reload();
  }
  const confirmationDialog = useRef<HTMLDialogElement>(null);
  const [draftConfirmation, setDraftConfirmation] = useState<DraftConfirmation | null>(null);
  const [draftConfirmationBusy, setDraftConfirmationBusy] = useState(false);
  const [completenessFocus, setCompletenessFocus] = useState(false);
  const [grabbed, setGrabbed] = useState<ComposerDragSession | null>(null), grab = useRef<ComposerDragSession | null>(null);
  const [overTarget, setOverTarget] = useState<DropTarget | null>(null), overRef = useRef<DropTarget | null>(null);
  const dragIdentity = useRef({ identity: "", selectionId: "" }), dragImage = useRef<HTMLDivElement>(null);
  const assistantGrab = useRef<{ targetRef: string; operation: ComposerOperation } | null>(null);
  const assistantOver = useRef<string | null>(null);
  const [hoverPending, setHoverPending] = useState(false), [interactionImpact, setInteractionImpact] = useState<string | null>(null);
  const [motion, setMotion] = useState<"snap" | "undo" | "redo" | "recoil" | null>(null), [motionTarget, setMotionTarget] = useState<string | null>(null);
  const historyTools=useRef<HTMLDivElement>(null),historyFocus=useRef<"undo"|"redo"|null>(null);
  useLayoutEffect(()=>{
    const direction=historyFocus.current,tools=historyTools.current;
    if(!direction||!tools||busy)return;
    historyFocus.current=null;
    const active=document.activeElement;
    // A final Redo disables its own button. Keep the keyboard on the remaining
    // history action, without stealing focus from another live editor or modal.
    if(document.querySelector('dialog[open]')||active&&active!==document.body&&!tools.contains(active))return;
    (tools.querySelector<HTMLButtonElement>(`[data-history-action="${direction}"]:not(:disabled)`)
      ??tools.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus({preventScroll:true});
  },[past.length,future.length,busy]);
  const motionTimer = useRef<ReturnType<typeof setTimeout> | null>(null), nextMotionTarget = useRef<string | null>(null);
  const frameNow = (): ComposerLocalFrame => ({ draft: localDraft.current, relations: relationRef.current });
  async function importJulyTrips() {
    const before = localDraft.current;
    setImportingTrips(true);
    setTripStatus(null);
    try {
      const { state, count } = await proposeJulyCarTrips(before);
      if (semanticStateDigest(before) !== semanticStateDigest(localDraft.current) || inlineEdits.registry.count()) {
        setTripStatus("Le brouillon a changé. Relancez l’ajout des trajets.");
      } else if (!count) {
        setTripStatus("Aucun nouveau trajet documenté à ajouter.");
      } else if (stage({ kind: "READ" }, "push", state)) {
        setTripStatus(`${count} trajet${count > 1 ? "s" : ""} ajouté${count > 1 ? "s" : ""}.`);
      }
    } catch {
      setTripStatus("L’ajout des trajets a échoué. Réessayez depuis Options.");
    } finally {
      setImportingTrips(false);
    }
  }
  const transitionAllowed = (next: PlanSemanticStateV1) => {
    try { if (relationSessionRef.current) {
      if (!durable.snapshot?.active) throw new Error("N1_DRAFT_ACCESS_DENIED");
      assertRootRelationDraftAuthority(durable.snapshot.active.semanticState, next);
      guardRootMemberTransition(localDraft.current, next, relationRef.current);
    } return true; }
    catch (error) { const text = rootRelationMessage(error instanceof Error ? error.message : "N1_TRANSITION_REFUSED"); setMessage(text); setErrorMessage(text); return false; }
  };
  const install = (next: ComposerUiModel) => { if (!transitionAllowed(next.semanticState)) return false;
    current.current = next; localDraft.current = next.semanticState; setDraftState(next.semanticState); setModel(next); return true; };
  const shown = useMemo(() => visualDraftModel(model, draftState), [model, draftState]);
  const worldVersion = `${model.proof.expectedBaselineDigest}:${model.proof.expectedActiveRevisionId}:${model.proof.expectedActiveRevisionNumber}`;
  const currentAuthority = () => ({ draftDigest: semanticStateDigest(localDraft.current), targetMonth: localDraft.current.targetMonth,
    worldVersion: `${current.current.proof.expectedBaselineDigest}:${current.current.proof.expectedActiveRevisionId}:${current.current.proof.expectedActiveRevisionNumber}` });
  function schedulePreview(draft: PlanSemanticStateV1) {
    scheduler.current.schedule(draft, currentAuthority().worldVersion, transport, currentAuthority, status => {
      setPreviewStatus(status);
      if (status === "FAILED") { const failure = "Simulation indisponible. Votre brouillon est conservé ; vous pouvez relancer la simulation depuis le bandeau."; setMessage(failure); setErrorMessage(failure); }
      if (status === "STALE") setMessage("Projection obsolète. Votre brouillon est conservé ; relancez la prévisualisation avant d’appliquer le mois.");
    }, response => {
      if (!response.ok) { setMessage(response.message); setErrorMessage(response.message); return; }
      if (install(response.model)) {
        setErrorMessage(null);
        setMessage(response.model.board.cockpit.applyReadiness === "BLOCKED" ? "Projection bloquée. Consultez les finances du mois."
          : relationSessionRef.current ? "Simulation financière actualisée ; organisation locale non sauvegardée." : "Projection du brouillon actualisée.");
      }
    });
  }
  useEffect(() => { if (recovered) schedulePreview(recovered.frame.draft); }, []);
  function stage(operation: ComposerOperation, history: "push" | "undo" | "redo" = "push", restored?: PlanSemanticStateV1 | ComposerLocalFrame,
    confirmedRemoval?: string) {
    if (busyRef.current) return false;
    if(operation.kind==="DROP"&&operation.target.kind==="TRASH") {
      const context=localDraft.current.contexts.find(item=>operation.assetKey===`context-occurrence:${item.contextOccurrenceId}`);
      if(context) {
        const targets = new Set([context.contextOccurrenceId]);
        for (let size = 0; size !== targets.size;) {
          size = targets.size;
          for (const child of localDraft.current.contexts) {
            if (child.parentContextOccurrenceId && targets.has(child.parentContextOccurrenceId)) targets.add(child.contextOccurrenceId);
          }
        }
        if(!inlineEdits.registry.guard(()=>stage(operation,history,restored,confirmedRemoval),targets,false))return false;
        if (targets.size > 1 && presetForContext(context)?.presetKey !== "bar-apero") {
          const latest = visualDraftModel(current.current, localDraft.current);
          if ([...targets].some(id => !publishedDrop(latest, `context-occurrence:${id}`, { kind: "TRASH" }))) {
            setMessage("Une intention du projet est protégée ou son droit de retrait attend une actualisation.");
            return false;
          }
          const signature = semanticStateDigest(localDraft.current);
          if (confirmedRemoval !== signature) {
            if (confirmedRemoval) { setMessage("Le projet a changé depuis la demande. Vérifiez de nouveau ses intentions."); return false; }
            const children = targets.size - 1;
            confirmationRequest.current({
              message: `Retirer ce projet et ${children === 1 ? "son intention liée" : `ses ${children} intentions liées`} du brouillon ?`,
              acceptLabel: "Retirer le projet et ses intentions", accept: () => { stage(operation, history, restored, signature); },
            });
            return false;
          }
        }
      }
    }
    if (history !== "push") {
      // Flush an already explicit +/- batch first. Its history entry must exist
      // before Undo can target it; do not undo an unrelated older decision.
      if (inlineEdits.registry.flushPending()) return false;
      // Saving RAW would add a history entry and invalidate this Undo/Redo target.
      // Keep editing or discard the RAW first; never save then restore a stale entry.
      if (!inlineEdits.registry.guard(() => stage(operation, history, restored), undefined, false)) return false;
      if(typeof document!=="undefined"&&historyTools.current?.contains(document.activeElement))historyFocus.current=history;
      if (relationSessionRef.current && restored && "draft" in restored) { void admitRelation(undefined, restored, history); return true; }
    }
    if (snapshotMetrics) snapshotIntent.current=performance.now();
    const before = localDraft.current;
    const beforeFrame = frameNow();
    let next: PlanSemanticStateV1 | null;
    try {
      next = (restored && "draft" in restored ? restored.draft : restored) ?? stageLocalDecision(current.current, before, operation);
    } catch (error) {
      // The Restaurant editor owns its own form errors. Generic actions need a
      // visible refusal here, without entering the server fallback or history.
      const refusal = operation.kind === "EDIT_RESTAURANT" ? null : restaurantLocalRefusalMessage(error);
      if (refusal === null) throw error;
      setMessage(refusal); setErrorMessage(refusal);
      return false;
    }
    if (!next) { void run(operation, history); return false; }
    if (!transitionAllowed(next)) return false;
    const beforeDigest = semanticStateDigest(before), nextDigest = semanticStateDigest(next);
    if (history === "push" && composerInteractionReuseEnabled && beforeDigest === nextDigest && ["FRESH", "BLOCKED", "PENDING"].includes(previewStatus)) return true;
    clearHover(); gate.current.invalidate(); scheduler.current.cancel();
    if (beforeDigest !== nextDigest || history !== "push") {
      if (history === "push") { setPast(p => [...p, beforeFrame]); setFuture([]); }
      else if (history === "undo") { setPast(p => p.slice(0, -1)); setFuture(f => [...f, beforeFrame]); }
      else { setFuture(f => f.slice(0, -1)); setPast(p => [...p, beforeFrame]); }
    }
    localDraft.current = next; setDraftState(next); setSuggestions(null); setBalanceOpen(false); setHoverModel(null); setInteractionImpact(null); setErrorMessage(null);
    if (history === "push" && beforeDigest !== nextDigest) focusAttachedChild(operation, before, next);
    if (history !== "push") {
      const restoredContext = next.contexts.find(context =>
        !before.contexts.some(previous => previous.contextOccurrenceId === context.contextOccurrenceId));
      // Explicit history restoration also restores a keyboard destination. The
      // Board follows its page and waits for the real card, including repacking.
      if (restoredContext) {
        setFocusedContext(restoredContext.contextOccurrenceId);
        setReveal(previous => ({targetRef:restoredContext.contextOccurrenceId,sequence:(previous?.sequence??0)+1}));
      }
    }
    setPreviewStatus("STALE"); setMessage("Choix conservé dans le brouillon ; simulation en attente.");
    schedulePreview(next);
    return true;
  }
  const clearHover = () => { if (timer.current) clearTimeout(timer.current); pendingHover.current = null; if (!busyRef.current) gate.current.invalidate(); setHoverModel(null); setHoverPending(false); setInteractionImpact(null); };
  async function admitRelation(mutation?: RootRelationMutation, proposed?: ComposerLocalFrame, history: "push" | "undo" | "redo" = "push", focusId?: string): Promise<boolean> {
    if (busyRef.current || !rootRelationsAvailable || !relationSessionRef.current || !relationBinding.current) return false;
    if (inlineEdits.registry.flushPending()) return false;
    if (!inlineEdits.registry.guard(() => void admitRelation(mutation, proposed, history, focusId), undefined, false,
      mutation ? new Set([ROOT_COMMAND_BUFFER]) : undefined)) return false;
    clearHover();
    // Relation-only commands cannot obsolete the financial preview. In particular,
    // keep the revalidation started when a memory workspace is remounted.
    if (proposed && semanticStateDigest(proposed.draft) !== semanticStateDigest(localDraft.current)) scheduler.current.cancel();
    gate.current.invalidate();
    const before = frameNow(), digest = composerLocalFrameDigest(before), sequence = ++relationSequence.current;
    const common = { sequence, targetMonth: before.draft.targetMonth, binding: relationBinding.current, frame: before };
    const request: RootRelationRequest = mutation ? { ...common, kind: "MUTATE", mutation, authorityToken: relationToken.current, expectedStateDigest: digest }
      : proposed ? { ...common, kind: "RESTORE", proposed, authorityToken: relationToken.current, expectedStateDigest: digest } : { ...common, kind: "READ" };
    busyRef.current = true; setBusy(true); setErrorMessage(null);
    try {
      const response = await rootRelationTransport(request);
      if (!response.ok) {
        if (response.code === "N1_DISABLED") { setRelationRevoked(true); setRelationOpen(false); }
        throw new Error(response.code);
      }
      if (sequence !== relationSequence.current || response.sequence !== sequence || response.sourceDigest !== digest || composerLocalFrameDigest(frameNow()) !== digest) throw new Error("N1_STATE_STALE");
      const next = parseComposerLocalFrame(response.frame), nextDigest = composerLocalFrameDigest(next);
      if (response.capabilities.stateDigest !== nextDigest || next.draft.targetMonth !== before.draft.targetMonth
        || (!proposed && semanticStateDigest(next.draft) !== semanticStateDigest(before.draft))
        || (proposed && nextDigest !== composerLocalFrameDigest(proposed))) throw new Error("N1_STATE_STALE");
      if (nextDigest !== digest || history !== "push") {
        if (history === "push") { setPast(p => [...p, before]); setFuture([]); }
        else if (history === "undo") { setPast(p => p.slice(0, -1)); setFuture(f => [...f, before]); }
        else { setFuture(f => f.slice(0, -1)); setPast(p => [...p, before]); }
      }
      relationRef.current = next.relations; setRelations(next.relations); relationToken.current = response.authorityToken; setRelationCaps(response.capabilities);
      localDraft.current = next.draft; setDraftState(next.draft); setSuggestions(null); setBalanceOpen(false);
      if (semanticStateDigest(before.draft) !== semanticStateDigest(next.draft)) { setPreviewStatus("STALE"); schedulePreview(next.draft); }
      setMessage("Organisation locale non sauvegardée. Les activités et leurs coûts restent autonomes.");
      requestAnimationFrame(() => ((focusId ? document.getElementById(focusId) : null)
        ?? document.getElementById("root-command-title"))?.focus({ preventScroll: true }));
      return true;
    } catch (error) { const text = rootRelationMessage(error instanceof Error ? error.message : "N1_UNAVAILABLE"); setErrorMessage(text); setMessage(text); return false; }
    finally { busyRef.current = false; setBusy(false); }
  }
  function openRelations() {
    if (busyRef.current || pendingApply || comparison || !rootRelationsAvailable) return;
    if (inlineEdits.registry.flushPending()) return;
    if (!inlineEdits.registry.guard(openRelations, undefined, false)) return;
    if (!relationSessionRef.current) {
      const active = durable.snapshot?.active;
      if (!active || durable.snapshot?.baseStale) {
        setMessage("Un brouillon privé accessible et une sauvegarde terminée sont nécessaires pour organiser une sortie."); return;
      }
      try { assertRootRelationDraftAuthority(active.semanticState, localDraft.current); }
      catch (error) { const text = rootRelationMessage(error instanceof Error ? error.message : "N1_DRAFT_AUTHORITY_MISMATCH"); setMessage(text); setErrorMessage(text); return; }
      if (!durable.suspendNow()) { setMessage("Attendez la fin de la sauvegarde en cours avant d’organiser une sortie."); return; }
      relationBinding.current = { draftId: active.draftId, version: active.version };
      relationSessionRef.current = true; setRelationSession(true); setRootWorkspacePending(true);
    }
    prepareDialogFocus(); setRelationOpen(true); void admitRelation();
  }
  function clearRelationDecisions() {
    relationRef.current = []; setRelations([]);
    setPast(items => items.map(frame => ({ ...frame, relations: [] }))); setFuture(items => items.map(frame => ({ ...frame, relations: [] })));
    relationSessionRef.current = false; setRelationSession(false); setRelationOpen(false); setRelationCaps(null); relationToken.current = "";
  }
  function discardRelations() {
    if (busyRef.current) return;
    if (!inlineEdits.registry.guard(discardRelations, undefined, false)) return;
    confirmationRequest.current({ message: "Abandonner l’organisation locale et son historique de liens ? Les activités financières seront conservées. La sauvegarde habituelle du brouillon reprendra.", acceptLabel: "Abandonner l’organisation", accept: () => {
      if (busyRef.current) return;
      clearRelationDecisions();
      // Keep the financial frame recoverable across SPA/back until the existing writer confirms it.
      // Ending N1 resumes V1 autosave; a scheduled Save is not a receipt.
      if (financialExitReady()) { if (rootRelationAccess) discardRootWorkspace(rootRelationAccess.scopeKey); setRootWorkspacePending(false); }
      setMessage("Organisation locale abandonnée. Les activités sont conservées dans le brouillon financier.");
    } });
  }
  useEffect(() => {
    if (!rootWorkspacePending) return;
    const leave = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.download || link.target === "_blank" || link.href === window.location.href) return;
      event.preventDefault(); event.stopPropagation();
      const blockFinancialExit = () => {
        setMessage(relationSessionRef.current
          ? "Sortie bloquée : votre brouillon financier n’est pas confirmé. Abandonnez uniquement l’organisation locale, puis attendez la sauvegarde financière avant de quitter."
          : "Sortie bloquée : attendez la sauvegarde financière confirmée. En cas d’erreur ou de conflit, vos décisions restent dans cette page.");
      };
      // Refusing exit must preserve RAW, history, finance AND relations. Never discard a buffer first.
      if (!financialExitReady()) { blockFinancialExit(); return; }
      const navigate = () => {
        if (!financialExitReady()) { blockFinancialExit(); return; }
        confirmationRequest.current({ message: "Votre brouillon financier est sauvegardé. Quitter et abandonner uniquement l’organisation locale non sauvegardée ?", acceptLabel: "Abandonner l’organisation et quitter", accept: () => {
          if (busyRef.current) return;
          if (!financialExitReady()) { blockFinancialExit(); return; }
          clearRelationDecisions();
          if (rootRelationAccess) discardRootWorkspace(rootRelationAccess.scopeKey);
          setRootWorkspacePending(false); skipUnloadWarning.current = true; window.location.assign(link.href);
        } });
      };
      if (!busyRef.current && inlineEdits.registry.guard(navigate, undefined, false)) navigate();
    };
    document.addEventListener("click", leave, true); return () => document.removeEventListener("click", leave, true);
  }, [rootWorkspacePending, rootRelationAccess, inlineEdits.registry, financialExitReady]);
  useEffect(() => { scheduler.current.revive(); return () => { if (timer.current) clearTimeout(timer.current); if (motionTimer.current) clearTimeout(motionTimer.current); gate.current.invalidate(); scheduler.current.dispose(); }; }, []);
  useEffect(() => {
    const historyKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z" || event.altKey || busyRef.current || event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true],dialog[open]")) return;
      event.preventDefault();
      if (event.shiftKey && future.length) stage({ kind: "READ" }, "redo", future.at(-1));
      else if (!event.shiftKey && past.length) stage({ kind: "READ" }, "undo", past.at(-1));
    };
    window.addEventListener("keydown", historyKey); return () => window.removeEventListener("keydown", historyKey);
  }, [past, future]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setCompletenessFocus(false);
      if (!document.querySelector("[popover]:popover-open,dialog[open]")) setFocusedContext(null); endDrag(); } };
    window.addEventListener("keydown", escape); return () => window.removeEventListener("keydown", escape);
  }, []);
  useEffect(() => {
    if (!(inlineEdits.count || (draftTransport ? durable.unsaved : shown.board.draft.dirty)) || skipUnloadWarning.current) return;
    const warn = (event: BeforeUnloadEvent) => { if (!skipUnloadWarning.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [durable.unsaved, shown.board.draft.dirty, draftTransport, inlineEdits.count]);
  const monthNavigationGuard = useContext(ComposerMonthNavigationContext);
  const monthChangeBlocker = useCommittedEvent((leavingEditor = false) => {
    const destination = leavingEditor ? "quitter l’édition" : "changer de mois";
    if (inlineEdits.registry.count()) return `Valide ou annule la saisie en cours avant de ${destination}.`;
    if (rootWorkspacePending || relationSessionRef.current) return `Termine ou abandonne l’organisation locale avant de ${destination}.`;
    if (comparison) return `Quitte la comparaison avant de ${destination}.`;
    if (busyRef.current || pendingApply || draftConfirmationBusy || importingTrips) {
      return `Vérifie que l’action en cours est terminée avant de ${destination}.`;
    }
    return null;
  });
  const changeMonth = useCommittedEvent((navigate: () => void, leavingEditor = false): string | null => {
    const blocker = monthChangeBlocker(leavingEditor);
    const destination = leavingEditor ? "quitter l’édition" : "changer de mois";
    if (blocker) return blocker;
    const digest = semanticStateDigest(localDraft.current);
    if (draftTransport) {
      if (durable.status === "CONFLICT") return `Résous le conflit de versions du brouillon avant de ${destination}.`;
      if (durable.status === "ERROR") return `Réessaie la sauvegarde du brouillon avant de ${destination}.`;
      if (durable.status === "OFFLINE") return `Reconnecte-toi pour sauvegarder le brouillon avant de ${destination}.`;
      if (!durable.canLeaveWith(digest)) return `Attends la confirmation de sauvegarde avant de ${destination}.`;
      navigate();
      return null;
    }
    const currentDraft = current.current.board.draft;
    if (digest === initialModel.board.draft.semanticStateDigest
      || (!currentDraft.dirty && digest === currentDraft.semanticStateDigest)) {
      navigate();
      return null;
    }
    confirmationRequest.current({
      message: leavingEditor ? "Ce brouillon est conservé dans cette page. Quitter l’édition fera perdre les modifications locales."
        : "Ce brouillon est conservé dans cette page. Changer de mois fera perdre les modifications locales.",
      acceptLabel: leavingEditor ? "Abandonner et quitter" : "Abandonner et changer de mois",
      cancelLabel: "Rester dans Composer",
      accept: () => {
        if (!monthChangeBlocker(leavingEditor) && semanticStateDigest(localDraft.current) === digest) navigate();
      },
    });
    return null;
  });
  useLayoutEffect(() => {
    if (!monthNavigationGuard) return;
    monthNavigationGuard.current = changeMonth;
    return () => {
      if (monthNavigationGuard.current === changeMonth) monthNavigationGuard.current = null;
    };
  }, [changeMonth, monthNavigationGuard]);
  function archiveDraft(returnToCenter: boolean) {
    if (relationSessionRef.current) { setMessage("Abandonnez explicitement l’organisation locale avant de remplacer ou archiver le brouillon."); return; }
    const active = durable.snapshot?.active;
    if (active) setDraftConfirmation({ kind: returnToCenter ? "ABANDON" : "RESTART", draftId: active.draftId, version: active.version });
  }
  function restoreDraft(draft: StoredComposerDraft) {
    if (relationSessionRef.current) return;
    if (durable.snapshot?.active) { setMessage("Archivez d’abord le brouillon actif avant d’en restaurer un autre."); return; }
    setDraftConfirmation({ kind: "RESTORE", draftId: draft.draftId, version: draft.version });
  }
  async function confirmDraftAction() {
    if (relationSessionRef.current) { setDraftConfirmation(null); setMessage("L’organisation locale protège ce brouillon contre le remplacement."); return; }
    if (!inlineEdits.registry.guard(() => void confirmDraftAction())) return;
    if (inlineEdits.registry.flushPending()) return;
    const action = draftConfirmation;
    if (!action || draftConfirmationBusy) return;
    if (action.kind === "LOAD_SERVER") { skipUnloadWarning.current = true; window.location.reload(); return; }
    const draft = action.kind === "RESTORE"
      ? durable.snapshot?.archives.find(item => item.draftId === action.draftId)
      : durable.snapshot?.active;
    if (!draft || draft.draftId !== action.draftId || draft.version !== action.version) {
      setDraftConfirmation(null); setMessage("Le brouillon a changé. Relisez sa version avant de continuer."); return;
    }
    setDraftConfirmationBusy(true);
    try {
      const done = await durable.lifecycle(action.kind === "RESTORE" ? "RESTORE" : "ARCHIVE", draft,
        action.kind !== "RESTORE" && durable.unsaved);
      if (!done) { setDraftConfirmation(null); return; }
      skipUnloadWarning.current = true;
      if (action.kind === "ABANDON") window.location.assign(`/mois-a-venir?month=${initialModel.semanticState.targetMonth}&control=center`);
      else if (action.kind === "RESTART") window.location.assign(`/mois-a-venir/composer?month=${initialModel.semanticState.targetMonth}`);
      else window.location.reload();
    } finally { setDraftConfirmationBusy(false); }
  }
  useEffect(() => {
    if (draftConfirmation && !confirmationDialog.current?.open) confirmationDialog.current?.showModal();
    else if (!draftConfirmation && confirmationDialog.current?.open) confirmationDialog.current.close();
  }, [draftConfirmation]);
  useEffect(() => {
    if (editor?.restaurantContextId || livingBarId) { dialog.current?.close(); return; }
    if (editor) { invoker.current = document.activeElement as HTMLElement;
      if (dialog.current?.open) dialog.current.close();
      if (editor.side) dialog.current?.show(); else dialog.current?.showModal(); }
    else { dialog.current?.close(); invoker.current?.focus(); }
  }, [!!editor, editor?.side, editor?.restaurantContextId, livingBarId]);
  async function checkApply(pending: PendingApply) {
    const ticket = gate.current.next(semanticStateDigest(localDraft.current));
    try {
      const response = await transport({ kind: "CHECK_APPLY", sequence: ticket.sequence, targetMonth: pending.draft.targetMonth,
        draft: pending.draft, command: pending.command });
      if (!gate.current.accepts(ticket, response.sequence, semanticStateDigest(localDraft.current))) return;
      if (response.applied && response.applyReceipt) {
        setApplyReceipt(response.applyReceipt);
        if (response.ok && response.applyReceipt.headStatus === "ACTIVE") {
          install(response.model); setPendingApply(null); applyAttempt.current = null; setPast([]); setFuture([]);
          setPreviewStatus(response.model.board.cockpit.applyReadiness === "BLOCKED" ? "BLOCKED" : "FRESH");
          setMessage(`Révision ${response.applyReceipt.revisionNumber} confirmée et relue. Aucune seconde application créée.`);
          setErrorMessage(null);
        } else {
          setPreviewStatus("STALE");
          setMessage(response.applyReceipt.headStatus === "SUPERSEDED"
            ? `La demande avait enregistré la révision ${response.applyReceipt.revisionNumber}, mais une révision plus récente est active. Votre brouillon est conservé.`
            : `Révision ${response.applyReceipt.revisionNumber} enregistrée. La relecture du Plan actif reste indisponible ; votre brouillon est conservé.`);
          setPendingApply(response.applyReceipt.headStatus === "UNAVAILABLE" ? pending : null);
          if (response.applyReceipt.headStatus === "SUPERSEDED") applyAttempt.current = null;
          setErrorMessage(null);
        }
      } else {
        setPreviewStatus("STALE");
        if (!response.ok && response.code === "COMPOSER_APPLY_UNCONFIRMED") setPendingApply({ ...pending, checkedAbsent: true });
        setMessage(response.ok ? "La vérification n’a pas confirmé cette application. Votre brouillon est conservé." : response.message);
        setErrorMessage(null);
      }
    } catch {
      setPreviewStatus("STALE");
      setMessage("Issue de l’application encore inconnue. Votre brouillon est conservé ; vérifiez de nouveau. Aucune seconde écriture n’a été lancée.");
    }
  }
  async function run(operation: ComposerOperation, history: "push" | "undo" | "redo" | "none" = "push", draft?: PlanSemanticStateV1) {
    if (busyRef.current) return;
    if (relationSessionRef.current && (operation.kind === "APPLY" || operation.kind === "CHECK_APPLY")) return;
    if (snapshotMetrics) snapshotIntent.current=performance.now();
    scheduler.current.cancel();
    const removal=operation.kind==="DROP"&&operation.target.kind==="TRASH"
      ?current.current.board.contexts.find(c=>operation.assetKey===`context-occurrence:${c.contextOccurrenceId}`):undefined;
    if(removal&&presetForContext(removal)?.presetKey==="bar-apero")setRemovingBarId(removal.contextOccurrenceId);
    clearHover(); busyRef.current = true; setBusy(true); setSuggestions(null); setErrorMessage(null);
    const beforeDraft = localDraft.current, sourceDigest = semanticStateDigest(beforeDraft), ticket = gate.current.next(sourceDigest);
    setPreviewStatus("PENDING");
    try {
      const response = await transport({ ...operation, sequence: ticket.sequence, targetMonth: beforeDraft.targetMonth, draft: draft ?? beforeDraft } as ComposerRequest);
      if (!gate.current.accepts(ticket, response.sequence, semanticStateDigest(localDraft.current))) return;
      if (!response.ok) {
        if (operation.kind === "APPLY" && response.code === "COMPOSER_APPLY_UNCONFIRMED") {
          const pending = { draft: draft ?? beforeDraft, command: operation.command };
          setPendingApply(pending); setPreviewStatus("STALE"); setMessage(response.message);
          await checkApply(pending); return;
        }
        if (response.applied) {
          applyAttempt.current = null; setApplyReceipt(response.applyReceipt ?? null);
          if (operation.kind === "APPLY") setPendingApply({ draft: draft ?? beforeDraft, command: operation.command });
        } else if (operation.kind === "APPLY") setPendingApply(null);
        setPreviewStatus(response.applied || /STALE|CHANGED/u.test(response.code) ? "STALE" : "FAILED");
        setMessage(response.message); setErrorMessage(response.message); return;
      }
      if (response.applied && response.applyReceipt?.headStatus === "SUPERSEDED") {
        setApplyReceipt(response.applyReceipt); setPendingApply(null); applyAttempt.current = null; setPreviewStatus("STALE");
        setMessage(`La demande avait enregistré la révision ${response.applyReceipt.revisionNumber}, mais la révision active a changé. Votre brouillon est conservé.`);
        return;
      }
      const changed = sourceDigest !== response.model.board.draft.semanticStateDigest;
      if (!transitionAllowed(response.model.semanticState)) { setPreviewStatus("STALE"); return; }
      if (response.applied) { applyAttempt.current = null; setPendingApply(null); setApplyReceipt(response.applyReceipt ?? null);
        setPast([]); setFuture([]); setMessage(response.applyReceipt?.outcome === "REPLAYED"
          ? `Révision ${response.model.activeRevisionNumber} déjà appliquée. Aucune nouvelle révision créée.`
          : `Révision ${response.model.activeRevisionNumber} appliquée et relue.`); }
      else {
        if (changed && history === "push") { setPast(p => [...p, { draft: beforeDraft, relations: relationRef.current }]); setFuture([]); }
        else if (history === "undo") { setPast(p => p.slice(0, -1)); setFuture(f => [...f, { draft: beforeDraft, relations: relationRef.current }]); }
        else if (history === "redo") { setFuture(f => f.slice(0, -1)); setPast(p => [...p, { draft: beforeDraft, relations: relationRef.current }]); }
        setMessage(response.mutationKind === "CANCEL_CONTEXT" ? "Intention retirée du brouillon. Le Plan actif reste consultable dans sa révision."
          : response.model.board.cockpit.applyReadiness === "BLOCKED" ? "Projection bloquée. Consultez les finances du mois."
            : changed ? "Brouillon mis à jour et prévisualisé." : "Prévisualisation à jour.");
      }
      install(response.model); setPreviewStatus(response.model.board.cockpit.applyReadiness === "BLOCKED" ? "BLOCKED" : "FRESH"); setSuggestions(response.suggestions ?? null);
      if (!response.applied && history === "push" && changed) focusAttachedChild(operation, beforeDraft, response.model.semanticState);
      setEditor(current => operation.kind === "DROP" && operation.target.kind === "CONTEXT_SOCKET"
        && (operation.target.contextOccurrenceId === current?.catalogContextId || operation.target.contextOccurrenceId === current?.stayContextId
          || operation.target.contextOccurrenceId === current?.familyContextId) ? current
        : current?.equipment ? { ...current, saved: true, raw: false }
        : current?.nightContextId && response.model.semanticState.contexts.some(context => context.contextOccurrenceId === current.nightContextId)
          ? { ...current, nightCreating: false, nightAdmission: (current.nightAdmission ?? 0) + 1 } : null); setSelected(null);
      const projectMove = !response.applied && admittedProjectMove(operation, beforeDraft, response.model);
      if (projectMove) {
        const labels = intentionNavigationEntries(response.model.board.contexts);
        setFocusedContext(projectMove.parentId); setResumeContext(projectMove.parentId);
        setReveal(previous => ({ targetRef: projectMove.parentId, sequence: (previous?.sequence ?? 0) + 1 }));
        setMessage(`« ${labels.find(entry => entry.id === projectMove.childId)?.label} » ${projectMove.moved ? "déplacée vers" : "rattachée à"} « ${labels.find(entry => entry.id === projectMove.parentId)?.label} ». Vous pouvez ouvrir le projet.`);
      }
      if (changed) animate(history === "undo" ? "undo" : history === "redo" ? "redo" : "snap", nextMotionTarget.current);
      nextMotionTarget.current = null;
      if (balanceOpen && changed && !response.suggestions && !response.applied) {
        const refresh = gate.current.next(response.model.board.draft.semanticStateDigest);
        try {
          const regenerated = await transport({ kind: "SUGGESTIONS", sequence: refresh.sequence, targetMonth: response.model.semanticState.targetMonth, draft: response.model.semanticState });
          if (regenerated.ok && gate.current.accepts(refresh, regenerated.sequence, current.current.board.draft.semanticStateDigest)) {
            install(regenerated.model); setSuggestions(regenerated.suggestions ?? null);
          }
        } catch { setMessage("Brouillon conservé. Rouvrez les pistes pour actualiser les suggestions."); }
      }
    } catch {
      if (operation.kind === "APPLY") {
        const pending = { draft: draft ?? beforeDraft, command: operation.command };
        setPendingApply(pending); setPreviewStatus("STALE");
        setMessage("Réponse d’application perdue. Vérification de la révision sans nouvelle écriture…");
        await checkApply(pending);
      } else { const message = "Connexion interrompue. Votre brouillon est conservé ; rechargez la prévisualisation avant de réessayer.";
        setPreviewStatus("FAILED"); setMessage(message); setErrorMessage(message); }
    }
    finally { busyRef.current = false; setBusy(false); setRemovingBarId(undefined); }
  }
  function hover(mutation: SemanticMutation | null) {
    previewGesture(mutation ? { kind: "MUTATE", mutation } : null);
  }
  function previewGesture(operation: ComposerOperation | null) {
    const same = pendingHover.current;
    if (composerInteractionReuseEnabled && operation && same?.key === JSON.stringify(operation)
      && same.draftDigest === current.current.board.draft.semanticStateDigest && same.worldVersion === currentAuthority().worldVersion
      && gate.current.accepts({ sequence: same.sequence, sourceDigest: same.draftDigest }, same.sequence, same.draftDigest)) return;
    clearHover();
    if (!operation || operation.kind === "APPLY" || busyRef.current || previewStatus !== "FRESH" || editor || projectionOpen
      || composerInteractionReuseEnabled && scheduler.current.pending()) return;
    const before = current.current, ticket = gate.current.next(before.board.draft.semanticStateDigest);
    const hovering = { key: JSON.stringify(operation), draftDigest: before.board.draft.semanticStateDigest,
      worldVersion: currentAuthority().worldVersion, sequence: ticket.sequence };
    pendingHover.current = hovering;
    setHoverPending(true);
    timer.current = setTimeout(async () => {
      try {
        const response = await transport({ ...operation, sequence: ticket.sequence, targetMonth: before.semanticState.targetMonth, draft: before.semanticState } as ComposerRequest);
        if (gate.current.accepts(ticket, response.sequence, current.current.board.draft.semanticStateDigest)) {
          setHoverPending(false); if (response.ok) { setHoverModel(response.model); setInteractionImpact(response.interactionImpact ?? null); }
        }
      } catch { if (gate.current.accepts(ticket, ticket.sequence, current.current.board.draft.semanticStateDigest)) setHoverPending(false); }
      finally { if (pendingHover.current === hovering) pendingHover.current = null; }
    }, 200);
  }
  function animate(kind: "snap" | "undo" | "redo" | "recoil", target: string | null) {
    if (motionTimer.current) clearTimeout(motionTimer.current);
    setMotion(kind); setMotionTarget(target);
    motionTimer.current = setTimeout(() => { setMotion(null); setMotionTarget(null); }, 240);
  }
  function endDrag() { clearHover(); grab.current = null; assistantGrab.current = null; assistantOver.current = null; setGrabbed(null); setSelected(null); setOverTarget(null); overRef.current = null; }
  function startDrag(key: string, event: DragEvent<HTMLElement>,presetKey?:ComposerPresetKey,initialValues?:Readonly<Record<string,string>>) {
    if (busyRef.current) { event.preventDefault(); return; }
    inlineEdits.registry.flushPending();
    const cardRef = event.currentTarget.closest<HTMLElement>("[data-control]")?.dataset.control;
    if (cardRef && !inlineEdits.registry.guard(() => {}, new Set([cardRef]))) { event.preventDefault(); return; }
    clearHover();
    const candidate = key.startsWith("assistant:") ? suggestions?.candidates.find(c => `assistant:${c.candidateId}` === key) : null;
    const publishedSource = candidate ? { sourceKey: key, assetKey: key, label: candidate.label, iconKey: shown.presentation.objects[candidate.targetRef]?.iconKey ?? "activity", economicAmount: candidate.impactOnMonthEnd, protected: false }
      : shown.presentation.dragSources[key];
    const resolvedSource=publishedSource&&presetDragSource(shown,publishedSource,presetKey);
    const source=resolvedSource&&initialValues&&!resolvedSource.selection&&!resolvedSource.sourceSocket&&resolvedSource.sourceKey===resolvedSource.assetKey
      ?{...resolvedSource,initialValues}:resolvedSource;
    if (!source) { event.preventDefault(); return; }
    assistantGrab.current = candidate && suggestions ? { targetRef: candidate.targetRef, operation: { kind: "ACCEPT", candidateId: candidate.candidateId, candidateSetDigest: suggestions.candidateSetDigest } } : null;
    grab.current = source; setGrabbed(source); setSelected(source.assetKey);
    dragIdentity.current = { identity: crypto.randomUUID(), selectionId: crypto.randomUUID() };
    event.dataTransfer.setData("application/x-planner-asset", key); event.dataTransfer.effectAllowed = "move";
    // Populate the native cursor-following image synchronously, before dragstart ends.
    // A modal dialog makes elements outside its top layer inert. Chromium can
    // stall a native drag if its custom image lives outside that dialog.
    if (dragImage.current && !event.currentTarget.closest("dialog[open]")) {
      dragImage.current.querySelector<HTMLElement>("[data-drag-label]")!.textContent = source.label;
      dragImage.current.querySelector<HTMLElement>("[data-drag-amount]")!.textContent = source.protected ? "Protégée" : money(source.economicAmount);
      dragImage.current.dataset.protected = String(source.protected);
      dragImage.current.querySelectorAll<HTMLElement>("[data-drag-icon]").forEach(node => { node.style.display = node.dataset.dragIcon === source.iconKey ? "inline-flex" : "none"; });
      event.dataTransfer.setDragImage(dragImage.current, 24, 28);
    }
  }
  function dragOperation(target: DropTarget): ComposerOperation | null {
    const source = grab.current;
    if (!source || source.protected) return null;
    if (target.kind === "TRASH") return source.removeOperation ?? null;
    if(source.presetKey&&target.kind!=='BOARD_ZONE')return null;
    if (!publishedDrop(shown, source.assetKey, target)) return null;
    return preparedDrop(source, target, dragIdentity.current.identity, dragIdentity.current.selectionId);
  }
  function over(target: DropTarget | null) {
    if (target && sameTarget(overRef.current, target)) return;
    overRef.current = target; setOverTarget(target);
    // A target highlight is presentation only. Finance starts on a semantic choice.
    clearHover();
  }
  function place(target: DropTarget) {
    const source = grab.current;
    if (source?.editorTargetRef && source.editorDropTarget && sameTarget(source.editorDropTarget, target)) {
      const asset = model.library.searchableAssets.find(a => a.assetKey === source.assetKey); endDrag(); if (asset) choose(asset); return;
    }
    const operation = dragOperation(target);
    if (!operation) { if (grab.current?.protected) animate("recoil", grab.current.sourceKey); endDrag(); return; }
    nextMotionTarget.current = target.contextOccurrenceId ?? (operation.kind === "DROP" ? operation.identity : null);
    endDrag();
    if (operation.kind === "DROP" && operation.assetKey.startsWith("template:") && target.kind === "BOARD_ZONE") {
      const asset = shown.library.searchableAssets.find(a => a.assetKey === operation.assetKey);
      if (asset) { choose(asset, target, undefined, operation.identity,source?.presetKey); return; }
    }
    stage(operation);
  }
  function equip(assetKey: string, target: DropTarget) {
    const source = shown.presentation.dragSources[assetKey];
    if (!source || !publishedDrop(shown, source.assetKey, target)) return;
    nextMotionTarget.current = target.contextOccurrenceId ?? null;
    stage(preparedDrop(source, target, crypto.randomUUID(), crypto.randomUUID()));
  }
  function compare(keep?: boolean) {
    if (relationSessionRef.current || busyRef.current || previewStatus !== "FRESH") return;
    clearHover(); endDrag();
    if (!comparison) { setComparison({ model: current.current, past: past.map(frame => frame.draft), future: future.map(frame => frame.draft), suggestions }); setPast([]); setFuture([]); setSuggestions(null); setBalanceOpen(false); setMessage("Comparaison : Annuler/Rétablir agit uniquement sur la variante. Rien n’est enregistré."); }
    else {
      const result = finishComparison(comparison, current.current, !!keep);
      install(result.model); setPast(result.past.map(draft => ({ draft, relations: [] }))); setFuture(result.future.map(draft => ({ draft, relations: [] }))); setSuggestions(result.suggestions);
      setComparison(null); setMessage(keep ? "Variante gardée dans le brouillon. Vous pourrez l’appliquer ensuite." : "Brouillon avant comparaison restauré exactement.");
    }
  }
  useEffect(() => {
    const key = "equipment-workshop";
    inlineEdits.registry.set(key, editor?.equipment && editor.raw ? {
      targetRef: editor.equipment.target.contextOccurrenceId ?? editor.cardKey ?? key,
      dimension: key, kind: "RAW", discard: () => setEditor(null), flush: () => {}
    } : null);
    return () => inlineEdits.registry.set(key, null);
  }, [inlineEdits.registry, editor?.raw, editor?.equipment, editor?.cardKey]);
  function prepareDialogFocus() {
    // A nested popover disappears when a modal opens. Restore to its visible root invoker.
    let origin = document.activeElement as HTMLElement | null;
    let container = origin?.closest<HTMLElement>("[popover]");
    while (container) {
      origin = document.querySelector<HTMLElement>(`button[aria-controls="${CSS.escape(container.id)}"]`);
      container = origin?.closest<HTMLElement>("[popover]");
    }
    document.querySelectorAll<HTMLElement>("[popover]:popover-open").forEach(node => { if (node.matches(":popover-open")) node.hidePopover(); });
    origin?.focus();
  }
  function choose(asset: ComposerAssetView, target: DropTarget = { kind: "BOARD_ZONE" }, selection?: ComponentSelectionV1, stableId?: string, presetKey?: ComposerPresetKey, componentLabel?: string, basketConcept?: BasketConcept) {
    if (editor && !inlineEdits.registry.guard(() => choose(asset, target, selection, stableId, presetKey, componentLabel, basketConcept))) return;
    clearHover();
    setProjectionOpen(false); setUnresolvedOpen(false);
    if (asset.kind === "SLOT_OPTION_ASSET" && asset.optionKind === "MOBILITY_INTENT") {
      const owner = shown.board.contexts.find(card => card.contextOccurrenceId === target.contextOccurrenceId && ["family-visit", "short-stay"].includes(card.templateKey));
      if (owner?.capabilityRefs.includes("PATCH_CONTEXT")) {
        editContext(owner); setEditor(current => current ? { ...current, familyMode: asset.optionKey } : current); return;
      }
    }
    if (selection?.kind === "COMPONENT") {
      const owner = shown.board.contexts.find(card => card.contextOccurrenceId === target.contextOccurrenceId);
      const stay = owner?.templateKey === "short-stay" ? owner : shown.board.contexts.find(card => card.contextOccurrenceId === owner?.parentContextOccurrenceId && card.templateKey === "short-stay");
      if (stay) { editContext(stay); return; }
    }
    if (selection?.kind === "COMPONENT") {
      const owner = shown.board.contexts.find(card => card.contextOccurrenceId === target.contextOccurrenceId);
      const parent = owner?.templateKey === "night-out" ? owner : shown.board.contexts.find(card => card.contextOccurrenceId === owner?.parentContextOccurrenceId && card.templateKey === "night-out"
        && card.sockets.find(socket => socket.slotKey === "before")?.currentItems.some(item => item.kind === "CHILD_CONTEXT" && item.childContextOccurrenceId === owner?.contextOccurrenceId));
      if (parent) { editContext(parent); return; }
    }
    if (["PLAN_CONTROL", "RESERVATION_CONTROL"].includes(asset.kind)) {
      const card = [...shown.board.baselineControls, ...shown.board.discretionaryControls, ...shown.board.savings].find(c => c.targetRef === asset.capabilityRef);
      if (card) setFocusedContext(card.targetRef);
      if (card?.capability?.actions.length && card.capability.flexibility !== "LOCKED") edit(card);
      return;
    }
    const beautyProduct = asset.assetKey === "option:beauty-restock:products:product" && target.kind === "CONTEXT_SOCKET"
      && target.slotKey === "products" && !!target.contextOccurrenceId
      && isBeautyProductContext(shown.board.contexts.find(card => card.contextOccurrenceId === target.contextOccurrenceId));
    if (beautyProduct) {
      if (!beautyProductEquipment(shown, localDraft.current, target.contextOccurrenceId!, selection)) {
        setErrorMessage("Ce produit a changé ou est protégé. Retrouvez la ligne depuis sa carte.");
        return;
      }
    }
    const capability = shown.dropCapabilities.find(d => d.sourceAssetKey === asset.assetKey && d.target.kind === target.kind && d.target.contextOccurrenceId === target.contextOccurrenceId && d.target.slotKey === target.slotKey);
    if (!capability || capability.resolution === "BLOCKED") { setSelected(asset.assetKey); setMessage(`Carte ${asset.label} sélectionnée. Choisissez un emplacement compatible sur le mois.`); return; }
    const values: Record<string, string> = componentLabel && !selection && asset.optionKind==="COMPONENT" ? {label:componentLabel} : {};
    if (selection?.kind === "COMPONENT" && selection.optionKey === asset.optionKey) Object.assign(values, { label: selection.label, quantity: selection.quantityPerPerson ?? selection.quantity,
      personCount: selection.pricedParticipantCount?.toString() ?? "", amount: selection.cost.kind === "MANUAL" ? selection.cost.unitAmount : "",
      unitBasis: selection.unitBasis ?? "", funding: selection.fundingAllocations?.some(part => part.source !== "BANK") ? "EXISTING"
        : selection.fundingAllocations?.length ? "BANK" : "", fundingAmount: selection.fundingAllocations?.[0]?.amount ?? "",
      binding: selection.binding?.mode ?? "AUTO", needOccurrenceId: selection.needOccurrenceId ?? "" });
    if (selection?.kind === "MOBILITY_INTENT") Object.assign(values, { origin: selection.origin?.kind === "TEXT" ? selection.origin.label : "", destination: selection.destination?.kind === "TEXT" ? selection.destination.label : "",
      ...(selection.origin?.kind === "TEXT" && selection.origin.googlePlaceId ? { originGooglePlaceId: selection.origin.googlePlaceId } : {}),
      ...(selection.destination?.kind === "TEXT" && selection.destination.googlePlaceId ? { destinationGooglePlaceId: selection.destination.googlePlaceId } : {}),
      amount: selection.optionKey === asset.optionKey && selection.pricing?.fare?.kind === "MANUAL" ? selection.pricing.fare.unitAmount : "",
      funding: selection.optionKey === asset.optionKey && selection.pricing?.fundingAllocations?.some(part => part.source !== "BANK") ? "EXISTING"
        : selection.optionKey === asset.optionKey && selection.pricing?.fundingAllocations?.length ? "BANK" : "",
      fundingAmount: selection.optionKey === asset.optionKey ? selection.pricing?.fundingAllocations?.[0]?.amount ?? "" : "",
      returnRequired: String(selection.returnRequired === true), targetIntentId: selection.optionKey === asset.optionKey ? selection.journey?.targetIntentId ?? "" : "",
      plannedTime: selection.plannedTime ?? "", returnTime: selection.returnTime ?? "", preference: selection.optionKey === asset.optionKey ? selection.pricing?.preference ?? "FASTEST" : "FASTEST",
      parkingMode: selection.optionKey === asset.optionKey && selection.pricing?.parking?.kind === "MANUAL" ? selection.pricing.parking.unitAmount === "0" || selection.pricing.parking.unitAmount === "0.00" ? "NO" : "YES" : "UNKNOWN",
      parkingAmount: selection.optionKey === asset.optionKey && selection.pricing?.parking?.kind === "MANUAL" ? selection.pricing.parking.unitAmount : "" });
    const identity = stableId ?? crypto.randomUUID(), selectionId = selection?.selectionId ?? crypto.randomUUID();
    if (asset.kind === "CONTEXT_ASSET" && target.kind === "BOARD_ZONE" && !selection) {
      const admitted = stage({ kind: "DROP", assetKey: asset.assetKey, target, values: {}, identity, selectionId,
        ...(presetKey ? { presetKey } : {}), ...(asset.templateKey === "purchase" ? { purchaseBasket: true } : {}) });
      if (admitted) {
        setFocusedContext(identity); setSelected(null); prepareDialogFocus();
        setReveal(previous => ({ targetRef: identity, sequence: (previous?.sequence ?? 0) + 1 }));
        setMessage(`« ${presetKey ? composerPreset(presetKey)!.label : asset.label} » ajouté. Vous pouvez le compléter à votre rythme.`);
         setEditor({ title: `Configurer ${presetKey ? composerPreset(presetKey)!.label : asset.label}`, side: true,
          cardKey: asset.assetKey,
          basketConcept,
          ...assetEditorTarget(asset.templateKey, identity, presetKey, true),
          fields: model.editors.find(e => e.assetKey === asset.assetKey)?.fields ?? [], values: {},
          operation: values => ({ kind: "EDIT_CONTEXT", contextOccurrenceId: identity, values }) });
        return;
      }
    }
    prepareDialogFocus();
    const knowledgeTemplate = ["restaurant", "fast-food", "delivery"].includes(asset.optionKey ?? "")
      ? asset.optionKey : asset.templateKey;
    // Preserve an existing Renewal link via values; a raw UUID is not a product picker.
    const equipmentFields = (model.editors.find(e => e.assetKey === asset.assetKey)?.fields ?? []).filter(field => field.key !== "needOccurrenceId");
    const equipmentSocket = shown.board.contexts.find(card => card.contextOccurrenceId === target.contextOccurrenceId)?.sockets.find(socket => socket.slotKey === target.slotKey);
    const productTitle = beautyProduct && selection?.kind === "COMPONENT" ? selection.label : asset.label;
    setEditor({ title: selection ? `Modifier ${productTitle}` : `Composer ${asset.label}`, side: asset.kind === "SLOT_OPTION_ASSET",
      ...(asset.kind === "SLOT_OPTION_ASSET" ? { equipment: { asset, target, selection, beautyProduct, repeating: equipmentSocket?.cardinality === "REPEATING" }, page: 0 } : {}),
      cardKey: asset.kind === "SLOT_OPTION_ASSET" && knowledgeTemplate ? `template:${knowledgeTemplate}` : asset.assetKey,
      fields: equipmentFields, values: { ...Object.fromEntries(equipmentFields.map(field => [field.key, field.initial ?? field.choices?.[0]?.value ?? ""])), ...values },
      operation: values => ({ kind: "DROP", assetKey: asset.assetKey, target, values, identity, selectionId }) });
  }
  function drop(target: DropTarget, key = selected ?? "") {
    clearHover();
    if (!key || busyRef.current) return;
    const asset = shown.library.searchableAssets.find(a => a.assetKey === key);
    if (asset && target.kind !== "TRASH") { choose(asset, target); return; }
    stage({ kind: "DROP", assetKey: key, target, values: {}, identity: crypto.randomUUID(), selectionId: crypto.randomUUID() });
  }
  function edit(card: ComposerCardView) {
    if (editor && !inlineEdits.registry.guard(() => edit(card))) return;
    setProjectionOpen(false); setUnresolvedOpen(false);
    clearHover();
    if (!card.capability?.actions.length || card.capability.flexibility === "LOCKED") return;
    prepareDialogFocus();
    setEditor({ title: `Ajuster ${card.label}`, side: card.kind !== "SAVINGS", compact: card.kind === "SAVINGS", cardKey: `control:${card.targetRef}`,
      fields: model.controlEditors.find(e => e.targetRef === card.targetRef)?.fields ?? [],
      values: Object.fromEntries(["amount", "count", "unitAmount"].map(key => [key, typeof card.value[key] === "string" ? card.value[key] as string : ""])),
      operation: values => ({ kind: "MUTATE", mutation: { kind: "SET_STATE", targetRef: card.targetRef, value: Object.fromEntries(model.controlEditors.find(e => e.targetRef === card.targetRef)!.fields.map(f => [f.key, values[f.key]])) } }) });
  }
  const closeDialog = () => { if (!busyRef.current) {
    if (editor && !inlineEdits.registry.guard(closeDialog)) return;
    const catalog = editor?.catalogContextId ? draftState.contexts.find(c => c.contextOccurrenceId === editor.catalogContextId) : undefined;
    const productContextId = editor?.equipment?.beautyProduct ? editor.equipment.target.contextOccurrenceId
      : catalog && isBeautyProductContext(catalog) ? catalog.contextOccurrenceId : undefined;
    const editedContext = editorOccurrenceId(editor);
    const parent = editedContext ? shown.board.contexts.find(card => card.contextOccurrenceId === editedContext)?.parentContextOccurrenceId : null;
    const returnContext = parent ?? livingBarId ?? productContextId ?? editedContext;
    setReturnedChild(null);
    setEditor(null); setProjectionOpen(false); setErrorMessage(null);
    if (returnContext) {
      if (parent) setFocusedContext(parent);
      // The Board can remount the intention inside a group or on another page.
      setReveal(previous=>({targetRef:returnContext,sequence:(previous?.sequence??0)+1}));
    }
  } };
  function editContext(card: ComposerContextCardView, barTarget?:BarTarget, catalogSelectionId?: string, guidedCatalogChoice?: GuidedCatalogChoice) {
    if (!editor?.equipment && editorOccurrenceId(editor) === card.contextOccurrenceId && !barTarget && !catalogSelectionId && !guidedCatalogChoice) return;
    if (editor && !inlineEdits.registry.guard(() => editContext(card,barTarget,catalogSelectionId,guidedCatalogChoice))) return;
    clearHover();
    setProjectionOpen(false); setUnresolvedOpen(false);
    setFocusedContext(card.contextOccurrenceId);
    prepareDialogFocus();
     setEditor({ title: `Modifier ${card.label}`, side: true, barTarget, barTargetRequest:(editor?.barTargetRequest??0)+1, catalogSelectionId, guidedCatalogChoice,
      cardKey: `template:${card.templateKey}`,
      ...assetEditorTarget(card.templateKey, card.contextOccurrenceId, presetForContext(card)?.presetKey),
      fields: model.editors.find(e => e.assetKey === `template:${card.templateKey}`)?.fields ?? [],
      values: Object.fromEntries(Object.entries(card.fields).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
      operation: values => ({ kind: "EDIT_CONTEXT", contextOccurrenceId: card.contextOccurrenceId, values }) });
  }
  function returnEquipmentSummary() {
    const equipment = editor?.equipment;
    const owner = shown.board.contexts.find(card => card.contextOccurrenceId === equipment?.target.contextOccurrenceId);
    if (owner) editContext(owner, undefined, equipment?.beautyProduct ? equipment.selection?.selectionId : undefined);
    else closeDialog();
  }
  function apply(confirmedDigest?: string) {
    if (reconstruction || relationSessionRef.current || inlineEdits.registry.count() || pendingApply || comparison || grab.current || editor || previewStatus !== "FRESH" || model.board.cockpit.applyReadiness === "BLOCKED"
      || semanticStateDigest(localDraft.current) !== model.board.draft.semanticStateDigest
      || draftTransport && (durable.status !== "SAVED" || !navigator.onLine || durable.snapshot?.baseStale)) return;
    if (model.board.cockpit.applyReadiness === "READY_WITH_WARNINGS" && confirmedDigest !== model.proof.expectedPreviewDigest) {
      const warnings = model.board.cockpit.diagnostics.filter(item => item.severity === "WARN").map(item => item.message ?? item.code);
      confirmationRequest.current({ message: `Appliquer ce mois malgré les avertissements ?\n\n${warnings.join("\n")}`, acceptLabel: "Appliquer avec ces avertissements", accept: () => stableApply(model.proof.expectedPreviewDigest) }); return;
    }
    const key = `${model.board.draft.semanticStateDigest}:${model.proof.expectedPreviewDigest}:${model.proof.expectedActiveRevisionId}`;
    if (applyAttempt.current?.key !== key) applyAttempt.current = { key, applyRequestId: crypto.randomUUID() };
    void run({ kind: "APPLY", command: { ...model.proof, applyRequestId: applyAttempt.current.applyRequestId } }, "none");
  }
  const stableApply = useCommittedEvent(apply);
  const applyDisabled = relationSession || !!inlineEdits.count || busy || !!pendingApply || !!editor || previewStatus !== "FRESH" || !!hoverModel || !!grabbed || !shown.board.draft.dirty || model.board.cockpit.applyReadiness === "BLOCKED"
    || !!draftTransport && (durable.status !== "SAVED" || !durable.online || !!durable.snapshot?.baseStale);
  const openProjectionDetails = () => {
    if (!inlineEdits.registry.guard(openProjectionDetails)) return;
    clearHover();
    if (!projectionOpen) setFinanceReturnId(editorOccurrenceId(editor) ?? null);
    setEditor(null); setUnresolvedOpen(false); setCompletenessFocus(false); setProjectionOpen(true);
  };
  const showUnresolved = () => { if (!inlineEdits.registry.guard(showUnresolved)) return; clearHover(); setEditor(null); setProjectionOpen(false); setUnresolvedOpen(value => !value); setCompletenessFocus(!unresolvedOpen); };
  const navigateDecision = (targetRef: string) => { setFocusedContext(targetRef); setReveal(previous => ({ targetRef, sequence: (previous?.sequence ?? 0) + 1 })); };
  const applyReason = relationSession ? "Organisation locale non sauvegardée : abandonnez-la explicitement avant de sauvegarder ou transformer le mois en Plan."
    : inlineEdits.count ? "Une saisie n’est pas validée ou un réglage attend confirmation. Validez ou annulez la saisie avant de transformer le mois en Plan."
    : busy ? "La prévisualisation serveur est en cours." : pendingApply ? "L’issue de la demande précédente doit être vérifiée avant toute nouvelle application."
    : draftTransport && (durable.status === "CONFLICT" || durable.snapshot?.baseStale)
    ? "Le brouillon ou son Plan de référence a changé. Vérifiez la version serveur avant de continuer."
    : draftTransport && durable.status === "ERROR"
    ? "L’enregistrement de vos choix reste à confirmer. Réessayez la sauvegarde."
    : draftTransport && (durable.status !== "SAVED" || !durable.online)
    ? "Attendez la sauvegarde confirmée du brouillon et une connexion active avant d’appliquer."
    : hoverModel || grabbed ? "Terminez le geste pour appliquer le mois."
    : editor ? "Terminez ou fermez le panneau de configuration avant d’appliquer le mois."
    : previewStatus === "FAILED" ? "La simulation a échoué. Le brouillon est conservé ; relancez la prévisualisation avant d’appliquer."
    : previewStatus === "STALE" ? "La projection est obsolète. Relancez la prévisualisation avant d’appliquer."
    : previewStatus === "BLOCKED" ? model.board.cockpit.diagnostics.some(diagnostic => diagnostic.code === "COMPONENT_FUNDING_SUM_INVALID")
      ? "Le financement déclaré ne correspond pas au coût du composant. Ajustez-le avant d’appliquer."
      : model.board.cockpit.diagnostics.some(diagnostic => diagnostic.code === "FINANCIAL_SCENARIO_UNRESOLVED")
        ? "Des sources du mois sont à compléter. Ouvrez les finances du mois pour voir les informations disponibles."
        : "Le contrôle du Plan signale des contraintes. Consultez le détail financier."
    : previewStatus !== "FRESH" ? "La projection du brouillon attend une simulation serveur fraîche."
    : !model.board.draft.dirty ? model.activeRevisionNumber ? "Le mois est déjà appliqué. Modifiez un élément pour créer une nouvelle révision." : `Composez un premier choix pour appliquer votre mois.${model.presentation.unresolvedCount ? ` ${model.presentation.unresolvedCount} éléments à préciser.` : ""}`
    : "La projection officielle détermine les contraintes à préciser avant l’application.";
  const saveIssue = !!draftTransport && !relationSession && ["ERROR", "CONFLICT", "OFFLINE"].includes(durable.status);
  const stableStart=useCommittedEvent(startDrag),stableEnd=useCommittedEvent(endDrag),stableOver=useCommittedEvent(over),stablePlace=useCommittedEvent(place),stableEquip=useCommittedEvent(equip);
  const stableCanTarget=useCommittedEvent((ref:string)=>assistantGrab.current?.targetRef===ref);
  const stableReject=useCommittedEvent(()=>animate("recoil",grab.current?.sourceKey??null));
  const stableOverAssistant=useCommittedEvent((ref:string|null)=>{if(ref===assistantOver.current)return;assistantOver.current=ref;clearHover();});
  const stablePlaceAssistant=useCommittedEvent((ref:string)=>{if(assistantGrab.current?.targetRef!==ref)return;const operation=assistantGrab.current.operation;nextMotionTarget.current=ref;endDrag();void run(operation);});
  const interactionView=useMemo(()=>({grabbed,overTarget,motion,motionTarget,completenessFocus,unresolvedRefs:model.presentation.unresolvedRefs,
    start:stableStart,end:stableEnd,over:stableOver,place:stablePlace,equip:stableEquip,canTarget:stableCanTarget,reject:stableReject,overAssistant:stableOverAssistant,placeAssistant:stablePlaceAssistant}),
    [grabbed,overTarget,motion,motionTarget,completenessFocus,model.presentation.unresolvedRefs,stableStart,stableEnd,stableOver,stablePlace,stableEquip,stableCanTarget,stableReject,stableOverAssistant,stablePlaceAssistant]);
  const stableChoose=useCommittedEvent(choose),stableEdit=useCommittedEvent(edit),stableEditContext=useCommittedEvent(editContext),stableDrop=useCommittedEvent(drop),stableHover=useCommittedEvent(hover);
  const stableRequest=useCommittedEvent((operation:ComposerOperation)=>stage(operation));
  const stablePresetChoose=useCommittedEvent((asset:ComposerAssetView,key:ComposerPresetKey,concept?:BasketConcept)=>choose(asset,{kind:"BOARD_ZONE"},undefined,undefined,key,undefined,concept));
  const stableLibraryChoose=useCommittedEvent((asset:ComposerAssetView)=>choose(asset));
  const stableLibraryDrag=useCommittedEvent((key:string|null)=>{clearHover();setSelected(key);});
  const retryPreview=useCommittedEvent(() => {
    if (!busyRef.current && !scheduler.current.pending()) schedulePreview(localDraft.current);
  });
  const stableDetails=useCommittedEvent(openProjectionDetails);
  const stableFocus=useCommittedEvent((id:string|null)=>{if((editor?.restaurantContextId||livingBarId)&&id!==(livingBarId??editor?.restaurantContextId)&&!inlineEdits.registry.guard(()=>stableFocus(id)))return;setFocusedContext(id);if((editor?.restaurantContextId||livingBarId)&&id!==(livingBarId??editor?.restaurantContextId))setEditor(null);});
  const stableRevealFocus=useCommittedEvent((id:string|null)=>{stableFocus(id);if(id)setReveal(previous=>({targetRef:id,sequence:(previous?.sequence??0)+1}));});
  const focusEquipment = useCommittedEvent((id: string, ready: () => void) => {
    const open = () => {
      setEditor(null);
      setFocusedContext(id);
      ready();
    };
    if (!editor || inlineEdits.registry.guard(open)) open();
  });
  const openCatalogContext=useCommittedEvent((id:string,focus?:string,articleLabel?:string)=>{
    if (busyRef.current) return;
    const card=shown.board.contexts.find(item=>item.contextOccurrenceId===id);
    if (card&&!card.readOnly&&isPurchaseBasket(card)&&focus?.startsWith("basket-item:")) {
      const selectionId=focus.slice("basket-item:".length);
      const context=draftState.contexts.find(context=>context.contextOccurrenceId===id);
      const selection=((context?.slotSelections.item?.items??[]) as readonly ComponentSelectionV1[]).find(item=>item.kind==="COMPONENT"&&item.selectionId===selectionId);
      const asset=shown.library.searchableAssets.find(asset=>asset.assetKey==="option:purchase:item:item");
      if(asset&&selection)editContext(card,undefined,undefined,{kind:"socket",asset,target:{kind:"CONTEXT_SOCKET",contextOccurrenceId:id,slotKey:"item"},selection});
      else stableLibraryOpen(id);
    }
    else if (card&&!card.readOnly&&focus?.startsWith("component:")&&presetForContext(card)?.presetKey==="bar-apero")
      editContext(card,focus as BarTarget);
    else if(card&&!card.readOnly&&articleLabel&&(card.templateKey==="purchase"||card.templateKey==="home-project"))
      editContext(card,undefined,undefined,{kind:"article",label:articleLabel});
    else stableLibraryOpen(id);
  });
  const editBoardContext = useCommittedEvent((card: ComposerContextCardView, selectionId?: string) => {
    if (selectionId) openCatalogContext(card.contextOccurrenceId, `basket-item:${selectionId}`);
    else stableEditContext(card);
  });
  const prepareCatalogBasketArticle=useCommittedEvent((id:string,concept:BasketConcept)=>{
    if(busyRef.current)return;
    const card=shown.board.contexts.find(item=>item.contextOccurrenceId===id);
    const context=catalogBasketArticleTarget(shown,id,concept);
    if(card&&context)editContext(card,undefined,undefined,{kind:"basket-article",contextId:id,concept,expectedContextDigest:plannerDigest(context)});
  });
  const chooseCatalogSocket=useCommittedEvent((asset:ComposerAssetView,target:DropTarget,selection?:ComponentSelectionV1,componentLabel?:string,concept?:BasketConcept)=>{
    if (busyRef.current) return;
    const card=shown.board.contexts.find(item=>item.contextOccurrenceId===target.contextOccurrenceId);
    if(card&&(presetForContext(card)?.presetKey==="cinema"||card.templateKey==="purchase"&&target.slotKey==="item"))
      editContext(card,undefined,undefined,{kind:"socket",asset,target,selection});
    else choose(asset,target,selection,undefined,undefined,componentLabel,concept);
  });
  const [returnedChild, setReturnedChild] = useState<{ parentId: string; childId: string } | null>(null);
  const focusAttachedChild = useCommittedEvent((operation: ComposerOperation, before: PlanSemanticStateV1, next: PlanSemanticStateV1) => {
    if (operation.kind !== "DROP" || operation.target.kind !== "CONTEXT_SOCKET" || !operation.assetKey.startsWith("template:")) return;
    const { contextOccurrenceId: parentId, slotKey } = operation.target;
    const childId = operation.identity;
    if (!parentId || !slotKey || editorOccurrenceId(editor) !== parentId
      || before.contexts.some(context => context.contextOccurrenceId === childId)) return;
    const parent = next.contexts.find(context => context.contextOccurrenceId === parentId);
    const selections = (parent?.slotSelections[slotKey]?.items ?? []) as readonly ComponentSelectionV1[];
    if (selections.some(item => item.kind === "CHILD_CONTEXT" && item.childContextOccurrenceId === childId)
      && next.contexts.some(context => context.contextOccurrenceId === childId && context.parentContextOccurrenceId === parentId))
      setReturnedChild({ parentId, childId });
  });
  const stableLibraryOpen=useCommittedEvent((id:string, childId?: string)=>{
    if(busyRef.current)return;
    const occurrence=libraryOccurrences(shown).find(row=>row.contextOccurrenceId===id);
    const card=shown.board.contexts.find(card=>card.contextOccurrenceId===id);
    if(!occurrence||!card)return;
    const editingId=editorOccurrenceId(editor);
    if(occurrence.action==="EDIT"&&editingId===id){
      const panel=editor?.restaurantContextId?document.querySelector<HTMLElement>("[data-restaurant-editor]"):dialog.current;
      (panel?.querySelector<HTMLElement>("input,select,textarea")??panel?.querySelector<HTMLElement>("button"))?.focus();
      return; // Keep the mounted editor and its unaccepted RAW values.
    }
    const origin=document.activeElement as HTMLElement|null;
    if(!inlineEdits.registry.guard(()=>{if(origin?.isConnected)origin.focus();stableLibraryOpen(id,childId);}))return;
    const returning = occurrence.action === "EDIT" && childId
      && shown.board.contexts.some(child => child.contextOccurrenceId === childId && child.parentContextOccurrenceId === id);
    setReturnedChild(returning ? { parentId: id, childId } : null);
    invoker.current=origin;
    setReveal(previous=>({targetRef:id,sequence:(previous?.sequence??0)+1}));
    if(occurrence.action==="EDIT"||isClothingPurchase(card)&&draftState.contexts.some(context=>context.contextOccurrenceId===id&&isClothingPurchase(context)))editContext(card);
    else {clearHover();setEditor(null);setProjectionOpen(false);setUnresolvedOpen(false);setFocusedContext(id);}
  });
  const stableOpenChild = useCommittedEvent((id: string, selectionId?: string) => {
    if (busyRef.current || !inlineEdits.registry.guard(() => stableOpenChild(id, selectionId))) return;
    const parentId = editorOccurrenceId(editor);
    const card = shown.board.contexts.find(candidate => candidate.contextOccurrenceId === id && candidate.parentContextOccurrenceId === parentId);
    if (!parentId || !card) return;
    setReturnedChild(null);
    if (card.readOnly || !card.capabilityRefs.includes("PATCH_CONTEXT") || draftState.preferences.anchors.includes(id)
      || draftState.preferences.flexibility[id] === "PRESERVE") {
      closeDialog();
      setFocusedContext(id);
      setReveal(previous => ({ targetRef: id, sequence: (previous?.sequence ?? 0) + 1 }));
    } else if (selectionId && isPurchaseBasket(card)) openCatalogContext(id, `basket-item:${selectionId}`);
    else editContext(card);
  });
  const stableBackToBoard = useCommittedEvent((id: string) => {
    if (!shown.board.contexts.some(card => card.contextOccurrenceId === id)) return;
    if (!inlineEdits.registry.guard(() => stableBackToBoard(id))) return;
    closeDialog();
    setFocusedContext(id);
    setReveal(previous => ({ targetRef: id, sequence: (previous?.sequence ?? 0) + 1 }));
  });
  const installStarter = useCommittedEvent(async (starter: ProjectStarter, choices: ProjectStarterChoices) => {
    if (busyRef.current || relationSessionRef.current || comparison || pendingApply
      || !availableProjectStarters(shown).includes(starter)) return;
    if (inlineEdits.registry.flushPending() || !inlineEdits.registry.guard(() => void installStarter(starter, choices))) return;
    const before = localDraft.current;
    const source = semanticStateDigest(before);
    const frame = frameNow();
    clearHover(); scheduler.current.cancel(); gate.current.invalidate();
    busyRef.current = true; setBusy(true);
    setErrorMessage(null); setMessage("Préparation des intentions du projet…"); setPreviewStatus("PENDING");
    try {
      const next = await evaluateProjectStarter(starter, visualDraftModel(current.current, before), transport,
        () => crypto.randomUUID(), () => gate.current.next(source).sequence, choices);
      if (source !== semanticStateDigest(localDraft.current) || !install(next.model)) {
        setPreviewStatus("STALE");
        setMessage("Le brouillon a changé. Rouvrez le modèle pour reprendre.");
        setErrorMessage("Le brouillon a changé. Rouvrez le modèle pour reprendre.");
        return;
      }
      setPast(previous => [...previous, frame]); setFuture([]);
      setProjectStarter(null);
      setEditor(null); setProjectionOpen(false); setUnresolvedOpen(false); setSuggestions(null); setBalanceOpen(false);
      setFocusedContext(next.parentId);
      setReveal(previous => ({ targetRef: next.parentId, sequence: (previous?.sequence ?? 0) + 1 }));
      setResumeContext(next.parentId);
      setPreviewStatus(next.model.board.cockpit.applyReadiness === "BLOCKED" ? "BLOCKED" : "FRESH");
      setMessage("Projet ajouté au brouillon. Vous pouvez préciser chaque intention.");
    } catch (error) {
      setPreviewStatus("STALE");
      const message = error instanceof Error ? error.message : "Modèle momentanément indisponible.";
      setMessage(`Le projet n’a pas été ajouté. ${message}`);
      setErrorMessage(message);
    } finally { busyRef.current = false; setBusy(false); }
  });
  const prepareProject = useCommittedEvent((starter: ProjectStarter) => {
    if (busyRef.current || relationSessionRef.current || comparison || pendingApply) return;
    if (!inlineEdits.registry.guard(() => prepareProject(starter))) return;
    if (availableProjectStarters(shown).includes(starter)) { setErrorMessage(null); setProjectStarter(starter); }
  });
  const intentionNavigation = useMemo(() => {
    const occurrences = libraryOccurrences(shown);
    const available = new Set(occurrences.map(row => row.contextOccurrenceId));
    const parents = new Map(shown.board.contexts.flatMap(card => card.parentContextOccurrenceId && available.has(card.parentContextOccurrenceId)
      ? [[card.contextOccurrenceId, card.parentContextOccurrenceId] as const] : []));
    return { entries: intentionNavigationEntries(shown.board.contexts.filter(card => available.has(card.contextOccurrenceId))),
      parents, open: stableLibraryOpen, returnToProject: stableLibraryOpen, returnedChild, back: stableBackToBoard, busy };
  }, [shown, stableLibraryOpen, stableBackToBoard, returnedChild, busy]);
  const navigationScope = rootRelationAccess?.scopeKey;
  const [navigationRestored, setNavigationRestored] = useState(false);
  const [resumeContext, setResumeContext] = useState<string | null>(null);
  useEffect(() => {
    const active = initialDrafts?.active;
    if (navigationScope && active && !recovered && !initialDrafts?.baseStale
      && active.digest === initialModel.board.draft.semanticStateDigest) {
      const available = new Set(libraryOccurrences(initialModel).map(row => row.contextOccurrenceId));
      const id = readDraftNavigation(navigationScope, active, available);
      if (id) {
        setFocusedContext(id);
        setResumeContext(id);
        setReveal({ targetRef: id, sequence: 1 });
      }
    }
    setNavigationRestored(true);
  }, [initialDrafts, initialModel, navigationScope, recovered]);
  const activeDraft = durable.snapshot?.active;
  const draftNavigationId = currentEditorId ?? focusedContext;
  const draftNavigationAdmitted = intentionNavigation.entries.some(entry => entry.id === draftNavigationId);
  useEffect(() => {
    if (!navigationScope || !navigationRestored || relationSession || comparison || durable.snapshot?.baseStale) return;
    if (durable.status === "CLEAN") rememberDraftNavigation(navigationScope, null);
    if (durable.status !== "SAVED" || durable.unsaved || !activeDraft
      || activeDraft.digest !== shown.board.draft.semanticStateDigest) return;
    rememberDraftNavigation(navigationScope, draftNavigationId && draftNavigationAdmitted
      ? { draftId: activeDraft.draftId, digest: activeDraft.digest, contextId: draftNavigationId } : null);
  }, [navigationScope, navigationRestored, relationSession, comparison, durable.snapshot?.baseStale, durable.status,
    durable.unsaved, activeDraft, shown.board.draft.semanticStateDigest, draftNavigationId, draftNavigationAdmitted]);
  const resumableContext = resumeContext === focusedContext && !currentEditorId && !relationSession && !comparison
    ? intentionNavigation.entries.find(entry => entry.id === resumeContext) : undefined;
  const resumedCard = shown.board.contexts.find(card => card.contextOccurrenceId === resumableContext?.id);
  const financeReturn = intentionNavigation.entries.find(entry => entry.id === financeReturnId);
  const savedDigest = durable.status === "SAVED" && !durable.unsaved && !durable.snapshot?.baseStale
    ? activeDraft?.digest : undefined;
  const temporary = !!comparison || relationSession;
  const contextProgress = useMemo(() => composerContextProgress(shown, previewStatus, savedDigest, temporary),
    [shown, previewStatus, savedDigest, temporary]);
  // Accepted context changes (also Undo/Redo and child edits) replace workshop buffers.
  // Preview responses with the same semantic content leave RAW inputs untouched.
  const workshopKey = (id: string) => canonicalPlannerJson(draftState.contexts.filter(context => context.contextOccurrenceId === id || context.parentContextOccurrenceId === id));
  const stageWorkshop = (operation: ComposerOperation) => {
    const admitted = stage(operation);
    if (admitted) setEditor(current => current ? { ...current, familyMode: undefined } : current);
    return admitted;
  };
  const editorKnowledge = editor?.cardKey ? <CardKnowledgePanel knowledge={model.cardKnowledge[editor.cardKey]} onPrefill={(field, value) => {
          if (editor.equipment) setEditor(current => current ? { ...current, values: { ...current.values, [field]: value }, raw: true } : current);
          else { const input = dialog.current?.querySelector<HTMLInputElement>(`input[name="${field}"]`); if (input) { input.value = value; input.focus(); } }
        }} /> : null;
  function leaveJulyEditor(navigate: () => void) {
    const blocked = changeMonth(navigate, true);
    if (blocked) setMessage(blocked);
  }
  const openInitialEditCard = useCommittedEvent((id: string) => {
    const card = shown.board.contexts.find(item => item.contextOccurrenceId === id);
    if (!card) {
      setMessage("Cette carte n’est plus dans le brouillon.");
      return;
    }
    navigateDecision(id);
    editBoardContext(card);
  });
  const offeredExtra = forecastExtra && (forecastExtra.kind !== dismissedExtra?.kind || forecastExtra.amount !== dismissedExtra.amount) ? forecastExtra : undefined;
  function dismissForecastExtra() {
    if (!offeredExtra) return;
    setDismissedExtra(offeredExtra);
    setExtraError(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("extra");
    url.searchParams.delete("montant");
    url.searchParams.delete("date");
    window.history.replaceState(null, "", url);
  }

  function acceptForecastExtra() {
    if (!offeredExtra || busyRef.current || relationSessionRef.current || comparison || pendingApply) return;
    if (!inlineEdits.registry.guard(acceptForecastExtra)) return;
    const identity = crypto.randomUUID();
    try {
      const next = stageForecastPurchase(current.current, localDraft.current, identity, crypto.randomUUID(),
        forecastExtraLabels[offeredExtra.kind], offeredExtra.amount, offeredExtra.date);
      if (next && stage({ kind: "READ" }, "push", next)) {
        setFocusedContext(identity);
        setReveal(previous => ({ targetRef: identity, sequence: (previous?.sequence ?? 0) + 1 }));
        dismissForecastExtra();
        return;
      }
    } catch {
      // The untouched draft stays authoritative when a proposed card cannot be admitted.
    }
    setExtraError(true);
  }

  const [dismissedReport, setDismissedReport] = useState(false);
  const reportCard = shown.board.contexts.find(card => card.contextOccurrenceId === forecastReport?.id);
  const offeredReport = !dismissedReport && forecastReport;
  const reportMonth = forecastReport?.date.slice(0, 7);
  const targetMonth = model.semanticState.targetMonth;
  const canStageReport = !!reportCard && !reportCard.readOnly && reportCard.capabilityRefs.includes("PATCH_CONTEXT")
    && !reportCard.childContextOccurrenceIds.length && reportMonth === targetMonth
    && model.editors.find(editor => editor.assetKey === "template:" + reportCard.templateKey)?.fields.some(field => field.key === "plannedDate");

  function dismissForecastReport() {
    setDismissedReport(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("date-proposee");
    url.searchParams.delete("carte");
    window.history.replaceState(null, "", url);
  }

  const openedEditCard = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialEditCard || openedEditCard.current === initialEditCard) return;
    openedEditCard.current = initialEditCard;
    openInitialEditCard(initialEditCard);
  }, [initialEditCard, openInitialEditCard]);
  return <JulyPilotCardStatuses.Provider value={julyStatuses}><ReconstructedCards.Provider value={reconstructedCards}><PersonalizationProvider><ProjectCompletionPreference.Provider value={projectSuggestionPreference}><BudgetPreviewStatus.Provider value={previewStatus}><ContextProgress.Provider value={contextProgress}><OpenMonthlyFinances.Provider value={stableDetails}><WorkshopNavigationContext.Provider value={intentionNavigation}><WorkshopConfirmationProvider requestRef={confirmationRequest}><WorkshopChoicesProvider><InlineEditContext.Provider value={inlineEdits.registry}><ComposerInteractionContext.Provider value={interactionView}>
  <CatalogDiscoveryProvider model={shown} busy={busy} openContext={openCatalogContext} revealControl={stableRevealFocus} choose={chooseCatalogSocket} choosePreset={stablePresetChoose}
    prepareBasketArticle={prepareCatalogBasketArticle}><CommerceLibraryProvider model={shown}>
  <div className={styles.workspace} data-composer data-reconstruction-mode={reconstruction ? "edit" : undefined} data-root-session={relationSession} data-root-count={relations.length} data-root-digest={relationSession ? composerLocalFrameDigest({ draft: draftState, relations }) : undefined} data-digest={shown.board.draft.semanticStateDigest} data-snap-preview-digest={snapshotMetrics?model.proof.expectedPreviewDigest:undefined} data-preview-state={previewStatus} data-save-state={relationSession ? "MEMORY" : durable.status} data-world-version={worldVersion} data-exploratory-digest={hoverModel?.board.draft.semanticStateDigest} data-dragging={!!grabbed} data-comparing={!!comparison} data-motion={motion} data-revision={model.activeRevisionNumber} aria-busy={busy}
    onClickCapture={event=>{
      if(!livingBarId||!(event.target instanceof Element)||event.target.closest('[data-bar-living-card],[data-bar-dock],[data-commerce-dock],[data-bar-place-suggestions],[data-catalog-open],[popover],dialog'))return;
      // Capture the click across the whole Composer, including the Library.
      // A RAW refusal also stops the clicked control's action, not only closing.
      if(!inlineEdits.registry.guard(closeDialog)){event.preventDefault();event.stopPropagation();return;}
      closeDialog();
    }}
    onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&livingBarId&&!document.querySelector('dialog[open],[popover]:popover-open')){event.preventDefault();closeDialog();}}}
    onDragOverCapture={e => { if (grab.current && e.target instanceof Element && !e.target.closest("[data-board-drop],[data-trash]")) { over(null); if (assistantOver.current) { assistantOver.current = null; clearHover(); } } }}>
    {reconstruction && <h1 className="sr-only">Édition · {monthLabel(reconstruction.month)}</h1>}
    <AppToolbarContent inline={!reconstruction} className={reconstruction ? styles.compactToolbar : styles.workspaceHeader}>
      {displayedReconstruction && <RealizedFinancialTotals board={displayedReconstruction} pilot={!!julyPilot} />}
      <div className={reconstruction ? undefined : styles.headerIdentity}>
      {!reconstruction && <><a href={`/mois-a-venir?month=${model.semanticState.targetMonth}&control=center`} className={styles.backLink}><ArrowLeft size={14} /> Centre de contrôle</a>
        <h1>Composer <span>· {monthLabel(model.semanticState.targetMonth)}</span></h1></>}
      <div className={styles.headerMeta}>{comparison && <span className={styles.variantMarker} data-variant-marker>VARIANTE</span>}<ComposerSaveStatus status={durable.status} durable={!!draftTransport} suspended={relationSession} raw={!!inlineEdits.count} />
        {!reconstruction && <span data-object-count>{shown.presentation.elementCount} éléments · <button className={styles.completenessToggle} data-completeness-toggle aria-label={previewStatus !== "FRESH" && previewStatus !== "BLOCKED" ? "Précisions en cours de calcul" : undefined} aria-pressed={unresolvedOpen} aria-controls={unresolvedOpen ? "composer-finances-title" : undefined} disabled={!model.presentation.unresolvedCount || previewStatus !== "FRESH" && previewStatus !== "BLOCKED"} onClick={showUnresolved}>{previewStatus !== "FRESH" && previewStatus !== "BLOCKED" ? "Calcul…" : `${model.presentation.unresolvedCount} à préciser`}</button></span>}
        {model.activeRevisionNumber > 0 && <small data-official-revision>Plan · révision {model.activeRevisionNumber}</small>}
        {!relationSession && previewStatus === "FRESH" && model.board.cockpit.projectionCompleteness === "COMPLETE" && model.board.cockpit.applyReadiness === "READY" && <span data-plan-ready>Plan prêt ✓</span>}</div></div>
      {!reconstruction && <div className={styles.hudContainer} data-compare-header>{comparison && <div className={styles.compareCurrent}><span>Actuel</span><strong>{money(comparison.model.board.cockpit.plan.economicMonthEndRemainder)}</strong></div>}
      <ComposerCockpit projection={(hoverModel ?? model).board.cockpit} goalMargin={(hoverModel ?? model).presentation.goalMargin} temporary={!!hoverModel} pending={hoverPending || previewStatus === "PENDING"} stale={previewStatus !== "FRESH" && previewStatus !== "BLOCKED"} staleLabel={previewStatus === "FAILED" ? "Projection indisponible après un échec de simulation" : previewStatus === "STALE" ? "Projection obsolète" : undefined}
        canonicalRemainder={model.board.cockpit.plan.economicMonthEndRemainder} interactionImpact={interactionImpact} variant={!!comparison} details={openProjectionDetails}
        retry={previewStatus === "FAILED" && !busy ? retryPreview : undefined} /></div>}
      <div className={styles.toolbar}>
        {returnHref && <a className={styles.secondary} href={returnHref}>Revenir à la fiche Prévisions</a>}
        {!reconstruction && previewStatus === "FRESH" && Object.entries((hoverModel ?? model).goals ?? {}).flatMap(([key, goal]) =>
          key !== "end" && goal?.target != null ? [<a key={key} href={forecastFocusHref(targetMonth, { row: key === "household-restaurants" ? "leisure" : key })}
            className={styles.secondary} data-composer-goal={key} aria-label={monthGoalPosts[key as keyof typeof monthGoalPosts]}>
            {monthGoalPosts[key as keyof typeof monthGoalPosts]} <MonthGoalBadge goal={goal} showProjected />
          </a>] : [])}
        {offeredReport && <div className={styles.forecastExtra} data-forecast-report>
          <span><strong>{offeredReport.label}</strong> · Report proposé au {plannedDayLabel(offeredReport.date)} {offeredReport.date.slice(0, 4)}</span>
          {offeredReport.externalId ? <a className={styles.secondary}
            href={"/mois-a-venir?" + new URLSearchParams({ month: targetMonth, report: offeredReport.externalId, "date-proposee": offeredReport.date })}>Vérifier et confirmer la date</a>
            : canStageReport ? <button className={styles.secondary} type="button" disabled={busy || !!comparison || !!pendingApply || relationSession} onClick={() => {
              if (stage({ kind: "EDIT_CONTEXT", contextOccurrenceId: offeredReport.id, values: { plannedDate: offeredReport.date } }))
                dismissForecastReport();
            }}>Reporter dans le brouillon</button>
            : reportCard && <button className={styles.secondary} type="button" onClick={() => openInitialEditCard(offeredReport.id)}>Ouvrir la carte</button>}
          {!offeredReport.externalId && reportMonth !== targetMonth && <span>Changement de mois à reprendre manuellement.</span>}
          <button className={styles.textButton} type="button" onClick={dismissForecastReport}>Écarter la proposition</button>
        </div>}
        {offeredExtra && <div className={styles.forecastExtra} data-forecast-extra>
          <span><strong>{forecastExtraLabels[offeredExtra.kind]}</strong> · {money(offeredExtra.amount)}{offeredExtra.date && <> · <time dateTime={offeredExtra.date}>{offeredExtra.date.split("-").reverse().join("/")}</time></>}</span>
          <button className={styles.secondary} type="button" disabled={busy || !!comparison || !!pendingApply || relationSession}
            onClick={acceptForecastExtra}>Ajouter au brouillon</button>
          <button className={styles.textButton} type="button" onClick={dismissForecastExtra}>Ignorer</button>
          {extraError && <span role="alert">Impossible d’ajouter cet achat au brouillon. Réessayez.</span>}
        </div>}
        {resumableContext && <button type="button" className={styles.financialLink} disabled={busy} onClick={() => {
          setResumeContext(null); stableLibraryOpen(resumableContext.id);
        }}>{resumedCard && isComposerProject(resumedCard) ? "Ouvrir le projet" : "Reprendre l’intention"}</button>}
        <div ref={historyTools} className={styles.historyTools}>
        <button data-history-action="undo" className={styles.historyButton} title="Annuler (Ctrl/Cmd+Z)" aria-label="Annuler la dernière modification du brouillon" disabled={busy || !past.length} onClick={() => stage({ kind: "READ" }, "undo", past.at(-1))}><Undo2 size={17} /></button>
        <button data-history-action="redo" className={styles.historyButton} title="Rétablir (Ctrl/Cmd+Shift+Z)" aria-label="Rétablir la modification du brouillon" disabled={busy || !future.length} onClick={() => stage({ kind: "READ" }, "redo", future.at(-1))}><Redo2 size={17} /></button></div>
        {comparison ? <div className={styles.compareActions}><button data-compare-keep className={styles.secondary} disabled={busy} onClick={() => compare(true)}>Garder cette variante</button><button data-compare-exit className={styles.textButton} disabled={busy} onClick={() => compare(false)}>Quitter la comparaison</button></div>
          : !reconstruction && <><div className={styles.applyControl} tabIndex={applyDisabled ? 0 : undefined} aria-label={applyDisabled ? applyReason : undefined} data-apply-control data-unavailable={applyDisabled}>
              <button className={styles.primary} data-apply disabled={applyDisabled} aria-describedby={applyDisabled ? "apply-disabled-reason" : undefined} onClick={() => apply()}>{busy ? "Validation…" : "Transformer en Plan"}</button>
              {applyDisabled && <div className={styles.applyReason} role="group" aria-label="Application indisponible" data-apply-reason><p id="apply-disabled-reason">{applyReason}</p>
                {previewStatus === "BLOCKED" && <button type="button" onClick={openProjectionDetails}>Voir les finances du mois</button>}
                {!!model.presentation.unresolvedCount && <button data-show-unresolved onClick={showUnresolved}>Afficher les éléments</button>}</div>}
            </div></>}
        <AtomicPopover utility label="Options du mois" state="ACTIONS" focus={() => {}} icon={<><MoreHorizontal size={17} /><span>Options</span></>}>{close => <div className={styles.popoverActions} data-workshop-options>
          {reconstruction && <button type="button" data-july-import-trips disabled={busy || importingTrips || Boolean(relationSession)}
            onClick={() => { close(); void importJulyTrips(); }}>Ajouter les trajets documentés</button>}
          {rootRelationsAvailable && <button data-root-organize disabled={busy || !!pendingApply || !!comparison || !relationSession && (!durable.snapshot?.active || durable.status === "SAVING" || !!durable.snapshot?.baseStale)} onClick={() => { close(); openRelations(); }}>Organiser une sortie</button>}
          {!reconstruction && !comparison && <button data-compare disabled={relationSession || busy || previewStatus !== "FRESH"} onClick={() => { close(); compare(); }}><ArrowLeftRight size={14} /> Comparer temporairement</button>}
          <button data-preview disabled={busy} onClick={() => { close(); void run({ kind: "READ" }, "none"); }}>{previewStatus === "FAILED" || previewStatus === "STALE" ? "Réessayer la simulation" : "Relancer la simulation"}</button>
          {!reconstruction && <button data-balance disabled={busy} onClick={() => { close(); clearHover(); setBalanceOpen(v => !v); if (!balanceOpen) void run({ kind: "SUGGESTIONS" }, "none"); }}>Suggestions pour mon mois</button>}
          <MonthReuse model={shown} adopt={mutations => {
            let next = localDraft.current;
            for (const mutation of mutations) { const admitted = stageLocalDecision(current.current, next, { kind: "MUTATE", mutation }); if (!admitted) return; next = admitted; }
            stage({ kind: "READ" }, "push", next);
          }} />
          {!reconstruction && <button data-financial-menu onClick={() => { close(); openProjectionDetails(); }}>Les finances du mois</button>}
        {draftTransport && !relationSession && <div className={styles.durableActions}>
          {durable.snapshot?.active && <><button data-draft-abandon onClick={() => { close(); archiveDraft(true); }}>Abandonner mes essais</button>
            <button data-draft-restart onClick={() => { close(); archiveDraft(false); }}>{reconstruction ? "Repartir des cartes de juillet" : "Repartir du Plan actif"}</button></>}
          {!!durable.snapshot?.archives.length && <details data-draft-archives><summary>Brouillons archivés ({durable.snapshot.archives.length})</summary>
            {durable.snapshot.archives.map(draft => <div key={draft.draftId}><span>{new Date(draft.lastSavedAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</span>
              <button disabled={!!durable.snapshot?.active} title={durable.snapshot?.active ? "Archivez d’abord le brouillon actif ; aucune archive ne l’écrase." : undefined} onClick={() => { close(); restoreDraft(draft); }}>Restaurer</button></div>)}</details>}
        </div>}</div>}</AtomicPopover>
        {previewStatus === "FAILED" && savedReloadSafe && <button data-reload-saved-preview onClick={reloadSavedComposer}>
          Recharger avec mon brouillon sauvegardé</button>}
      </div>
      {reconstruction && <JulyEditorNavigation busy={busy} leave={leaveJulyEditor} />}
      {!reconstruction && forecastWindowMonths.includes(model.semanticState.targetMonth) && <a className={styles.reconstructionLink}
        href={composerCalendarHref(model.semanticState.targetMonth)}>Calendrier</a>}
    </AppToolbarContent>
    {tripStatus && <p className={styles.draftRecovery} role="status" data-july-trip-status>{tripStatus}</p>}
    {saveIssue && <section className={styles.draftRecovery} aria-label="Récupération du brouillon">
      <p data-save-message role="status">{durable.message}</p>
      {durable.status === "CONFLICT" ? <>
        <button type="button" data-save-refresh className={styles.financialLink} disabled={!durable.online} onClick={() => void durable.refresh()}>Relire la version serveur</button>
        <button type="button" data-save-load-server className={styles.financialLink} disabled={!durable.online}
          onClick={() => setDraftConfirmation({ kind: "LOAD_SERVER" })}>Charger la version sauvegardée…</button>
      </> : <button type="button" data-save-retry className={styles.financialLink} disabled={!durable.online} onClick={durable.retry}>Réessayer la sauvegarde</button>}
    </section>}
    {relationSession && rootRelationsAvailable && <div className={relationStyles.notice} data-root-local-notice role="status">Organisation locale non sauvegardée · {relations.length} sortie(s). Sauvegarde et Apply suspendus. <button disabled={busy} onClick={openRelations}>Organiser une sortie</button> <button disabled={busy} onClick={discardRelations}>Abandonner l’organisation locale</button></div>}
    {relationSession && !rootRelationsAvailable && <div className={relationStyles.notice} data-root-revoked-notice role="status">Organisation de sorties indisponible. Vos essais locaux sont conservés ; sauvegarde et Apply restent suspendus jusqu’à l’abandon explicite de cette organisation. <button disabled={busy} onClick={discardRelations}>Abandonner l’organisation locale</button></div>}
    {rootWorkspacePending && !relationSession && <div className={relationStyles.notice} data-root-financial-pending role="status">Organisation abandonnée ; décisions financières conservées. Attendez leur sauvegarde confirmée avant de quitter. La mémoire de cet onglet reste temporaire.</div>}
    {relationOpen && rootRelationsAvailable && <RootRelationCommands model={shown} relations={relations} capabilities={relationCaps} busy={busy} error={errorMessage}
      command={(mutation, focusId) => admitRelation(mutation, undefined, "push", focusId)} close={() => setRelationOpen(false)} abandon={discardRelations}
      undo={() => stage({ kind: "READ" }, "undo", past.at(-1))} redo={() => stage({ kind: "READ" }, "redo", future.at(-1))} canUndo={!!past.length} canRedo={!!future.length} />}
    <div className={styles.columns} data-workshop-columns data-bar-living-open={!!livingBarId} data-night-workshop-open={!!(editor?.nightContextId || editor?.familyContextId || editor?.stayContextId || editor?.giftContextId || editor?.catalogContextId || editor?.equipment)} data-inspector-open={projectionOpen || unresolvedOpen}><ComposerLibrary model={shown} busy={busy} selected={selected} choose={stableLibraryChoose} choosePreset={stablePresetChoose} drag={stableLibraryDrag}
      prepareProject={!relationSession && !comparison && !pendingApply ? prepareProject : undefined} />
      {livingBarId && barHost && createPortal(BarLivingEditor ? <BarLivingEditor key={livingBarId} initialTarget={editor?.barTarget} targetRequest={editor?.barTargetRequest}
          initialBarView={barViews.current.get(`${draftState.targetMonth}:${livingBarId}`)} onViewChange={rememberCurrentBarView}
          context={draftState.contexts.find(c=>c.contextOccurrenceId===livingBarId)!} semanticState={draftState} householdPersons={model.householdPersons}
          model={shown} card={shown.board.contexts.find(c=>c.contextOccurrenceId===livingBarId)} fresh={previewStatus==="FRESH"} previewPending={previewStatus==="PENDING"||previewStatus==="STALE"} saveStatus={!relationSession&&draftTransport?durable.status:"MEMORY"}
          dockHost={nightDockHost} busy={busy || draftState.preferences.anchors.includes(livingBarId) || draftState.preferences.flexibility[livingBarId]==="PRESERVE"} creating={editor?.nightCreating} admission={editor?.nightAdmission??0} serverError={errorMessage}
          onSave={stage} onCancel={closeDialog} onOpenChild={id=>{const child=shown.board.contexts.find(c=>c.contextOccurrenceId===id);if(child)editContext(child);}} />
          : <section role={editorLoadError?"alert":"status"}><p>{editorLoadError?"L’atelier n’a pas pu être chargé. Votre brouillon est conservé.":"Ouverture de la carte…"}</p>{editorLoadError&&<button type="button" onClick={()=>setEditorLoadRetry(n=>n+1)}>Réessayer</button>}</section>,barHost.node,livingBarId)}
      <ComposerBoard livingBar={livingBarId ? {id:livingBarId,removingId:removingBarId,open:stableEditContext,close:closeDialog,content:<BarLivingMount host={barHost}/>} : {removingId:removingBarId,open:stableEditContext,close:closeDialog}} model={shown} busy={busy} selected={selected} focused={editor?.nightContextId ?? editor?.stayContextId ?? focusedContext} focus={stableFocus} focusEquipment={focusEquipment} edit={stableEdit} editContext={editBoardContext} choose={stableChoose} drag={setSelected} drop={stableDrop} request={stableRequest} hover={stableHover}
        details={stableDetails} reveal={reveal} reconstructedCards={reconstructedCards}
         contextGuide={editor?.nightContextId || editor?.familyContextId || editor?.stayContextId || editor?.giftContextId || editor?.catalogContextId || editor?.equipment?.asset.optionKind === "COMPONENT" ? <div ref={setNightDockHost} data-night-dock-host /> : editor?.restaurantContextId && focusedContext === editor.restaurantContextId && RestaurantEditor
          && draftState.contexts.some(c => c.contextOccurrenceId === editor.restaurantContextId)
          && shown.board.contexts.some(c => c.contextOccurrenceId === editor.restaurantContextId)
          ? <RestaurantEditor key={editor.restaurantContextId} context={draftState.contexts.find(c => c.contextOccurrenceId === editor.restaurantContextId)!}
            card={shown.board.contexts.find(c => c.contextOccurrenceId === editor.restaurantContextId)!} model={shown}
            creating={!!editor.restaurantCreating} busy={busy} decide={stage} close={closeDialog}
            catalogChoice={editor.guidedCatalogChoice}
            initialConcept={editor.basketConcept}
            dismissedSuggestions={dismissedSuggestions[editor.restaurantContextId]}
            updateSuggestionDismissal={updateSuggestionDismissal} />
           : editor?.restaurantContextId ? <section className={styles.contextPalette} role="status"><p>{editorLoadError ? "L’éditeur n’a pas pu être chargé. Le brouillon est conservé." : "Ouverture de la carte…"}</p>
            {editorLoadError && <button type="button" onClick={() => setEditorLoadRetry(n => n + 1)}>Réessayer l’éditeur</button>}<button type="button" onClick={closeDialog}>Retour au Board</button></section>
          : undefined} />
      {(projectionOpen || unresolvedOpen) && <ComposerFinancialInspector model={shown} mode={unresolvedOpen ? "UNRESOLVED" : "FINANCE"} stale={previewStatus !== "FRESH" && previewStatus !== "BLOCKED"} focused={focusedContext}
        busy={busy || !!comparison || !!relationSession || durable.status === "CONFLICT"} decide={stage}
        returnTo={financeReturn ? { label: financeReturn.label, open: () => stableLibraryOpen(financeReturn.id) } : undefined}
        retry={!busy && previewStatus !== "PENDING" && !comparison && !relationSession ? retryPreview : undefined}
        focus={navigateDecision} close={() => { setProjectionOpen(false); setUnresolvedOpen(false); setCompletenessFocus(false); }} />}</div>
    {balanceOpen && (!suggestions || suggestions.candidates.length > 0) && <section className={styles.suggestionHand} data-suggestion-hand aria-label="Pistes pour votre mois"><header><span><Sparkles size={14} /> Quelques façons de retrouver de la marge</span><button className={styles.iconButton} aria-label="Fermer les suggestions" onClick={() => setBalanceOpen(false)}><X size={16} /></button></header>
      {suggestions ? <BalanceLayer suggestions={suggestions} busy={busy} accept={candidateId => void run({ kind: "ACCEPT", candidateSetDigest: suggestions.candidateSetDigest, candidateId })} /> : <p role="status">Le serveur resimule les pistes…</p>}</section>}
    <div ref={dragImage} className={styles.dragPreview} data-drag-preview data-protected={grabbed?.protected} aria-hidden="true">{[...new Set(Object.values(shown.presentation.dragSources).map(s => s.iconKey))].map(key => <span key={key} data-drag-icon={key} style={{ display: grabbed?.iconKey === key ? "inline-flex" : "none" }}><PlannerIcon iconKey={key} scale="SATELLITE" /></span>)}<span><b data-drag-label>{grabbed?.label}</b><small data-drag-amount>{grabbed?.protected ? <><LockKeyhole size={11} /> Protégée</> : money(grabbed?.economicAmount ?? null)}</small></span></div>
    <div className={styles.statusBar} role="status" aria-live="polite">{message}
      {applyReceipt && <span data-apply-receipt data-revision-id={applyReceipt.planRevisionId}> · Preuve de révision {applyReceipt.revisionNumber} ({applyReceipt.headStatus === "ACTIVE" ? "active" : applyReceipt.headStatus === "SUPERSEDED" ? "remplacée" : "état actif à relire"})</span>}
      {pendingApply && <button data-check-apply disabled={busy} onClick={() => void checkApply(pendingApply)}>Vérifier l’application</button>}
      {pendingApply?.checkedAbsent && semanticStateDigest(draftState) === semanticStateDigest(pendingApply.draft)
        && <button data-retry-same-apply disabled={busy || !!draftTransport && (durable.status !== "SAVED" || !durable.online || !!durable.snapshot?.baseStale)}
          onClick={() => void run({ kind: "APPLY", command: pendingApply.command }, "none", pendingApply.draft)}>
          Relancer la même demande sécurisée</button>}
    </div>
    {errorMessage && !editor && <div className={styles.errorNotice} role="alert">{errorMessage}<button className={styles.iconButton} aria-label="Fermer le message" onClick={() => setErrorMessage(null)}><X size={14} /></button></div>}
     <dialog ref={dialog} className={styles.dialog} data-night-workshop-panel={!!(editor?.nightContextId || editor?.familyContextId || editor?.stayContextId || editor?.giftContextId || editor?.catalogContextId || editor?.equipment) || undefined} data-night-editor={!!editor?.nightContextId || !!editor?.familyContextId || !!editor?.stayContextId || !!editor?.catalogContextId || undefined} data-side-panel={editor?.side || undefined} data-compact-editor={editor?.compact || undefined} aria-labelledby="composer-dialog-title" onCancel={e => { e.preventDefault(); closeDialog(); }} onKeyDown={e => { if (e.key === "Escape" && editor?.side) { e.preventDefault(); closeDialog(); } }}>
      <header><h2 id="composer-dialog-title">{editor?.title ?? (projectionOpen ? "Le détail de votre mois" : "Des pistes pour votre mois")}</h2><button className={styles.iconButton} disabled={busy} aria-label="Fermer" onClick={closeDialog}><X size={19} /></button></header>

      {errorMessage && !editor?.nightContextId && <p role="alert" className={styles.formError}>{errorMessage}</p>}
      {!livingBarId && (editorKind && !loadedEditors[editorKind]
        ? <section className={styles.editorLoading} role={editorLoadError === editorKind ? "alert" : "status"} aria-live="polite" data-editor-loading={editorKind}>
          <p>{editorLoadError === editorKind ? "Le formulaire n’a pas pu être chargé. Votre brouillon et votre carte sont conservés." : "Chargement du formulaire…"}</p>
          {editorLoadError === editorKind && <button type="button" className={styles.secondary} onClick={() => setEditorLoadRetry(value => value + 1)}>Réessayer le chargement</button>}
          {editorLoadError === editorKind && <>
            <p>{editorReloadSafe ? "Votre brouillon est sauvegardé. Vous pouvez recharger Composer, puis rouvrir cette carte."
              : "Gardez cette page ouverte : un rechargement attend la sauvegarde confirmée de votre brouillon."}</p>
            {editorReloadSafe && <button type="button" className={styles.secondary} onClick={reloadSavedComposer}>Recharger Composer avec mon brouillon sauvegardé</button>}
          </>}
        </section>
        : editor?.stayContextId && ShortStayEditor && draftState.contexts.find(context => context.contextOccurrenceId === editor.stayContextId)
        ? <ShortStayEditor key={`${workshopKey(editor.stayContextId)}:${editor.familyMode ?? "edit"}`} context={draftState.contexts.find(context => context.contextOccurrenceId === editor.stayContextId)!}
          onOpenChild={stableOpenChild}
          dismissedSuggestions={dismissedSuggestions[editor.stayContextId]} updateSuggestionDismissal={updateSuggestionDismissal}
          semanticState={draftState} targetMonth={draftState.targetMonth} householdPersons={model.householdPersons} options={model.mobilityOptions} initialMode={editor.familyMode}
          summary={model.mobilitySummaries?.find(item => item.contextOccurrenceId === editor.stayContextId)} fresh={previewStatus === "FRESH"}
           knowledge={model.cardKnowledge[editor.cardKey ?? ""]} busy={busy} dockHost={nightDockHost} model={shown} choose={stableChoose} placeDeclines={placeDeclines} declinePlace={declinePlace} onCancel={closeDialog} onSave={stageWorkshop} />
        : editor?.familyContextId && FamilyVisitEditor && draftState.contexts.find(context => context.contextOccurrenceId === editor.familyContextId)
        ? <FamilyVisitEditor key={`${workshopKey(editor.familyContextId)}:${editor.familyMode ?? "edit"}`} context={draftState.contexts.find(context => context.contextOccurrenceId === editor.familyContextId)!}
          onOpenChild={stableOpenChild}
          targetMonth={draftState.targetMonth} householdPersons={model.householdPersons} options={model.mobilityOptions} initialMode={editor.familyMode}
          summary={model.mobilitySummaries?.find(item => item.contextOccurrenceId === editor.familyContextId)} fresh={previewStatus === "FRESH"}
           knowledge={model.cardKnowledge[editor.cardKey ?? ""]} busy={busy} dockHost={nightDockHost} model={shown} choose={stableChoose} placeDeclines={placeDeclines} declinePlace={declinePlace} onCancel={closeDialog} onSave={stageWorkshop} />
        : editor?.nightContextId && NightOutEditor && draftState.contexts.find(context => context.contextOccurrenceId === editor.nightContextId)
        ? <NightOutEditor key={editor.nightContextId} context={draftState.contexts.find(context => context.contextOccurrenceId === editor.nightContextId)!}
          semanticState={draftState} householdPersons={model.householdPersons} knowledge={model.cardKnowledge[editor.cardKey ?? ""]}
          model={shown} card={shown.board.contexts.find(card => card.contextOccurrenceId === editor.nightContextId)} fresh={previewStatus === "FRESH" || previewStatus === "BLOCKED"}
          saveStatus={!relationSession && draftTransport ? durable.status : "MEMORY"} dockHost={nightDockHost} admission={editor.nightAdmission ?? 0} serverError={errorMessage}
          onOpenChild={id => { const child = shown.board.contexts.find(card => card.contextOccurrenceId === id); if (child) editContext(child); }}
          creating={editor.nightCreating} busy={busy} onCancel={closeDialog} onSave={operation => { const admitted = stage(operation); if (admitted) setEditor(current => current ? { ...current, nightCreating: false } : current); return admitted; }} />
        : editor?.giftContextId && GiftEditor && draftState.contexts.find(context => context.contextOccurrenceId === editor.giftContextId)
        ? <GiftEditor key={workshopKey(editor.giftContextId)} context={draftState.contexts.find(context => context.contextOccurrenceId === editor.giftContextId)!}
          householdPersons={model.householdPersons} knowledge={model.cardKnowledge[editor.cardKey ?? ""]}
           busy={busy} dockHost={nightDockHost} model={shown} choose={stableChoose} onCancel={closeDialog} onSave={stage} />
        : editor?.catalogContextId && CatalogContextEditor && draftState.contexts.find(context => context.contextOccurrenceId === editor.catalogContextId)
        ? <CatalogContextEditor key={workshopKey(editor.catalogContextId)} context={draftState.contexts.find(context => context.contextOccurrenceId === editor.catalogContextId)!}
          onOpenChild={stableOpenChild}
          homeEquipmentLabel={editor.guidedCatalogChoice?.kind === "article" ? editor.guidedCatalogChoice.label : undefined}
          editor={{ assetKey: editor.cardKey ?? "", fields: editor.fields }} targetMonth={draftState.targetMonth} householdPersons={model.householdPersons}
          options={model.mobilityOptions} knowledge={model.cardKnowledge[editor.cardKey ?? ""]} busy={busy} model={shown} dockHost={nightDockHost} choose={stableChoose} placeDeclines={placeDeclines} declinePlace={declinePlace} onCancel={closeDialog}
           onSave={stage} focusSelectionId={editor.catalogSelectionId}
           dismissedSuggestions={dismissedSuggestions[editor.catalogContextId]} updateSuggestionDismissal={updateSuggestionDismissal} />
        : editor?.equipment?.asset.optionKind === "COMPONENT" && !editor.saved ? <EquipmentComponentEditor key={editor.equipment.beautyProduct
          ? `${editor.equipment.target.contextOccurrenceId}:${editor.equipment.selection?.selectionId ?? "new"}` : editor.cardKey??editor.equipment.asset.assetKey}
          asset={editor.equipment.asset} target={editor.equipment.target} model={shown} knowledge={model.cardKnowledge[editor.cardKey??""]} values={editor.values} host={nightDockHost} busy={busy}
          selection={editor.equipment.selection?.kind==="COMPONENT"?editor.equipment.selection:undefined} beautyProduct={editor.equipment.beautyProduct}
          onValues={values=>setEditor(current=>current?{...current,values,raw:true}:current)}
          onSave={(values,component)=>{const {target, selection: existing, beautyProduct} = editor.equipment!;
            if (beautyProduct) {
              const writable = beautyProductEquipment(shown, localDraft.current, target.contextOccurrenceId!, existing);
              if (!writable)
                throw Error("Ce produit a changé ou est protégé. Votre saisie est conservée.");
              const operation: ComposerOperation = existing ? { kind: "MUTATE", mutation: { kind: "PATCH_CONTEXT",
                contextOccurrenceId: target.contextOccurrenceId!, slotKey: "products",
                items: writable.items.map(item => item.selectionId === existing.selectionId ? component : item) } } : editor.operation(values);
              if (component === existing || stage(operation)) setEditor(current => current ? {...current,values,saved:true,raw:false} : current);
              return;
            }
            const previous=(draftState.contexts.find(c=>c.contextOccurrenceId===target.contextOccurrenceId)?.slotSelections[target.slotKey??""]?.items??[]) as readonly ComponentSelectionV1[];
            const operation:ComposerOperation=existing?.kind==="COMPONENT"?{kind:"MUTATE",mutation:{kind:"PATCH_CONTEXT",contextOccurrenceId:target.contextOccurrenceId!,slotKey:target.slotKey!,items:previous.map(item=>item.selectionId===existing.selectionId?component:item)}}:editor.operation(values);
            if(stage(operation))setEditor(current=>current?{...current,values,saved:true,raw:false}:current);}}
          onSummary={returnEquipmentSummary}/>
        : editor ? <form data-equipment-workshop={!!editor.equipment || undefined} onSubmit={e => { e.preventDefault();
          const values = editor.equipment ? editor.values : Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
          if (stage(editor.operation(values))) setEditor(current => current?.equipment ? { ...current, saved: true, raw: false } : null);
        }}>
        {editor.saved ? <section className={styles.nightSection} role="status"><h3>Choix conservé dans le brouillon</h3>
          <p>La sauvegarde et la simulation suivent leurs propres états dans le bandeau.</p>
          {editor.equipment?.repeating && <button type="button" className={styles.primary} onClick={() => choose(editor.equipment!.asset, editor.equipment!.target)}>
            {editor.equipment.beautyProduct ? "Ajouter un autre produit" : "Ajouter encore"}</button>}
          <button type="button" onClick={returnEquipmentSummary}>Retour au résumé</button>
        </section> : <>
        {editor.equipment ? <details><summary>Repères et provenance</summary>{editorKnowledge}</details> : editorKnowledge}
        {editor.cardKey?.startsWith("control:savings:") ? <p className={styles.helper} data-savings-editor-origin>
          Réservation {model.board.savings.find(card => `control:${card.targetRef}` === editor.cardKey)?.value.reservationSource === "ANNUAL_PLAN" ? "issue d’un objectif annuel" : "déclarée pour le mois"}.
          Le montant choisi modifie seulement ce scénario ; aucun mouvement bancaire n’est créé. La projection sera recalculée par Finance V2.
        </p> : <p className={styles.helper}>Une valeur vide reste inconnue. Une date absente reste à préciser.</p>}
        <div className={styles.formFields}>{(editor.equipment ? editor.fields.slice((editor.page ?? 0) * 3, (editor.page ?? 0) * 3 + 3) : editor.fields).map(f => {
          const endpoint = editor.equipment?.asset.optionKind === "MOBILITY_INTENT" && (f.key === "origin" || f.key === "destination");
          const googleKey = `${f.key}GooglePlaceId`;
          return <div key={f.key}><label>{f.label}{f.kind === "CHOICE" ? <select name={f.key}
          {...(editor.equipment ? { value: editor.values[f.key] ?? "", onChange: (event: React.ChangeEvent<HTMLSelectElement>) => { const value = event.target.value; setEditor(current => current ? { ...current, values: { ...current.values, [f.key]: value }, raw: true } : current); } } : { defaultValue: editor.values[f.key] ?? f.choices?.[0]?.value ?? "" })} required={f.required}>
          {[...(f.choices ?? []), ...(f.key === "funding" && editor.values.funding === "EXISTING" ? [{ value: "EXISTING", label: "Conserver le financement antérieur (lecture seule)" }] : [])].map(c => <option value={c.value} key={c.value}>{c.label}</option>)}</select>
          : <input name={f.key} {...(editor.equipment ? { value: editor.values[f.key] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement>) => { const value = event.target.value; setEditor(current => current ? { ...current, values: { ...current.values, [f.key]: value, ...(endpoint ? { [googleKey]: "" } : {}) }, raw: true } : current); } } : { defaultValue: editor.values[f.key] ?? f.initial ?? "" })}
            type={f.kind === "DATE" ? "date" : "text"} inputMode={f.kind === "AMOUNT" ? "decimal" : undefined} required={f.required} autoComplete="off" />}</label>
          {endpoint && <SavedRoutePlaceSelect places={savedCardGooglePlaces(draftState.contexts)} selected={editor.values[googleKey]}
            label={f.key === "origin" ? "Lieu de départ enregistré" : "Lieu d’arrivée enregistré"}
            choose={place => setEditor(current => current ? { ...current, values: { ...current.values, [f.key]: place.label, [googleKey]: place.googlePlaceId }, raw: true } : current)} />}
          </div>;
        })}</div>
        {editor.equipment && editor.fields.length > 3 && <nav className={styles.nightPage} aria-label="Précisions du poste"><button type="button" disabled={!editor.page} onClick={() => setEditor(current => current ? { ...current, page: (current.page ?? 0) - 1 } : current)}>Précédent</button>
          <span>{(editor.page ?? 0) + 1} / {Math.ceil(editor.fields.length / 3)}</span><button type="button" disabled={((editor.page ?? 0) + 1) * 3 >= editor.fields.length} onClick={() => setEditor(current => current ? { ...current, page: (current.page ?? 0) + 1 } : current)}>Suivant</button></nav>}
        <footer><button type="button" className={styles.secondary} disabled={busy} onClick={closeDialog}>Retour au mois</button><button data-submit className={styles.primary} disabled={busy}>Conserver et prévisualiser</button></footer>
        </>}
      </form> : null)}
    </dialog>
    {projectStarter && <ProjectStarterPreview key={projectStarter.key} starter={projectStarter} model={shown} busy={busy} error={errorMessage}
      blockedReason={relationSession ? "Terminez l’organisation locale avant de créer ce projet."
        : comparison ? "Quittez la comparaison avant de créer ce projet."
        : pendingApply ? "Vérifiez la demande en cours avant de modifier le brouillon." : null}
      openExisting={id => { setProjectStarter(null); stableLibraryOpen(id); }}
      create={choices => void installStarter(projectStarter, choices)} close={() => setProjectStarter(null)} />}
    <dialog ref={confirmationDialog} className={styles.dialog} data-compact-editor aria-labelledby="draft-confirmation-title"
      onCancel={e => { e.preventDefault(); if (!draftConfirmationBusy) setDraftConfirmation(null); }}>
      <header><h2 id="draft-confirmation-title">{draftConfirmation?.kind === "ABANDON" ? "Abandonner mes essais" : draftConfirmation?.kind === "RESTART" ? reconstruction ? "Repartir des cartes de juillet" : "Repartir du Plan actif" : draftConfirmation?.kind === "RESTORE" ? "Restaurer ce brouillon" : "Charger la version sauvegardée"}</h2></header>
      <p className={styles.helper}>{draftConfirmation?.kind === "LOAD_SERVER"
        ? "Les modifications locales non enregistrées seront perdues. La version sauvegardée sera relue."
        : draftConfirmation?.kind === "RESTORE"
          ? "Cette archive redeviendra le brouillon actif. Aucun autre brouillon actif ne sera écrasé."
          : "Le brouillon actif sera archivé et restera récupérable. Aucun Plan officiel ne sera appliqué."}</p>
      {draftConfirmation?.kind !== "LOAD_SERVER" && draftConfirmation?.kind !== "RESTORE" && durable.unsaved &&
        <p className={styles.formError}>Les modifications locales non enregistrées seront perdues.</p>}
      <footer><button type="button" className={styles.secondary} disabled={draftConfirmationBusy} onClick={() => setDraftConfirmation(null)}>Annuler</button>
        <button type="button" className={styles.primary} data-confirm-draft-action disabled={draftConfirmationBusy || !durable.online || durable.status === "SAVING"}
          onClick={() => void confirmDraftAction()}>{draftConfirmationBusy ? "Vérification…" : "Confirmer"}</button></footer>
    </dialog>
  </div></CommerceLibraryProvider></CatalogDiscoveryProvider></ComposerInteractionContext.Provider></InlineEditContext.Provider></WorkshopChoicesProvider></WorkshopConfirmationProvider></WorkshopNavigationContext.Provider></OpenMonthlyFinances.Provider></ContextProgress.Provider></BudgetPreviewStatus.Provider></ProjectCompletionPreference.Provider></PersonalizationProvider></ReconstructedCards.Provider></JulyPilotCardStatuses.Provider>;
}
