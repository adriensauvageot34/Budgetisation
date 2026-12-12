import "server-only";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { mobilePaymentItems, mobilePaymentState, parseMobilePaymentLedger, paymentCash, paymentDebit, paymentPost, paymentReceiptPhoto,
  paymentTotal, paymentWallets, spontaneousPaymentDraft, type MobilePaymentLedger, type PaymentRequest } from "@/domain/phase2/mobile-payment";
import { budgetPost, plannedBudgetCharges } from "@/domain/phase2/planned-budget-funding";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import type { PlannedExpenseDraft } from "@/domain/phase2/planned-contract";
import { type PlannedExpense, readPlannedExpenses, writeMobilePayment } from "./planned-expenses";
import { paymentLineId } from "./mobile-payment-reconciliation";
import { reconcilePlannedObservations } from "./planned-observation-reconciliation";
import { matchesForecastCategory } from "./remaining-month-forecast";
import type { allocationContext } from "./month-allocation-context";
import { agendaPaymentMonths } from "./agenda-budget-slices";

type Scope = Awaited<ReturnType<typeof allocationContext>>;
type Person = { personId: string; displayName: string; status: string | null };
export class MobilePaymentIssue extends Error {
  constructor(message: string, readonly status = 422,
    readonly similar?: { card: string; payment: string; title: string; date: string; amount: number }) { super(message); }
}
const cents = (amount: string) => Math.round(Number(amount) * 100);
const unavailable = () => new MobilePaymentIssue("Cette carte a changé. Recharge-la avant de confirmer à nouveau.", 409);

function paymentReviews(data: Scope, cards: readonly PlannedExpense[]) {
  const evidence = data.cardScope?.forecast.predictionEvidence;
  const months = new Set(cards.flatMap(row => row.context.agenda?.paymentMonths ?? []));
  const history = (evidence?.history.economicEntries ?? []).filter(entry => months.has(entry.date.slice(0, 7)));
  const rows = new Map([...history, ...(evidence?.currentEconomicEntries ?? [])].map(entry => [entry.purchaseEventId ?? entry.operationId, entry]));
  return reconcilePlannedObservations(cards.filter(row => !row.context.cancelledAt),
    [...rows.values()].filter(row => row.date <= data.today),
    matchesForecastCategory, evidence?.personNamesById ?? {}, false).paymentReviews;
}

export function projectMobilePayment(data: Scope, card: PlannedExpense, people: readonly Person[], cards: readonly PlannedExpense[]) {
  const ledger = card.context.mobilePayment ?? { version: 1 as const, base: card.costItems, commands: [] };
  const state = mobilePaymentState(ledger);
  const reviews = paymentReviews(data, cards).get(card.id)?.reviews ?? [];
  const observed = reviews.reduce((sum, row) => sum + (row.observed?.amount ?? 0), 0);
  const reconciled = state.complete && reviews.length > 0 && reviews.every(row => row.expectedDebit <= 0 || row.observed) && observed > 0;
  const candidateCount = reviews.reduce((sum, row) => sum + (row.observed ? 0 : row.candidates.length), 0);
  const evidence = data.cardScope?.forecast.predictionEvidence;
  const cardReference = (row: PlannedExpense, paid?: number) => ({ id: row.id, title: row.title,
    month: row.targetMonth, date: row.plannedDate, paid });
  const linkable = cards.filter(row => row.id !== card.id && !row.context.cancelledAt && !row.context.mobilePayment?.origin);
  const linkedCard = linkable.find(row => row.id === state.linkedCard);
  const linkedPayments = cards.flatMap(row => {
    const saved = row.context.mobilePayment;
    if (!saved?.origin || row.context.cancelledAt) return [];
    const other = mobilePaymentState(saved);
    return other.paid && other.linkedCard === card.id ? [cardReference(row, other.paid)] : [];
  });
  return { id: card.id, title: card.title, version: card.updatedAt, month: card.targetMonth, date: card.plannedDate,
    hasAgenda: !!card.context.agenda, agendaPending: card.context.agenda?.status === "pending",
    agendaEndsAt: card.context.agenda?.end, agendaCancelled: card.context.agenda?.cancelled,
    linkedCard: linkedCard ? cardReference(linkedCard) : null, linkedPayments,
    linkChoices: card.context.mobilePayment?.origin ? linkable.map(row => cardReference(row)) : [],
    status: card.context.cancelledAt ? "undone" : card.context.agenda?.cancelled ? "cancelled" : reconciled ? "matched" : state.remaining && state.paid ? "partial"
      : state.paid ? "declared" : card.status === "DECLARED_REALIZED" ? "legacy-declared" : "planned",
    planned: state.planned, paid: state.paid, remaining: card.context.agenda?.cancelled ? 0 : state.remaining, observed, difference: state.paid - state.planned,
    candidateCount, reviews, settledDelta: reviews.reduce((sum, row) => sum + (row.observed?.difference ?? 0), 0),
    expenseLines: card.costItems.map(item => ({ id: item.id, label: item.label, amount: cents(plannedLineGross(item)),
      post: card.context.budgetFunding?.lines.find(part => part.id === item.id)?.post })),
    unpaidLines: !state.complete && state.paid > 0 ? ledger.base.filter(line => !state.settledOriginals.has(line.id)
      && !state.skippedLines.some(skipped => skipped.target === line.id))
      .map(line => ({ id: line.id, label: line.label, amount: cents(plannedLineGross(line)),
        post: ledger.funding?.lines.find(part => part.id === line.id)?.post })) : [],
    skippedLines: state.skippedLines.map(row => ({ id: row.id, label: ledger.base.find(line => line.id === row.target)?.label })),
    payments: state.payments.map(row => ({ id: row.id, date: row.date, time: row.time, amount: paymentTotal(row),
      bank: paymentDebit(row), cash: paymentCash(row), wallet: paymentWallets(row), payerId: row.payer,
      payer: people.find(person => person.personId === row.payer)?.displayName, merchant: row.merchant, complete: row.complete,
      lines: row.lines, methods: row.methods, ticketTotal: row.receipt?.total, hasPhoto: !!paymentReceiptPhoto(ledger, row) })),
    refunds: state.refunds.map(row => ({ id: row.id, paymentId: row.paymentId, date: row.date, amount: row.amount,
      bankObserved: (evidence?.bankObservations ?? []).filter(entry => entry.direction === "IN" && entry.date === row.date
        && cents(entry.amount) === row.amount && !!row.merchant && row.merchant === entry.merchant).length === 1 })),
  };
}

