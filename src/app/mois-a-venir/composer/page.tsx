import { readForecastReturn } from "../forecast-links";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { readForecastExtra } from "@/domain/phase2/forecast-extra";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { notFound, redirect } from "next/navigation";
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
import { isArchivedRealizedMonth, JULY_COMPOSER_MONTH } from "@/domain/phase2/planner/realized-month-entry";
import { ArchivedRealizedMonth } from "./archived-realized-month";
import { realizedOperationCardId } from "./realized-card-view";
import { readComposerRealizedBoard } from "@/server/phase2/planner/read-composer-realized-board";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { readSavingsGoal } from "@/server/phase2/savings-goals";
import { CardKanban } from "./card-kanban";
import { archivedForecastCutoff, isWorkspaceMonth } from "../month-entry";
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
  const { context, session } = await withProductAuthentication(getBootstrapSession);
  if (!context.household) notFound();
  const { householdId, timezone } = context.household;
  const today = planningDate(timezone);
  const month = typeof params.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/u.test(params.month) ? params.month : today.slice(0, 7);
  if (params.simulation !== undefined) {
    const query = new URLSearchParams({ month });
    for (const [key, value] of Object.entries(params)) {
      if (key !== "simulation" && key !== "month" && typeof value === "string") query.set(key, value);
    }
    redirect(`/mois-a-venir/composer?${query}`);
  }
  async function readBoard() {
    return await readComposerRealizedBoard(month) ?? notFound();
  }
  if (params.view === "kanban" && isWorkspaceMonth(month)) {
    const goals = readMonthGoalSettings(session.supabase, householdId, month).catch(() => undefined);
    const archive = month < today.slice(0, 7) && params.point === "archive" && !isArchivedRealizedMonth(month);
    if (!archive && month < today.slice(0, 7)) {
      const [board, goalSettings] = await Promise.all([withProductAuthentication(readBoard), goals]);
      return <CardKanban month={month} cutoff={today} cards={trackRealizedCards(board, today)} targets={goalSettings?.settings.categoryTargets} />;
    }
    const cutoff = archive ? archivedForecastCutoff(month) : today;
    const opened = archive ? null : withProductAuthentication(async () => {
      const planner = await authorizedPlanner({ readCacheMonth: month });
      return readComposerOpening(planner.deps, planner.householdId, month,
        () => composerDraftAutosaveEnabledFor(planner.userId) ? readComposerDrafts(planner, month) : Promise.resolve(null));
    });
    const [opening, expenses, evidence, cancelled, goalSettings] = await Promise.all([
      opened, readPlannedExpenses(session.supabase, householdId, month, { includeCancelled: true }),
      readMonthPredictionEvidence(createCanonicalReadClient(), householdId, month, archive, { asOfDate: cutoff, timezone }),
      archive ? [] : readCancelledPlanCards(session.supabase, householdId, month),
      goals,
    ]);
    const relevant = archive ? expenses.filter(card => card.createdAt.slice(0, 10) <= cutoff &&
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
      if (!source || archive || month < today.slice(0, 7) || roots.some(root => root.id === card.id)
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
    return <CardKanban month={month} cutoff={cutoff} cards={[...cards, ...lostCards]}
      targets={goalSettings?.settings.categoryTargets} />;
  }
  const savingsId = typeof params.cagnotte === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(params.cagnotte)
    ? params.cagnotte : undefined;
  if (isArchivedRealizedMonth(month) || month === JULY_COMPOSER_MONTH || month < today.slice(0, 7) && params.view !== "edition") {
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
  const observed = await observeSnapshot(() => withProductAuthentication(async () => {
    const { deps, householdId, userId, supabase } = await authorizedPlanner({ readCacheMonth: month });
    const draftEnabled = composerDraftAutosaveEnabledFor(userId);
    const rootRelationAccess = draftEnabled ? {
      scopeKey: createHash("sha256").update(`${userId}:${householdId}:${month}`).digest("hex"), enabled: composerRootRelationsEnabled(),
    } : null;
    const readDrafts = () => draftEnabled ? readComposerDrafts({ supabase, userId, householdId }, month) : Promise.resolve(null);
    if (process.env.COMPOSER_P14_P1_READ_REUSE !== "0") return {
      ...await readComposerOpening(deps, householdId, month, readDrafts), rootRelationAccess,
    };
    const drafts = await readDrafts();
    const model = await composerUiModel(deps, householdId,
      await readMonthComposer(deps, householdId, month, drafts?.active?.semanticState));
    return { model, drafts, rootRelationAccess };
  }));
  const { model, drafts, rootRelationAccess } = observed.value;
  const cardId = typeof params.carte === "string" ? params.carte : undefined;
  const initialEditCard = cardId
    ? model.board.contexts.find(card => card.contextOccurrenceId === cardId || card.externalIntentId === cardId)?.contextOccurrenceId
    : undefined;
  const proposedDate = params["date-proposee"];
  const proposedCard = cardId && model.board.contexts.find(card => card.contextOccurrenceId === (initialEditCard ?? cardId)
    || card.externalIntentId === cardId);
  const forecastReport = proposedCard && isForecastDate(proposedDate) && proposedDate >= month + "-01"
    && [month, nextForecastMonth(month)].includes(proposedDate.slice(0, 7))
    ? { id: proposedCard.contextOccurrenceId, label: proposedCard.label, date: proposedDate, externalId: proposedCard.externalIntentId }
    : undefined;
  return <><ComposerEditor key={rootRelationAccess?.scopeKey ?? month} rootRelationAccess={rootRelationAccess} initialModel={model} transport={composerInteraction} initialDrafts={drafts} snapshotMetrics={!!observed.metrics} previewHttp={process.env.COMPOSER_PREVIEW_HTTP_ENABLED === "1"}
    durableDraftHttp={!!drafts}
    returnHref={returnHref} initialEditCard={forecastReport ? undefined : initialEditCard} forecastReport={forecastReport} forecastExtra={readForecastExtra(params.extra, params.montant, params.date, month)} />
    {observed.metrics && <span hidden data-snap-server={JSON.stringify(observed.metrics)} />}</>;
}
