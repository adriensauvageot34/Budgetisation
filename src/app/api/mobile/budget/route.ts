import { NextResponse } from "next/server";
import { applyMonthAllocation } from "@/app/objectifs/actions";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { changeKanbanCard } from "@/app/mois-a-venir/planned-expenses-actions";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { allocationContext } from "@/server/phase2/month-allocation-context";
import { calculateMobileTrial, mobileBudgetSummary, parseMobileTrial } from "@/server/phase2/mobile-budget";
import { mobileBudgetAgenda } from "@/server/phase2/mobile-budget-home";
import { planningDate } from "@/server/phase2/planning-date";
import { addCalendarDays } from "@/server/phase2/forecast-opportunities";
import { calculateMobileOuting, mobileOutingCard, mobileOutingCommand, parseMobileOuting } from "@/server/phase2/mobile-outing";
import { grossPlannedExpenseCost } from "@/server/phase2/planned-expenses";
import { persistMobileOuting } from "@/server/phase2/mobile-outing-persistence";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import { projectMobileJourney } from "@/server/phase2/mobile-journey";
import { readSavingsStatements } from "@/server/phase2/bank-statements";

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

async function budget(request: Request, simulate: boolean) {
  try {
    if (simulate && (request.headers.get("origin") !== new URL(request.url).origin
      || !request.headers.get("content-type")?.startsWith("application/json"))) return json({ message: "Origine invalide." }, 403);
    const auth = await getBootstrapSession();
    if (!auth.context.household) return json({ message: "Aucun foyer disponible pour ce compte." }, 403);
    const today = planningDate(auth.context.household.timezone);
    const current = today.slice(0, 7);
    const month = new URL(request.url).searchParams.get("month") || current;
    if (!forecastWindowMonths.includes(month) || month < current) return json({ message: "Prévisions indisponibles pour ce mois." }, 404);
    if (!simulate) {
      const next = addCalendarDays(today, 7).slice(0, 7);
      const [data, statements] = await Promise.all([allocationContext(auth, month, false, true),
        readSavingsStatements(auth.context.household.householdId).catch(() => [])]);
      const reading = mobileBudgetSummary(data, month);
      const forecastFree = data.range ? Math.round(Number(data.range.usual) * 100) - reading.minimum : reading.free;
      const free = reading.free === null || forecastFree === null ? null : Math.min(reading.free, forecastFree);
      const journey = projectMobileJourney({ goals: data.savingsGoals, month, today, free, partial: reading.partial,
        bankThrough: reading.home?.freshness.bankThrough ?? null, statements, reservedProjects: data.saved ? data.draft.projects : [] });
      const summary = { ...reading, journey,
        paymentScope: auth.context.household.householdId + ":" + auth.session.user.id,
        paymentPeople: auth.context.persons.filter(person => person.status === "active")
          .map(({ personId, displayName }) => ({ id: personId, label: displayName })) };
      if (summary.home && summary.home.upcoming.length < 3 && month === current && next !== current && forecastWindowMonths.includes(next)) {
        const upcoming = await allocationContext(auth, next, false, true)
          .then(data => data.mobileHome?.upcoming ?? [], () => []);
        const focus = summary.home.focus;
        const currentEntries = [...summary.home.upcoming, ...summary.home.toDeclare];
        if (focus && !currentEntries.some(row => row.key === focus.key)) currentEntries.push(focus);
        return json({ ...summary, home: { ...summary.home,
          ...mobileBudgetAgenda([...currentEntries, ...upcoming], today) } });
      }
      return json(summary);
    }
    const body = await request.text();
    if (body.length > 8192) return json({ message: "Simulation trop longue." }, 413);
    const raw = JSON.parse(body);
    if (raw && Object.hasOwn(raw, "cardAction")) {
      if ((raw.cardAction !== "cancel" && raw.cardAction !== "move") || typeof raw.id !== "string"
        || !raw.id || raw.id.length > 100 || typeof raw.version !== "string" || !raw.version || raw.version.length > 100
        || raw.cardAction === "move" && (typeof raw.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)))
        return json({ message: "Vérifie la carte et sa date." }, 422);
      const saved = await changeKanbanCard(month, raw.id, raw.version, raw.cardAction, raw.date);
      return json(saved, saved.ok ? 200 : 409);
    }
    if (raw && Object.hasOwn(raw, "outing")) {
      const input = parseMobileOuting(raw.outing);
      const saving = raw.saveOuting === true;
      const data = await allocationContext(auth, month, false, saving);
      if (!saving) return json(calculateMobileOuting(data, month, input));
      const id: unknown = raw.id;
      if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id))
        return json({ message: "Identifiant de carte invalide." }, 422);
      const receipt = data.cardScope?.expenses.find(card => card.id === id);
      const readReceipt = (card: Parameters<typeof grossPlannedExpenseCost>[0] & { title: string; plannedDate: string | null }) =>
        json({ ok: true, card: { id, title: card.title, date: card.plannedDate, total: grossPlannedExpenseCost(card),
          lines: card.costItems.map(line => ({ ...line, amount: plannedLineGross(line) })) } });
      if (receipt) {
        if (receipt.createdBy !== data.userId || receipt.context.budgetFunding?.command !== mobileOutingCommand(input) || receipt.context.cancelledAt)
          return json({ message: "Cette carte a changé. Vérifie son contenu avant de poursuivre." }, 409);
        return readReceipt(receipt);
      }
      if (raw.revision !== data.revision) return json({ message: "Le mois a changé. Actualise la simulation avant d’enregistrer." }, 409);
      const preview = calculateMobileOuting(data, month, input);
      const draft = mobileOutingCard(id, input, preview, auth.context.persons);
      const saved = await persistMobileOuting(data, month, id, draft);
      if (!saved.ok) return json({ message: saved.issue.message }, saved.issue.repairTarget === "reload" ? 409 : 422);
      return readReceipt(saved.expense);
    }
    const data = await allocationContext(auth, month);
    const input = parseMobileTrial(raw);
    const { model, draftForSave, ...trial } = calculateMobileTrial(data, month, input);
    if (raw.save === true) {
      if (raw.revision !== model.revision) return json({ message: "Le mois a changé. Relance la simulation." }, 409);
      if (!draftForSave) return json({ message: "Aucun ajustement applicable. Vérifie la marge et les montants." }, 422);
      const saved = await applyMonthAllocation(month, model.revision, draftForSave);
      return json(saved, saved.ok ? 200 : saved.reload ? 409 : 422);
    }
    let following = null;
    if (input.next && model.nextMonth && !input.split && "amount" in trial && typeof trial.amount === "number") {
      const next = mobileBudgetSummary(await allocationContext(auth, model.nextMonth), model.nextMonth);
      following = { month: next.month, before: next.margin, after: next.margin === null ? null : next.margin - trial.bankCost, partial: next.partial };
    }
    return json({ ...trial, following, revision: model.revision });
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Connecte-toi au budget." }, 401);
    if (error instanceof SyntaxError || error instanceof TypeError && error.message.startsWith("MOBILE_TRIAL_"))
      return json({ message: "Vérifie le montant, la date et les choix de la simulation." }, 422);
    if (error instanceof TypeError && error.message === "ALLOCATION_MONTH_CLOSED")
      return json({ message: "Ce mois est clôturé." }, 404);
    return json({ message: "Le budget est momentanément indisponible." }, 503);
  }
}

export const GET = (request: Request) => budget(request, false);
export const POST = (request: Request) => budget(request, true);
