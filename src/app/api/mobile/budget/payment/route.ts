import { NextResponse } from "next/server";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { mobilePaymentState, paymentReceiptPhoto, paymentRequestSchema, uuidSchema } from "@/domain/phase2/mobile-payment";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { planningDate } from "@/server/phase2/planning-date";
import { allocationContext } from "@/server/phase2/month-allocation-context";
import { applyMobilePayment, MobilePaymentIssue, projectMobilePayment, readMobilePaymentCards } from "@/server/phase2/mobile-payment-service";
import { plannedMutationIssue } from "@/domain/phase2/planned-mutations";
import { requireExpense } from "@/server/phase2/planned-expenses";
import { readBankOperationAccounts } from "@/server/phase2/bank-statements";
import type { PaymentReview } from "@/server/phase2/mobile-payment-reconciliation";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function payment(request: Request, write: boolean) {
  try {
    const url = new URL(request.url);
    if (write && (request.headers.get("origin") !== url.origin || !request.headers.get("content-type")?.startsWith("application/json")))
      return json({ message: "Origine invalide." }, 403);
    const auth = await getBootstrapSession();
    if (!auth.context.household) return json({ message: "Aucun foyer disponible." }, 403);
    const today = planningDate(auth.context.household.timezone);
    let month = url.searchParams.get("month") ?? today.slice(0, 7);
    if (!isForecastDate(month + "-01")) return json({ message: "Mois invalide." }, 422);
    const rootMonth = async (id: string) => {
      try { return (await requireExpense(auth.session.supabase, auth.context.household!.householdId, id)).targetMonth; }
      catch (error) {
        if (!(error instanceof TypeError && error.message === "PLANNED_EXPENSE_NOT_FOUND")) throw error;
        return null;
      }
    };
    if (!write) {
      const id = url.searchParams.get("card");
      if (id && !uuidSchema.safeParse(id).success) return json({ message: "Carte invalide." }, 422);
      if (id) {
        const target = await rootMonth(id);
        if (!target) return json({ message: "Carte introuvable." }, 404);
        month = target;
      }
      const data = await allocationContext(auth, month, false, true, true);
      const cards = await readMobilePaymentCards(data);
      const found = id ? cards.find(row => row.id === id && !row.context.cancelledAt) : null;
      if (id && !found) return json({ message: "Carte introuvable." }, 404);
      const ticket = url.searchParams.get("ticket");
      if (ticket) {
        const ledger = found?.context.mobilePayment;
        const savedPayment = ledger && mobilePaymentState(ledger).payments.find(row => row.id === ticket);
        const photo = ledger && savedPayment && paymentReceiptPhoto(ledger, savedPayment);
        return photo ? json({ photo }) : json({ message: "Photo introuvable." }, 404);
      }
      const people = auth.context.persons;
      const review = (card: typeof cards[number]) => projectMobilePayment(data, card, people, cards);
      let detail = found ? review(found) : null;
      if (detail) {
        const ids = detail.reviews.flatMap(row => [...row.candidates, ...(row.observed ? [row.observed] : [])]
          .flatMap(item => item.operationId ? [item.operationId] : []));
        const accounts = await readBankOperationAccounts(data.householdId, ids).catch(() => new Map<string, string>());
        const presentation = ({ operationId, ...candidate }: PaymentReview["candidates"][number]) =>
          ({ ...candidate, account: operationId ? accounts.get(operationId) : undefined });
        detail = { ...detail, reviews: detail.reviews.map(row => ({ ...row,
          candidates: row.candidates.map(presentation), observed: row.observed ? presentation(row.observed) : null })) };
      }
      return json({ card: detail,
        recent: id ? [] : cards.filter(card => card.context.mobilePayment && !card.context.cancelledAt)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12).map(review),
        people: people.filter(person => person.status === "active").map(({ personId, displayName }) => ({ id: personId, label: displayName })) });
    }
    if (Number(request.headers.get("content-length")) > 165_000) return json({ message: "Le ticket est trop grand." }, 413);
    const body = await request.text();
    if (body.length > 165_000) return json({ message: "Le ticket est trop grand." }, 413);
    const input = paymentRequestSchema.safeParse(JSON.parse(body));
    if (!input.success) return json({ message: "Vérifie les montants, le ticket et la date." }, 422);
    month = await rootMonth(input.data.card) ?? month;
    const data = await allocationContext(auth, month, false, true, true);
    return json({ card: await applyMobilePayment(data, month, input.data, auth.context.persons) });
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Connecte-toi au budget." }, 401);
    if (error instanceof MobilePaymentIssue) return json({ message: error.message, similar: error.similar }, error.status);
    if (error instanceof SyntaxError) return json({ message: "Déclaration illisible." }, 422);
    if (error instanceof TypeError && error.message === "ALLOCATION_MONTH_CLOSED") return json({ message: "Ce mois est clôturé." }, 409);
    if (error instanceof TypeError && error.message.startsWith("PLANNED_")) return json({ message: plannedMutationIssue(error).message },
      /STALE|LINKED/u.test(error.message) ? 409 : 422);
    return json({ message: "Le paiement attend la connexion au budget." }, 503);
  }
}

export const GET = (request: Request) => payment(request, false);
export const POST = (request: Request) => payment(request, true);
