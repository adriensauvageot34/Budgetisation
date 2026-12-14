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
import { attachPlannedPlaceLink, grossPlannedExpenseCost } from "@/server/phase2/planned-expenses";
import { editMobileCard, persistMobileOuting } from "@/server/phase2/mobile-outing-persistence";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import { projectMobileJourney } from "@/server/phase2/mobile-journey";
import { readBankStatementDates, readSavingsStatements } from "@/server/phase2/bank-statements";
import { mobileReplaceableCards, previewMobileReplacement, saveMobileReplacement } from "@/server/phase2/mobile-replacement";
import { maximumAllocation, readAllocationAmount } from "@/domain/phase2/month-allocation";
import { placeLink } from "@/domain/phase2/outing-agenda";
import { revalidatePath } from "next/cache";
import { mobileObjectives, prepareObjectives } from "@/server/phase2/mobile-objectives";

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

function fundingRoom(data: Awaited<ReturnType<typeof allocationContext>>, reading: ReturnType<typeof mobileBudgetSummary>) {
  const forecast = data.range ? Math.round(Number(data.range.usual) * 100) - reading.minimum : reading.free;
  return reading.free === null || forecast === null ? null : Math.min(reading.free, forecast);
}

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
      const [data, statements, bankReading] = await Promise.all([allocationContext(auth, month, false, true),
        readSavingsStatements(auth.context.household.householdId).catch(() => []),
        readBankStatementDates(auth.context.household.householdId, today, month)
          .catch(() => ({ accounts: [], commonThrough: undefined }))]);
      const reading = mobileBudgetSummary(data, month);
      const freshness = reading.home?.freshness;
      if (freshness && bankReading.commonThrough !== undefined && freshness.bankThrough !== bankReading.commonThrough) {
        const common = bankReading.commonThrough;
        const earlierReading = freshness.bankThrough;
        freshness.bankThrough = common === null || earlierReading === null ? null : common < earlierReading ? common : earlierReading;
        const bankThrough = freshness.bankThrough;
        if (bankThrough === null) delete freshness.newCards;
        else freshness.newCards = (data.cardScope?.expenses ?? []).filter(card => !card.context.cancelledAt
          && planningDate(auth.context.household!.timezone, new Date(card.createdAt)) > bankThrough).length;
      }
      const free = fundingRoom(data, reading);
      const journey = projectMobileJourney({ goals: data.savingsGoals, month, today, free, partial: reading.partial,
        bankThrough: reading.home?.freshness.bankThrough ?? null, statements, reservedProjects: data.saved ? data.draft.projects : [] });
      const yesterday = addCalendarDays(today, -1);
      const hour = Number(new Intl.DateTimeFormat("fr-FR", { timeZone: auth.context.household.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
      const nightHome = hour < 4 && month === current ? yesterday.startsWith(month)
        ? reading.home : await allocationContext(auth, yesterday.slice(0, 7), false, true, true).then(value => value.mobileHome, () => undefined)
        : undefined;
      const nightOutings = (nightHome?.toDeclare ?? []).filter(card => card.payable && ["meal", "outing"].includes(card.kind)
        && (card.endDate ?? card.date) === yesterday).slice(0, 3);
      const summary = { ...reading, objectives: mobileObjectives(data), forecastDetails: await data.mobileForecast?.(new URL(request.url).searchParams.get("board") === "1"), journey, replaceable: mobileReplaceableCards(data),
        nightOutings, bankAccounts: bankReading.accounts, householdName: auth.context.household.name,
        paymentScope: auth.context.household.householdId + ":" + auth.session.user.id,
        paymentPeople: auth.context.persons.filter(person => person.status === "active")
          .map(({ personId, displayName }) => ({ id: personId, label: displayName })) };
      if (summary.home && (summary.home.upcoming.length < 3 ||
        !summary.home.calendarEntries.some(row => row.kind !== "charge" && row.status === "planned" && (row.endDate ?? row.date) >= today)) && month === current && next !== current && forecastWindowMonths.includes(next)) {
        const upcoming = await allocationContext(auth, next, false, true)
          .then(data => data.mobileHome?.calendarEntries.filter(row => row.status === "planned" && row.kind !== "charge").slice(0, 3) ?? [], () => []);
        const focus = summary.home.focus;
        const currentEntries = [...summary.home.upcoming, ...summary.home.toDeclare];
        if (focus && !currentEntries.some(row => row.key === focus.key)) currentEntries.push(focus);
        return json({ ...summary, home: { ...summary.home,
          nextActivities: upcoming,
          ...mobileBudgetAgenda([...currentEntries, ...upcoming], today) } });
      }
      return json(summary);
    }
    const body = await request.text();
    if (body.length > 8192) return json({ message: "Simulation trop longue." }, 413);
    const raw = JSON.parse(body);
    if (raw && Object.hasOwn(raw, "scope") && raw.scope !== auth.context.household.householdId + ":" + auth.session.user.id)
      return json({ message: "Le foyer a changé. Recharge les prévisions." }, 409);
    if (raw && Object.hasOwn(raw, "objectives")) {
      if (raw.scope !== auth.context.household.householdId + ":" + auth.session.user.id)
        return json({ message: "Le foyer a changé. Recharge les prévisions." }, 409);
      const data = await allocationContext(auth, month);
      if (raw.revision !== data.revision) return json({ message: "Le mois a changé. Actualise les chiffres avant de reprendre." }, 409);
      const prepared = prepareObjectives(data, raw.objectives);
      if (!prepared.draft) return json({ message: prepared.error }, 422);
      if (raw.confirm !== true) return json(prepared.preview);
      if (prepared.preview.issue) return json({ message: prepared.preview.issue }, 422);
      const result = await applyMonthAllocation(month, data.revision, prepared.draft);
      return json(result, result.ok ? 200 : result.reload ? 409 : 422);
    }
    if (raw && Object.hasOwn(raw, "editCard")) {
      if (raw.scope !== auth.context.household.householdId + ":" + auth.session.user.id)
        return json({ message: "Recharge ce foyer." }, 409);
      const data = await allocationContext(auth, month, false, true);
      try {
        if (await editMobileCard(data, raw.editCard, auth.context.persons.filter(p => p.status === "active")))
          return json({ ok: true });
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
      return json({ message: "La carte a changé ou un champ est protégé. Actualise avant de réessayer." }, 409);
    }
    if (raw && Object.hasOwn(raw, "attachPlace")) {
      const input = raw.attachPlace;
      const link = placeLink.safeParse(input?.url);
      if (!link.success || typeof input.id !== "string" || typeof input.version !== "string")
        return json({ message: "Vérifie le lien et la carte." }, 422);
      const data = await allocationContext(auth, month, false, true);
      const scope = data.cardScope;
      const card = scope?.expenses.find(row => row.id === input.id);
      if (!scope || !card) return json({ message: "Cette carte est indisponible." }, 409);
      scope.assertIndependent(card.id);
      try {
        await attachPlannedPlaceLink(data.supabase, card, data.userId, link.data, input.version, scope.assertCurrent);
      } catch (error) {
        if (error instanceof TypeError && /STALE|INVALID/u.test(error.message))
          return json({ message: "La carte a changé. Vérifie le lieu avant de rattacher le lien." }, 409);
        throw error;
      }
      revalidatePath("/mois-a-venir");
      return json({ ok: true });
    }
    if (raw && Object.hasOwn(raw, "journeyScenario")) {
      const scenario = raw.journeyScenario;
      const additional = typeof scenario?.additional === "string" ? readAllocationAmount(scenario.additional) : null;
      const priority = scenario?.priority;
      if (additional === null || additional > maximumAllocation
        || priority !== undefined && (typeof priority !== "string" || !/^[\w:-]{1,120}$/u.test(priority)))
        return json({ message: "Vérifie le prix et le projet choisi." }, 422);
      const data = await allocationContext(auth, month, false, true);
      const reading = mobileBudgetSummary(data, month);
      return json(projectMobileJourney({ goals: data.savingsGoals, month, today, free: fundingRoom(data, reading),
        partial: reading.partial, bankThrough: reading.home?.freshness.bankThrough ?? null,
        reservedProjects: data.saved ? data.draft.projects : [], scenario: { additional, priority } }));
    }
    if (raw && Object.hasOwn(raw, "replacement")) {
      const data = await allocationContext(auth, month, false, true);
      if (raw.saveReplacement === true) {
        try {
          const result = await saveMobileReplacement(data, month, raw.replacement, raw.proof);
          if (!result) return json({ message: "Vérifie la carte et les données du mois." }, 409);
          if (!result.ok) return json({ ...result.preview, message: "L’impact a changé. Vérifie la nouvelle simulation." }, 409);
          revalidatePath("/mois-a-venir");
          revalidatePath("/objectifs");
          return json(result);
        } catch (error) {
          if (error instanceof TypeError && /STALE|INVALID|LINKED/u.test(error.message))
            return json({ message: "La carte a changé. Actualise la simulation." }, 409);
          throw error;
        }
      }
      const preview = await previewMobileReplacement(data, month, raw.replacement);
      if (!preview) return json({ message: "Vérifie le prix et la carte à remplacer." }, 422);
      if ("unavailable" in preview) return json({ message: "Ouvre la carte pour vérifier ses lignes et ses paiements." }, 409);
      return json(preview);
    }
    if (raw && Object.hasOwn(raw, "cardAction")) {
      if ((raw.cardAction !== "cancel" && raw.cardAction !== "move" && raw.cardAction !== "restore"
        && raw.cardAction !== "declare" && raw.cardAction !== "match")
        || raw.cardAction === "match" && (typeof raw.candidate !== "string" || !/^(?:OPERATION|PURCHASE_EVENT):[\w-]{1,100}$/.test(raw.candidate)) || typeof raw.id !== "string"
        || !raw.id || raw.id.length > 100 || typeof raw.version !== "string" || !raw.version || raw.version.length > 100
        || raw.cardAction === "move" && (typeof raw.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)))
        return json({ message: "Vérifie la carte et sa date." }, 422);
      const saved = await changeKanbanCard(month, raw.id, raw.version, raw.cardAction, raw.cardAction === "match" ? raw.candidate : raw.date);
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
      const draft = mobileOutingCard(id, input, preview, auth.context.persons.filter(person => person.status === "active"));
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
        const economic = "forecastAfter" in trial && trial.forecastAfter != null && next.monthPlan.forecast != null;
        const before = economic ? next.monthPlan.forecast : next.margin;
        following = { month: next.month, before, after: before === null ? null : before - trial.bankCost, partial: next.partial,
          basis: economic ? "forecast" : "allocation" };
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
