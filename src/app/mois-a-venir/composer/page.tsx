import { readForecastReturn } from "../forecast-links";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { readForecastExtra } from "@/domain/phase2/forecast-extra";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { notFound } from "next/navigation";
import { createHash } from "node:crypto";
import { withProductAuthentication } from "@/app/product-query";
import { authorizedPlanner } from "@/server/phase2/planner/runtime";
import { composerDraftAutosaveEnabledFor } from "@/server/phase2/planner/composer-draft-cutover";
import { composerRootRelationsEnabled } from "@/server/phase2/planner/root-relation-cutover";
import { readMonthComposer } from "@/server/phase2/planner/read-model";
import { composerUiModel } from "@/server/phase2/planner/composer-service";
import { readComposerOpening } from "@/server/phase2/planner/composer-opening";
import { readComposerDrafts } from "@/server/phase2/planner/composer-draft-service";
import { plannerComposerEnabled } from "@/server/phase2/planner/cutover";
import { ComposerEditor } from "./composer-editor";
import { composerInteraction } from "./actions";
import { observeSnapshot } from "@/server/phase2/planner/snapshot-observation";
import { isArchivedRealizedMonth, isImportedRealizedMonth, JULY_COMPOSER_MONTH, reconstructedId } from "@/domain/phase2/planner/realized-month-entry";
import { julyPilotStatuses } from "@/domain/phase2/planner/july-pilot";
import { ArchivedRealizedMonth } from "./archived-realized-month";
import { JulyPilotMonth } from "./july-pilot-month";
import { realizedOperationCardId } from "./realized-card-view";
import { readComposerRealizedBoard } from "@/server/phase2/planner/read-composer-realized-board";
import { projectJulyPilot } from "@/server/phase2/planner/july-pilot";
import { reconstructJulyDraft } from "@/server/phase2/planner/reconstruct-july-draft";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { readSavingsGoal } from "@/server/phase2/savings-goals";
import { CardKanban } from "./card-kanban";
import { archivedForecastCutoff, isWorkspaceMonth } from "../month-entry";
import { JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";
import { trackRealizedCards, trackPlannedCards } from "@/server/phase2/card-tracking";
import { forecastPlanContexts } from "@/server/phase2/forecast-plan-contexts";
import { readPlannedExpenses } from "@/server/phase2/planned-expenses";
import { readMonthPredictionEvidence } from "@/server/phase2/month-prediction-evidence";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { projectPlannedExpenseCards } from "../planned-expenses-projection";
import { coherentPlannedObservation, economicObservations, reconcilePlannedObservations } from "@/server/phase2/planned-observation-reconciliation";
import { matchesForecastCategory } from "@/server/phase2/remaining-month-forecast";
import { planningDate } from "@/server/phase2/planning-date";
import { readCancelledPlanCards } from "@/server/phase2/planner/repository";
import type { TrackedCard } from "@/server/phase2/card-tracking";
export const dynamic = "force-dynamic";
export const metadata = { title: "Composer mon mois" };
export default async function ComposerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!plannerComposerEnabled()) notFound();
  const params = await searchParams;
  const returnHref = readForecastReturn(params.retour);
  const month = typeof params.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/u.test(params.month) ? params.month : new Date().toISOString().slice(0, 7);
  const isReconstruction = month === JULY_COMPOSER_MONTH;
  async function readBoard() {
    return await readComposerRealizedBoard(month) ?? notFound();
  }
  if (params.view === "kanban" && isWorkspaceMonth(month)) {
    const { context, session } = await withProductAuthentication(getBootstrapSession);
    if (!context.household) notFound();
    const { householdId, timezone } = context.household;
    const today = planningDate(timezone);
    const goals = readMonthGoalSettings(session.supabase, householdId, month).catch(() => undefined);
    if (isReconstruction) {
      const [{ trackedCards, budget }, goalSettings] = await Promise.all([withProductAuthentication(() => readJulyPlanning(context, session.supabase)), goals]);
      return <CardKanban month={month} cutoff={JULY_PILOT_DATE} cards={trackedCards}
        targets={budget.basis === "realized" ? goalSettings?.settings.categoryTargets : undefined} />;
    }
    const simulation = month === "2026-11" && params.simulation === "juillet-2026";
    const archive = month < today.slice(0, 7) && params.point === "archive" && !isArchivedRealizedMonth(month);
    if (!archive && (isArchivedRealizedMonth(month) || isImportedRealizedMonth(month))) {
      const [board, goalSettings] = await Promise.all([withProductAuthentication(readBoard), goals]);
      return <CardKanban month={month} cutoff={today} cards={trackRealizedCards(board, today)} targets={goalSettings?.settings.categoryTargets} />;
    }
    const cutoff = simulation ? JULY_PILOT_DATE : archive ? archivedForecastCutoff(month) : today;
    const opened = simulation || archive ? null : withProductAuthentication(async () => {
      const planner = await authorizedPlanner({ readCacheMonth: month });
      return readComposerOpening(planner.deps, planner.householdId, month,
        () => composerDraftAutosaveEnabledFor(planner.userId) ? readComposerDrafts(planner, month) : Promise.resolve(null));
    });
    const [opening, expenses, evidence, cancelled, goalSettings] = await Promise.all([
      opened, readPlannedExpenses(session.supabase, householdId, month, { includeCancelled: true }),
      readMonthPredictionEvidence(createCanonicalReadClient(), householdId, month, simulation || archive, { asOfDate: cutoff, timezone }),
      simulation || archive ? [] : readCancelledPlanCards(session.supabase, householdId, month),
      goals,
    ]);
    const relevant = simulation || archive ? expenses.filter(card => card.createdAt.slice(0, 10) <= cutoff &&
        (card.status === "PLANNED" || card.updatedAt.slice(0, 10) <= cutoff)).map(card => {
          if (!card.context.cancelledAt || card.context.cancelledAt.slice(0, 10) <= cutoff) return card;
          return { ...card, context: { ...card.context, cancelledAt: undefined } };
        }) : expenses;
    const observations = economicObservations(evidence.currentEconomicEntries.filter(row => row.date <= cutoff));
    const observed = reconcilePlannedObservations(relevant.filter(card => !card.context.cancelledAt), observations, matchesForecastCategory, evidence.personNamesById);
    const roots = opening ? forecastPlanContexts(opening.readModel.preview, opening.readModel.semanticState) : [];
    const externalCards = new Map(relevant.map(card => [card.id, card]));
    const cards = trackPlannedCards(month, cutoff, projectPlannedExpenseCards(relevant, cutoff, observed.matches), roots).map(card => {
      const source = externalCards.get(card.id);
      if (!source || simulation || archive || month < today.slice(0, 7) || roots.some(root => root.id === card.id)
        || card.lane === "evidence") return card;
      const candidates = card.lane === "overdue" || card.lane === "human" ? observations
        .filter(row => coherentPlannedObservation(source, row, matchesForecastCategory, evidence.personNamesById))
        .slice(0, 3).map(row => ({ key: row.purchaseEventId ? "PURCHASE_EVENT:" + row.purchaseEventId : "OPERATION:" + row.operationId,
          label: row.merchant || row.subcategory, date: row.date, amount: row.amount })) : [];
      return { ...card, triage: { version: source.updatedAt, candidates } };
    });
    const active = new Set(cards.map(card => card.id));
    const lostCards = cancelled.filter(card => !active.has(card.id)).map(card => ({
      id: card.id, label: card.label, date: isForecastDate(card.date) ? card.date : null,
      amount: null, lane: "lost", missing: [],
    } satisfies TrackedCard));
    return <CardKanban month={month} cutoff={cutoff} cards={[...cards, ...lostCards]} simulation={simulation}
      targets={simulation && (!goalSettings?.updatedAt || goalSettings.updatedAt.slice(0, 10) > cutoff)
        ? undefined : goalSettings?.settings.categoryTargets} />;
  }
  const savingsId = typeof params.cagnotte === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(params.cagnotte)
    ? params.cagnotte : undefined;
  if (isArchivedRealizedMonth(month) || isImportedRealizedMonth(month) && params.view !== "edition" || isReconstruction && (params.view === "bilan" || savingsId)) {
    const [board, savingsTarget] = await withProductAuthentication(async () => Promise.all([readBoard(), savingsId ? (async () => {
      const { context, session } = await getBootstrapSession();
      if (!context.household) return undefined;
      const goal = await readSavingsGoal(session.supabase, context.household.householdId, savingsId);
      return goal && !goal.abandoned && !goal.purchasedComplete ? { id: goal.goalId, label: goal.label } : undefined;
    })() : undefined]));
    const cardId = params.carte;
    const initialCardId = typeof cardId === "string" && board.cards.some(card => card.id === cardId ||
      card.payments.some(payment => realizedOperationCardId(payment.id) === cardId)) ? cardId : undefined;
    return <ArchivedRealizedMonth key={month} board={board} initialCardId={initialCardId} savingsTarget={savingsTarget} returnHref={returnHref} />;
  }
  if (isReconstruction && params.view !== "edition") {
    const source = await withProductAuthentication(readBoard);
    const board = projectJulyPilot(source);
    const initialStatus = julyPilotStatuses.find(status => status === params.statut);
    const cardId = params.carte;
    const initialCardId = typeof cardId === "string"
      ? board.cards.find(card => card.id === cardId)?.id
        ?? board.cards.find(card => card.pilotSourceId === cardId)?.id
        ?? (board.cards.some(card => card.payments.some(payment => realizedOperationCardId(payment.id) === cardId)) ? cardId : undefined)
      : undefined;
    const editableSourceIds = source.cards.filter(card => card.section !== "flows").map(card => card.id);
    return <JulyPilotMonth board={board} initialStatus={initialStatus} initialCardId={initialCardId}
      editableSourceIds={editableSourceIds} returnHref={returnHref} />;
  }
  const observed = await observeSnapshot(() => withProductAuthentication(async () => {
    const { deps, householdId, userId, supabase } = await authorizedPlanner({ readCacheMonth: month });
    const draftEnabled = composerDraftAutosaveEnabledFor(userId);
    const rootRelationAccess = !isReconstruction && draftEnabled ? {
      scopeKey: createHash("sha256").update(`${userId}:${householdId}:${month}`).digest("hex"), enabled: composerRootRelationsEnabled(),
    } : null;
    const readDrafts = () => draftEnabled ? readComposerDrafts({ supabase, userId, householdId }, month) : Promise.resolve(null);
    if (isReconstruction) {
      const realizedRead = readBoard();
      const [opening, reconstruction] = await Promise.all([
        readComposerOpening(deps, householdId, month, readDrafts, async () => reconstructJulyDraft(await realizedRead)),
        realizedRead,
      ]);
      return { ...opening, rootRelationAccess, reconstruction };
    }
    if (process.env.COMPOSER_P14_P1_READ_REUSE !== "0") return {
      ...await readComposerOpening(deps, householdId, month, readDrafts), rootRelationAccess, reconstruction: null,
    };
    const drafts = await readDrafts();
    const model = await composerUiModel(deps, householdId,
      await readMonthComposer(deps, householdId, month, drafts?.active?.semanticState));
    return { model, drafts, rootRelationAccess, reconstruction: null };
  }));
  const { model, drafts, rootRelationAccess, reconstruction } = observed.value;
  const julyPilot = reconstruction ? projectJulyPilot(reconstruction) : undefined;
  const cardId = typeof params.carte === "string" ? params.carte : undefined;
  const reconstructedCard = cardId && reconstruction?.cards.find(card => card.id === cardId && card.section !== "flows");
  const initialEditCard = cardId && reconstructedCard ? reconstructedId(month, cardId)
    : cardId ? model.board.contexts.find(card => card.contextOccurrenceId === cardId || card.externalIntentId === cardId)?.contextOccurrenceId : undefined;
  const proposedDate = params["date-proposee"];
  const proposedCard = cardId && model.board.contexts.find(card => card.contextOccurrenceId === (initialEditCard ?? cardId)
    || card.externalIntentId === cardId);
  const forecastReport = proposedCard && isForecastDate(proposedDate) && proposedDate >= month + "-01"
    && [month, nextForecastMonth(month)].includes(proposedDate.slice(0, 7))
    ? { id: proposedCard.contextOccurrenceId, label: proposedCard.label, date: proposedDate, externalId: proposedCard.externalIntentId }
    : undefined;
  return <><ComposerEditor key={rootRelationAccess?.scopeKey ?? month} rootRelationAccess={rootRelationAccess} initialModel={model} transport={composerInteraction} initialDrafts={drafts} snapshotMetrics={!!observed.metrics} previewHttp={process.env.COMPOSER_PREVIEW_HTTP_ENABLED === "1"}
    durableDraftHttp={!!drafts} reconstruction={reconstruction ?? undefined} julyPilot={julyPilot}
    returnHref={returnHref} initialEditCard={forecastReport ? undefined : initialEditCard} forecastReport={forecastReport} forecastExtra={readForecastExtra(params.extra, params.montant, params.date, month)} />
    {observed.metrics && <span hidden data-snap-server={JSON.stringify(observed.metrics)} />}</>;
}