export async function readMobilePaymentCards(data: Scope) {
  return readPlannedExpenses(data.supabase, data.householdId, data.cardScope?.forecast.meta.targetMonth ?? data.today.slice(0, 7), { includeCancelled: true });
}

export async function applyMobilePayment(data: Scope, month: string, request: PaymentRequest, people: readonly Person[]) {
  const scope = data.cardScope;
  if (!scope) throw unavailable();
  const cards = await readMobilePaymentCards(data);
  const prior = cards.find(card => card.id === request.card);
  const action = request.action;
  const priorLedger = prior?.context.mobilePayment;
  if (prior?.context.agenda?.lease && Date.parse(prior.context.agenda.lease) > Date.now())
    throw new MobilePaymentIssue("L’agenda est en cours de synchronisation. Réessaie dans un instant.", 503);
  const existing = priorLedger?.commands.find(row => row.id === action.id);
  if (existing) {
    if (JSON.stringify(existing) !== JSON.stringify(action)) throw unavailable();
    return projectMobilePayment(data, prior!, people, cards);
  }
  if (prior && (!request.version || prior.updatedAt !== request.version || prior.context.cancelledAt)) throw unavailable();
  if (!prior && (!request.origin || action.kind !== "pay" || !action.complete || !action.date.startsWith(month + "-"))) throw unavailable();
  if (prior) {
    scope.assertIndependent(prior.id);
    if (prior.context.realityLink || !priorLedger && (prior.status === "DECLARED_REALIZED" ||
      scope.evaluate().scenario.observationMatches.some(row => row.plannedExpenseId === prior.id)))
      throw new MobilePaymentIssue("La carte a déjà été déclarée ou rapprochée.", 409);
  }
  if ("date" in action && (action.date > data.today ||
    action.payer && !people.some(person => person.personId === action.payer && person.status === "active")))
    throw new MobilePaymentIssue("Vérifie la date du paiement et le payeur.");
  if (action.kind === "pay" && !action.replaces) {
    const normalize = (label: string) => label.trim().toLocaleLowerCase("fr");
    const amount = paymentTotal(action);
    const possible = cards.filter(card => !card.context.cancelledAt && card.context.mobilePayment
      && (prior ? card.id === prior.id : card.context.mobilePayment.origin === request.origin));
    for (const candidate of possible) {
      const similar = mobilePaymentState(candidate.context.mobilePayment!).payments.find(row =>
        row.date === action.date && paymentTotal(row) === amount && (!row.payer || !action.payer || row.payer === action.payer)
        && (prior || Boolean(row.merchant && action.merchant && normalize(row.merchant) === normalize(action.merchant))
          || row.lines.length === action.lines.length && row.lines.every((line, index) => normalize(line.label) === normalize(action.lines[index]!.label))));
      if (!similar) continue;
      if (similar.id === request.confirmSimilar) break;
      throw new MobilePaymentIssue("Un paiement partagé ressemble à cette saisie. Vérifie s’il s’agit d’un deuxième paiement.", 409,
        { card: candidate.id, payment: similar.id, title: candidate.title, date: similar.date, amount });
    }
  }
  const draft: PlannedExpenseDraft = prior ? { familyKey: prior.familyKey, subtypeKey: prior.subtypeKey,
    title: prior.title, plannedDate: prior.plannedDate, costItems: prior.costItems, context: prior.context }
    : spontaneousPaymentDraft(request.origin!, action.kind === "pay" ? action.date : data.today);
  const ledger: MobilePaymentLedger = priorLedger ?? { version: 1, base: draft.costItems, origin: request.origin,
    funding: draft.context.budgetFunding, commands: [] };
  const state = mobilePaymentState(ledger);
  const reviews = paymentReviews(data, cards).get(request.card)?.reviews ?? [];
  const isMatched = (id: string) => reviews.some(review => review.paymentId === id && review.observed);
  if (action.kind === "pay") {
    if (prior?.context.agenda?.cancelled && !action.replaces) throw new MobilePaymentIssue("Cette sortie a été annulée.", 409);
    const total = paymentTotal(action);
    const previous = action.replaces ? state.payments.find(p => p.id === action.replaces) : undefined;
    if (action.replaces && (!previous || isMatched(previous.id) || state.refunds.some(refund => refund.paymentId === previous.id)))
      throw new MobilePaymentIssue("Ce paiement a déjà été rapproché ou remboursé.", 409);
    if (state.complete && !previous) throw new MobilePaymentIssue("Choisis Corriger depuis le paiement déjà déclaré.", 409);
    if (action.methods.length && (action.methods.reduce((sum, item) => sum + item.amount, 0) !== total ||
      new Set(action.methods.map(item => item.method)).size !== action.methods.length))
      throw new MobilePaymentIssue("Les moyens de paiement doivent couvrir exactement le montant déclaré.");
    if (action.receipt && (action.receipt.total < total || action.receipt.total > total && (paymentWallets(action) || paymentCash(action))))
      throw new MobilePaymentIssue("Vérifie le total du ticket et la part réglée par le foyer.");
    if (action.lines.some(line => line.date && line.date > data.today))
      throw new MobilePaymentIssue("Vérifie la date de chaque ligne du paiement.");
    if (action.lines.some(line => line.date && line.date !== action.date) && (action.receipt || paymentWallets(action) || paymentCash(action)))
      throw new MobilePaymentIssue("Enregistre séparément les paiements de dates différentes avec ticket ou moyens mixtes.");
    const settled = action.lines.filter(line => line.settlesOriginal);
    const settledIds = new Set(settled.map(line => line.originalId));
    if (settledIds.size !== settled.length || settled.some(line => !ledger.base.some(item => item.id === line.originalId)
      || state.skippedLines.some(item => item.target === line.originalId)
      || state.payments.some(payment => payment.id !== previous?.id && payment.lines.some(item =>
        item.settlesOriginal && item.originalId === line.originalId))))
      throw new MobilePaymentIssue("Une ligne a déjà été soldée ou a changé.", 409);
    const nextState = !action.complete ? mobilePaymentState({ ...ledger, commands: [...ledger.commands, action] }) : null;
    if (nextState?.complete && !settled.length)
      throw new MobilePaymentIssue("Ce montant solde la carte. Choisis Paiement complet.");
    if (paymentWallets(action) && !action.lines.some(item => /repas|déjeuner|plat/iu.test(item.label) ||
      ledger.base.some(line => line.id === item.originalId && line.assetKey?.startsWith("restaurant:"))))
      throw new MobilePaymentIssue("Rattache les titres-restaurant à une ligne de repas.");
  }
  if (action.kind === "refund") {
    const paid = state.payments.find(row => row.id === action.paymentId);
    const returned = state.refunds.filter(row => row.paymentId === action.paymentId).reduce((sum, row) => sum + row.amount, 0);
    if (!paid || action.date < paid.date || paid.lines.some(line => line.date && line.date > action.date)
      || returned + action.amount > paymentTotal(paid))
      throw new MobilePaymentIssue("Le remboursement doit correspondre à un paiement de cette carte.");
  }
  if (action.kind === "skip-line" && (!state.paid || state.complete || prior?.context.agenda?.cancelled
    || !ledger.base.some(row => row.id === action.target) || state.settledOriginals.has(action.target)
    || state.skippedLines.some(row => row.target === action.target))) throw unavailable();
  if (action.kind === "undo" && !state.skippedLines.some(row => row.id === action.target)
    && (!state.payments.some(row => row.id === action.target) || isMatched(action.target)
      || state.refunds.some(row => row.paymentId === action.target))) throw unavailable();
  if (action.kind === "undo" && state.skippedLines.length && state.payments.length === 1 && state.payments[0]!.id === action.target)
    throw new MobilePaymentIssue("Rétablis d’abord les lignes retirées de cette sortie.", 409);
  if (action.kind === "match" && !reviews.some(review => review.id === action.target && !review.observed
    && review.candidates.some(candidate => candidate.id === action.observed))) throw unavailable();
  if (action.kind === "link" && (!ledger.origin || !state.paid || action.target && !cards.some(row => row.id === action.target
    && row.id !== prior?.id && !row.context.cancelledAt && !row.context.mobilePayment?.origin)))
    throw new MobilePaymentIssue("Choisis une carte existante pour rattacher ce paiement.");
  const updated = parseMobilePaymentLedger({ ...ledger, commands: [...ledger.commands, action] });
  if (updated.commands.filter(row => row.kind === "pay" && row.receipt?.photo).length > 5)
    throw new MobilePaymentIssue("Cette carte contient déjà cinq photos de tickets.");
  const next = mobilePaymentState(updated);
  const items = mobilePaymentItems(updated, paymentLineId).filter(item => !draft.context.agenda?.cancelled || item.id !== paymentLineId("remaining", 0));
  const cancelled = !items.length;
  const { budgetFunding: _oldFunding, ...context } = draft.context;
  const budgetFunding = ledger.funding;
  const amounts = next.payments.flatMap(paid => paid.lines.map((line, index) => {
    const source = budgetFunding?.lines.find(base => base.id === line.originalId);
    const defaultPost = ledger.origin === "work" && people.some(person => person.personId === paid.payer && person.displayName === "Manon")
      ? "work-manon" : ledger.origin ? paymentPost(ledger.origin) : null;
    const post = budgetPost(line.post) ?? source?.post ?? defaultPost;
    return { id: paymentLineId(paid.id, index), post: post ?? null, quantity: 1, total: line.amount, share: line.amount,
      expected: 0, low: line.amount, high: line.amount };
  }));
  const funding = { command: budgetFunding?.command ?? createHash("sha256").update(request.card).digest("hex"),
    lines: amounts, transfers: budgetFunding?.transfers ?? [] };
  const target: PlannedExpenseDraft = { ...draft, costItems: cancelled ? draft.costItems : items, context: { ...context,
    ...(draft.context.agenda ? { agenda: { ...draft.context.agenda, paymentMonths: agendaPaymentMonths(updated) } } : {}),
    ...(items.length && budgetFunding && !next.payments.length ? { budgetFunding } : {}),
    ...(next.payments.length && amounts.length === items.length
      ? { budgetFunding: plannedBudgetCharges(funding, items) ? funding : { ...funding, transfers: [] } } : {}),
    mobilePayment: updated, ...(cancelled ? { cancelledAt: new Date().toISOString() } : {}) } };
  if (action.kind === "match") {
    const proposal = { ...prior!, ...target };
    const check = paymentReviews(data, [...cards.filter(card => card.id !== prior!.id), proposal]).get(request.card);
    if (!check?.reviews.some(review => review.id === action.target && review.observed?.id === action.observed)) throw unavailable();
  }
  try {
    const expense = await writeMobilePayment(data.supabase, data.householdId, month, data.userId, request.card, target,
      cancelled || next.complete || draft.context.agenda?.cancelled ? "DECLARED_REALIZED" : "PLANNED", prior, scope.assertCurrent);
    revalidatePath("/mois-a-venir");
    revalidatePath("/objectifs");
    return projectMobilePayment(data, expense, people, [...cards.filter(card => card.id !== expense.id), expense]);
  } catch (error) {
    if (!(error instanceof TypeError) || !/STALE/u.test(error.message)) throw error;
    const reread = await readMobilePaymentCards(data);
    const committed = reread.find(row => row.id === request.card
      && row.context.mobilePayment?.commands.some(command => JSON.stringify(command) === JSON.stringify(action)));
    if (!committed) throw unavailable();
    return projectMobilePayment(data, committed, people, reread);
  }
}
