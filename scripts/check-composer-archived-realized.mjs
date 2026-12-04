import assert from "node:assert/strict";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";

const { ARCHIVED_REALIZED_MONTHS, isArchivedRealizedMonth, realizedComposerHref } = require("@/domain/phase2/planner/realized-month-entry");
const { forecastWindowMonths, globalAnalysisEntryHref, workspacePeriodHref } = require("@/app/mois-a-venir/month-entry");
const { realizedPlace, probableMerchantPlace } = require("@/server/phase2/planner/realized-places");
const { buildHistoricalRealizedContext } = require("@/server/phase2/planner/historical-realized-context");
const { detailedRealizedCards } = require("@/app/mois-a-venir/composer/realized-card-view");
const { groceryDetour, historicalPaymentParticipant } = require("@/server/phase2/planner/historical-realized-patterns");
const paymentInput = { bankLabel: "", subcategory: "", fixed: false, flow: "expense" };
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "netflix" }), "Manon");
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "uber_eats" }), "Couple");
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "suno", tags: ["Contexte:projet_suno_manon"] }), "Manon");
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "suno" }), undefined);
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "ornikar_assurances", subcategory: "assurances__assurance_automobile" }), "Manon");
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "promotrans", flow: "income", subcategory: "revenus__salaire_revenu_professionnel" }), "Manon");
assert.equal(historicalPaymentParticipant({ ...paymentInput, merchant: "", flow: "transfer", subcategory: "transferts__avance_personnelle" }), "Couple");

assert.equal(ARCHIVED_REALIZED_MONTHS.length, 11);
for (const month of ARCHIVED_REALIZED_MONTHS) assert.equal(realizedComposerHref(month), `/mois-a-venir/composer?month=${month}`);
assert.ok(["2026-03", "2026-04", "2026-05", "2026-06"].every(isArchivedRealizedMonth));
assert.equal(isArchivedRealizedMonth("2026-07"), false);
assert.equal(forecastWindowMonths.length, 17);
assert.equal(forecastWindowMonths[0], "2026-08");
assert.equal(forecastWindowMonths.at(-1), "2027-12");
assert.equal(globalAnalysisEntryHref(), "/analyse-globale");
assert.equal(globalAnalysisEntryHref("2026-07"), "/analyse-globale?month=2026-07");
assert.equal(globalAnalysisEntryHref("2027-09"), "/analyse-globale?month=2027-09");
assert.equal(globalAnalysisEntryHref("2027-10"), "/analyse-globale?month=2027-10");
assert.equal(globalAnalysisEntryHref("2028-01"), "/analyse-globale");
assert.equal(workspacePeriodHref("2025-08", "/analyse-globale"), "/mois-a-venir/composer?month=2025-08");
for (const month of ["2026-08", "2026-09", "2026-10", "2026-11"]) {
  assert.equal(workspacePeriodHref(month, "/analyse-globale"), realizedComposerHref(month));
  assert.equal(workspacePeriodHref(month, "/mois-a-venir/composer/calendrier"), `/mois-a-venir/composer/calendrier?month=${month}`);
}
assert.equal(workspacePeriodHref("2026-07", "/analyse-globale"), realizedComposerHref("2026-07"));
for (const month of [...ARCHIVED_REALIZED_MONTHS, "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]) {
  assert.equal(workspacePeriodHref(month, "/mois-a-venir/composer/bilan", "2026-12"), `/mois-a-venir/composer/bilan?month=${month}`);
}
assert.equal(workspacePeriodHref("2026-12", "/mois-a-venir/composer/bilan", "2026-12"), "/mois-a-venir?month=2026-12");
assert.equal(workspacePeriodHref("2027-09", "/mois-a-venir/composer/bilan", "2026-12"), "/mois-a-venir?month=2027-09");
assert.equal(workspacePeriodHref("2027-09", "/mois-a-venir/composer/calendrier"), "/mois-a-venir/composer/calendrier?month=2027-09");
assert.match(probableMerchantPlace("Maison Regnier", "Paiement par carte - X1111 MAISON REGNIER CHAUD")?.address ?? "", /Chaudes-Aigues/);

const person = { adrien: "person-a", manon: "person-m" };
const loc = "2025-10-18", next = "2025-10-19", before = "2025-10-17";
const places = [
  { place_id: "home", commune: "Montpellier", nom_canonique: "Domicile du foyer", private_place: true, adresse: "adresse privée" },
  { place_id: "fontes", commune: "Fontès", nom_canonique: "Lieu privé", private_place: true },
  { place_id: "servian", commune: "Servian", nom_canonique: "Lieu privé", private_place: true, adresse: "adresse privée" },
  { place_id: "shop", commune: "Servian", nom_canonique: "Magasin de test", private_place: false },
  { place_id: "site", commune: "Montpellier", nom_canonique: "Bureau de test", private_place: false },
];
const lookup = id => {
  const row = places.find(place => place.place_id === id);
  return row && realizedPlace(row, "confirmed");
};
assert.equal(lookup("home").address, undefined);
assert.equal(realizedPlace({ place_id: "venue", private_place: false, nom_canonique: "Domaine de la Clausade" }, "confirmed").town, "Mauguio");
assert.equal(realizedPlace({ place_id: "venue", private_place: true, nom_canonique: "Domaine de la Clausade" }, "confirmed"), undefined);
const serignan = realizedPlace({ place_id: "shop-a", private_place: false, nom_canonique: "Carrefour Sérignan", commune: "Sérignan" }, "confirmed");
assert.equal(serignan.address, "Route de Valras, 34410 Sérignan");
assert.match(new URL(serignan.mapsUrl).searchParams.get("query"), /Carrefour Sérignan.*34410/u);
const longchamp = { place_id: "shop-b", private_place: false, nom_canonique: "Le Longchamp – Valras", commune: "Valras-Plage" };
assert.equal(realizedPlace(longchamp, "confirmed").address, "31 rue Charles-Thomas, 34350 Valras-Plage");
assert.equal(realizedPlace({ ...longchamp, commune: "Autre commune" }, "confirmed").address, undefined);
const observed = (id, kind, start, end, ids = [], parent = null) => ({
  lifeEventId: id, activityId: kind, startDate: start, endDate: end, participantIds: ids, parentLifeEventId: parent,
  validationStatus: "Confirmé",
});
const events = [
  observed("visit-1", "visite_famille", before, loc, [person.adrien, person.manon]),
  observed("visit-2", "visite_famille", loc, next, [person.adrien, person.manon]),
  observed("shopping", "courses_alimentaires", next, next, [person.manon]),
  observed("work-site", "travail_site", before, before, [person.adrien]),
  observed("work-meal", "repas_restaurant", before, before, [person.adrien], "work-site"),
  observed("unpaid-lesson", "lecon_conduite", before, before, [person.adrien]),
  observed("night-out", "sortie_soiree", before, loc, [person.adrien]),
];
const eventPlaces = ["fontes", "servian", "shop", "site", "site", "site", "site"];
const details = events.map((event, index) => ({ life_event_id: event.lifeEventId, primary_place_id: eventPlaces[index] }));
const presence = [
  { personId: person.adrien, placeId: "fontes", localDate: before },
  { personId: person.manon, placeId: "fontes", localDate: before },
  { personId: person.adrien, placeId: "servian", localDate: loc },
  { personId: person.manon, placeId: "servian", localDate: loc },
  { personId: person.manon, placeId: "servian", localDate: next },
];
const leg = (id, date, origin, destination) => ({ legId: id, date, origin: { placeId: origin }, destination: { placeId: destination },
  vehicleId: "vehicle", source: { status: "CERTIFIED_SOURCE" }, time: {}, distanceKm: "30.00", estimatedFuelCost: "4.25" });
const trips = [leg("out", before, "home", "fontes"), leg("between", loc, "fontes", "servian"), leg("back", next, "servian", "home")];
const measuredLeg = (id, day, origin, destination, distance, cost, time) => ({
  ...leg(id, day, origin, destination), distanceKm: distance, estimatedFuelCost: cost,
  routeMethodRef: "method", time: { observedTime: `${day}T${time}:00` },
});
assert.deepEqual(groceryDetour(loc, lookup("shop"), [
  measuredLeg("in", loc, "home", "shop", "6.00", "0.60", "10:00"),
  measuredLeg("out", loc, "shop", "fontes", "4.00", "0.40", "10:40"),
  measuredLeg("direct", before, "home", "fontes", "8.00", "0.80", "10:00"),
]), { distance: "2.00", fuel: "0.20" });
const ctx = buildHistoricalRealizedContext(events.map((event, i) => ({
  event, title: event.lifeEventId, placeIds: [eventPlaces[i]], places: [lookup(eventPlaces[i])],
})), presence, trips, lookup, person);
assert.equal(ctx.rootId("visit-2"), "visit-1");
assert.equal(ctx.rootId("shopping"), "visit-1");
assert.equal(ctx.paymentEvent(next, lookup("shop")), "visit-1");
assert.equal(ctx.paymentEvent(next, lookup("site")), undefined);
assert.equal(ctx.purchaseTown(next, "Paiement par carte - X1111 Boutique Servian")?.town, "Servian");
assert.equal(ctx.purchaseTown(next, "Paiement par carte - X1111 Boutique Fontès"), undefined);
assert.equal(ctx.purchaseTown(next, "Paiement par carte - X1111 Amazon Servian"), undefined);
assert.equal(ctx.familyParticipant(loc, "servian"), "Couple");
assert.equal(ctx.familyParticipant(next, "servian"), "Manon");
assert.deepEqual(ctx.assignedLegs().result.get("visit-1").map(row => row.legId), ["out", "between", "back"]);

const shortVisit = { event: observed("day-visit", "visite_famille", loc, loc, [person.manon]),
  title: "Visite", placeIds: ["servian"], places: [lookup("servian")] };
const familyStay = { event: observed("long-stay", "visite_famille", before, next, [person.manon]),
  title: "Séjour", placeIds: ["fontes"], places: [lookup("fontes")] };
const familyContext = checkedLegs => buildHistoricalRealizedContext([familyStay, shortVisit], [], checkedLegs, lookup, person);
assert.equal(familyContext(trips).rootId("day-visit"), "long-stay");
assert.equal(familyContext(trips).assignedLegs().result.get("long-stay").length, 3);
assert.equal(familyContext([]).rootId("day-visit"), "day-visit");

const bank = [
  ["coffee-1", before, "-1.40", "Café test", "alimentation__cafe_au_travail", null],
  ["coffee-2", before, "-1.40", "Café test", "alimentation__cafe_au_travail", null],
  ["meal", before, "-6.00", "Déjeuner test", "alimentation__boulangerie", "site"],
  ["shop", next, "-34.00", "Courses test", "alimentation__courses_alimentaires", "shop"],
  ["ride", loc, "-10.00", "Uber", "transport_voiture__vtc_taxi", null],
].map(([id, date, amount, label, subcat, place]) => ({
  operationId: id, bankAmount: amount, preciseType: id === "meal" ? "Repas du midi au travail" : undefined,
  raw: { flux: "Dépense", date_transaction_precision: "Jour exact", date_transaction_reelle: date, subcategory_id: subcat,
    ...(id === "ride" ? { merchant_id: "merchant-ride" } : {}),
    ...(id === "coffee-1" ? { moment_id: "moment-stay" } : {}) },
  row: { bankDate: date, bankLabel: label, category: { id: "food", label: "Alimentation" }, subcategory: { id: subcat, label },
    canonicalPlace: place ? { id: place } : undefined, ...(id === "ride" ? { merchant: { id: "merchant-ride", label: "Uber" } } : {}) },
}));
const labels = {
  categoryKeys: new Map([["food", "alimentation"]]), subcategoryKeys: new Map(bank.map(item => [item.row.subcategory.id, item.row.subcategory.id])),
  merchantIdentity: new Map(), placeIds: bank.flatMap(item => item.row.canonicalPlace?.id ?? []), merchantKeys: new Map([["merchant-ride", "uber"]]),
};
let reviewFixture;
let externalOperationReads = 0;
class Repo {
  async loadRealizedReview() { return reviewFixture; }
  async loadOperationsByIds(ids) {
    externalOperationReads++;
    return ids.includes("earlier-refund") ? [{ operationId: "earlier-refund", bankDate: "2025-09-17", bankAmount: "3.00", label: "Avoir test" }] : [];
  }
  async loadOperationsByBankRange() { return bank; }
  async loadEconomicFacts() { return []; }
  async loadActivityOccurrences() { return events; }
  async loadLifeEventRecords() { return details; }
  async loadLifeEventLocalizationRows() { return []; }
  async loadRealizedMerchantPlaceAliases() { return []; }
  async loadFinancialLinkRowsByOperationIds() {
    return [
      { operation_id: "meal", life_event_id: "work-meal", relation_type: "Paiement_activite" },
      { operation_id: "coffee-1", life_event_id: "visit-1", relation_type: "Effectue_pendant", validation_status: "Confirmé" },
    ];
  }
  async loadMomentLifeEventRowsByLifeEventIds() {
    return [{ moment_id: "moment-stay", life_event_id: "visit-1", relation_type: "Événement principal" }];
  }
  async loadActivityCausalFinancialLinkRows() { return []; }
  async loadMobilityLegFacts() { return trips; }
  async loadLifeEventParticipationRows() {
    return [{ life_event_id: "night-out", person_id: person.adrien, participation_status: "Déduite",
      start_at: "2025-10-17T21:00:00+02:00", end_at: "2025-10-18T03:00:00+02:00" }];
  }
  async loadRealizedOperationTags() { return []; }
  async loadRealizedProductPeople() { return []; }
  async loadPlaceVisits() { return presence; }
  async loadEntityRows() { return places; }
}
const stubs = {
  "@/server/canonical/repository": { CanonicalRepository: Repo },
  "@/server/canonical/client": { createCanonicalReadClient: () => ({}) },
  "@/server/canonical/context": { createAuthorizedRuntimeContext: () => ({}) },
  "@/server/query/sources/shared": { operationFromCanonicalRow: row => row },
  "@/server/query/sources/operations": { buildOperationRow: op => op.row, groupFactsByOperation: () => new Map(),
    loadOperationReferenceLabels: async () => labels },
};
const originalLoad = Module._load;
Module._load = (name, ...args) => stubs[name] ?? originalLoad.call(Module, name, ...args);
const { readRealizedMonth, readRealizedCalendarSource } = require("@/server/phase2/planner/realized-month");
const bootstrap = { household: { householdId: "test", timezone: "Europe/Paris" },
  persons: [{ personId: person.adrien, displayName: "Adrien Test" }, { personId: person.manon, displayName: "Manon Test" }] };
const basisEntries = new Map();
const basis = { async read(source, readLive) {
  if (!basisEntries.has(source)) basisEntries.set(source, await readLive());
  return basisEntries.get(source);
} };
const board = await readRealizedMonth(bootstrap, "2025-10", basis);
const calendarSource = await readRealizedCalendarSource(bootstrap, "2025-10", basis);
reviewFixture = { version: 1, cards: [{
  id: "review-split", label: "Sortie test individualisée", date: next, activity: "activite_loisir",
  participant: "Manon", operationIds: ["shop"], legIds: ["back"],
  references: [{ id: "earlier-refund", role: "Avoir d’un autre mois" }],
  groups: { shop: "Achat de la sortie" }, notes: ["Trajet documenté"],
}], participants: { shop: "Couple" }, purchaseActors: { shop: "Courses faites par Manon" } };
const reviewed = await readRealizedMonth(bootstrap, "2025-10", basis);
assert.equal(externalOperationReads, 1);
const reviewedCalendarSource = await readRealizedCalendarSource(bootstrap, "2025-10", basis);
assert.equal(externalOperationReads, 1, "Calendar does not read references to payments in other months");
Module._load = originalLoad;
assert.deepEqual(reviewed.totals, board.totals);
assert.deepEqual(reviewed.cards.flatMap(card => card.payments.map(payment => payment.id)).sort(),
  board.cards.flatMap(card => card.payments.map(payment => payment.id)).sort());
const splitCard = reviewed.cards.find(card => card.id === "review-split");
assert.equal(splitCard.amount, "-34.00");
assert.equal(splitCard.participant, "Manon");
assert.equal(splitCard.payments[0].participant, "Couple");
assert.equal(splitCard.payments[0].reviewActor, "Courses faites par Manon");
assert.equal(splitCard.payments[0].reviewGroup, "Achat de la sortie");
assert.deepEqual(splitCard.reviewReferences.map(line => [line.role, line.date, line.amount]), [["Avoir d’un autre mois", "2025-09-17", "3.00"]]);
assert.deepEqual(splitCard.carTrip.legIds, ["back"]);
assert.deepEqual(reviewed.cards.find(card => card.id === "event-visit-1").carTrip.legIds, ["out", "between"]);
assert.equal(board.operationCount, bank.length);
assert.ok(!board.cards.some(card => card.id === "events-lecon_conduite"));
assert.equal(board.totals.expense.amount, "-52.80");
assert.deepEqual(board.cards.flatMap(card => card.payments.map(payment => payment.id)).sort(), bank.map(item => item.operationId).sort());
const work = board.cards.find(card => card.work);
assert.equal(work.work.items.length, 2);
assert.equal(work.work.items.find(item => item.label === "Café test").count, 2);
assert.equal(work.work.items.find(item => item.label === "Déjeuner test").amount, "-6.00");
assert.equal(work.places[0].label, "Bureau de test");
const weekend = board.cards.find(card => card.carTrip);
assert.equal(weekend.endDate, next);
assert.equal(weekend.carTrip.estimatedFuel, "12.75");
assert.equal(weekend.carTrip.legs.find(row => row.id === "back").participant, "Manon");
assert.equal(weekend.carTrip.legs.find(row => row.id === "back").driver, "Manon");
assert.equal(weekend.payments[0].id, "shop");
assert.equal(weekend.payments[0].shopper, "Manon");
assert.equal(weekend.payments[0].participant, "Couple");
const night = board.cards.find(card => card.id === "event-night-out");
assert.equal(night.participant, "Couple");
assert.equal(night.payments[0].id, "ride");
assert.match(night.mobilityNote, /Uber probablement associé/u);
assert.equal(weekend.amount, "-34.00");
assert.equal(weekend.relatedPayments[0].id, "coffee-1");
assert.equal(weekend.occurrences.length, 2);
assert.equal(detailedRealizedCards(weekend).length, 1);
assert.equal(detailedRealizedCards(work).length, 1);
const { ArchivedRealizedMonth } = require("@/app/mois-a-venir/composer/archived-realized-month");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} }, createElement(ArchivedRealizedMonth, { board })));
const reviewedHtml = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} },
  createElement(ArchivedRealizedMonth, { board: reviewed, initialCardId: splitCard.id })));
assert.match(reviewedHtml, /Avoir test/);
assert.match(reviewedHtml, /Voir le mois bancaire/);
assert.match(html, /Bilan financier du mois/);
assert.doesNotMatch(html, /5 opérations bancaires/);
assert.match(html, /href="\/mois-a-venir\/composer\/calendrier\?month=2025-10"/);
assert.match(html, /href="\/mois-a-venir\/composer\/bilan\?month=2025-10"/);
assert.doesNotMatch(html, /Choisir un mois|Mois précédent|Mois suivant/);
assert.doesNotMatch(html, /Modifier dans le brouillon|Enregistrer le Plan/);
const ski = { ...weekend, id: "event-ski", date: "2026-02-26", endDate: "2026-03-01", label: "Séjour ski" };
const march = { ...board, month: "2026-03", cards: [ski] };
const marchHtml = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} },
  createElement(ArchivedRealizedMonth, { board: march, initialCardId: ski.id })));
assert.match(marchHtml, /href="\/mois-a-venir\/composer\?month=2026-02&amp;carte=event-ski"/);
assert.match(marchHtml, /Paiements et trajets de mars 2026/);
const trip = { ...weekend, id: "event-spring-trip", date: "2026-03-31", endDate: "2026-04-01", label: "Déplacement professionnel" };
const aprilHtml = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} },
  createElement(ArchivedRealizedMonth, { board: { ...board, month: "2026-04", cards: [trip] }, initialCardId: trip.id })));
assert.match(aprilHtml, /href="\/mois-a-venir\/composer\?month=2026-03&amp;carte=event-spring-trip"/);

const { julyPilotForecast, projectJulyPilot } = require("@/server/phase2/planner/july-pilot");
const { RealizedComposerMonth } = require("@/app/mois-a-venir/composer/realized-month");
const { realizedBoardOverview } = require("@/app/mois-a-venir/composer/realized-overview");
const { realizedColumnWindow, preserveRealizedRailOffset } = require("@/app/mois-a-venir/composer/realized-rail-layout");
assert.deepEqual(realizedColumnWindow(0, 740, 244, 25), { first: 0, last: 5 });
assert.deepEqual(realizedColumnWindow(5100, 740, 244, 25), { first: 18, last: 24 });
assert.equal(preserveRealizedRailOffset(980, 740, {
  step: 244, packing: { columns: 14, positions: { event: { column: 4 } } },
}, {
  step: 244, packing: { columns: 15, positions: { event: { column: 5 } } },
}), 1224);
const dense = { ...board, cards: Array.from({ length: 120 }, (_, index) => ({
  id: `dense-${index}`, label: `Dépense ${index}`, amount: "-1.00",
  section: "daily", art: { iconKey: "activity" }, payments: [],
})), groups: [], categoryCards: undefined };
const denseHtml = renderToStaticMarkup(createElement(RealizedComposerMonth, realizedBoardOverview(dense)));
assert.equal([...denseHtml.matchAll(/data-realized-card="/gu)].length, 18);
assert.match(denseHtml, /120 cartes/u);
const { matches, searchText, paymentPresentation, usefulMobilityNote } = require("@/app/mois-a-venir/composer/realized-card-text");
const { unpackRealizedOverview } = require("@/app/mois-a-venir/composer/realized-overview-wire");
const { overview: packed, initialDetail: linkedDetail } = realizedBoardOverview(reviewed, splitCard.id);
const compact = unpackRealizedOverview(packed);
assert.equal(linkedDetail.card.id, splitCard.id);
assert.equal(realizedBoardOverview(reviewed).initialDetail, undefined);
assert.equal(compact.flatKeys.length, reviewed.cards.flatMap(detailedRealizedCards).length);
assert.equal(compact.categoryKeys.length, (reviewed.categoryCards ?? reviewed.cards).length);
const compactCard = compact.cards[linkedDetail.key];
assert.equal(compactCard.amount, splitCard.amount);
assert.ok(compactCard.search.some(line => matches(line, searchText("Avoir test").split(" "))));
assert.ok(!("payments" in compactCard) && !("occurrences" in compactCard)
  && !("reviewNotes" in compactCard) && !("reviewReferences" in compactCard));
assert.deepEqual(compactCard.flowKinds, ["expense"]);
const attendeeEventId = "10000000-0000-4000-8000-000000000001";
const { realizedEventAttendees } = require("@/server/phase2/planner/realized-review");
assert.deepEqual(realizedEventAttendees({
  eventAttendees: { [attendeeEventId]: ["Adrien", " Invité de test ", "Adrien", null], invalid: ["Autre"] },
}), [[attendeeEventId, ["Adrien", "Invité de test"]]]);
const attendeeCard = { ...splitCard, attendees: ["Adrien", "Invité de test"], keepPaymentsTogether: true };
const attendeeBoard = { ...board, cards: [attendeeCard], groups: [], categoryCards: undefined,
  julyPortraits: { Adrien: "/api/persona-portrait/adrien" },
  guestPortraits: { "Invité de test": "/api/persona-portrait/guest-test" } };
const attendeeOverview = realizedBoardOverview(attendeeBoard, attendeeCard.id);
const attendeeSummary = unpackRealizedOverview(attendeeOverview.overview).cards[`flat:${attendeeCard.id}`];
assert.deepEqual(attendeeSummary.attendees, attendeeCard.attendees);
assert.ok(attendeeSummary.search.some(line => matches(line, searchText("Invité de test").split(" "))));
const attendeeHtml = renderToStaticMarkup(createElement(RealizedComposerMonth, attendeeOverview));
assert.match(attendeeHtml, /data-realized-participant="Invité de test"/u);
assert.match(attendeeHtml, /src="\/api\/persona-portrait\/guest-test"/u);
const movement = { flow: "transfer", amount: "-700.00", label: "Personne test", components: [] };
assert.deepEqual(paymentPresentation(movement), { title: "Virement envoyé", context: "Vers Personne test" });
assert.deepEqual(paymentPresentation({ ...movement, flow: "income", category: "Salaire / revenu professionnel", participant: "Adrien" }),
  { title: "Salaire · Personne test", context: "Bénéficiaire · Adrien" });
assert.deepEqual(paymentPresentation({ ...movement, flow: "expense", label: "Boutique", category: "Contenu connu – analyse par composants",
  components: [{ label: "Matériel photo" }] }), { title: "Boutique", context: "Matériel photo" });
assert.equal(usefulMobilityNote("Tram habituel · 0 € estimé"), undefined);
assert.equal(usefulMobilityNote("Voiture · 10,00 € estimés"), "Voiture · 10,00 € estimés");
const julyPayment = (id, date, amount, flow = "expense", activityDate) => ({
  id, date, activityDate, label: id, bankLabel: `Bancaire ${id}`, amount, flow, components: [],
});
const julyCards = [
  { id: "fixed", label: "Charges", section: "fixed", art: { iconKey: "home" }, payments: [
    julyPayment("Électricité", "2026-07-15", "-60.00"),
    julyPayment("Internet", "2026-07-16", "-25.00"),
  ] },
  { id: "outing", label: "Sortie passée", section: "events", art: { iconKey: "activity" }, date: "2026-07-13", payments: [] },
  { id: "late", label: "Restaurant", section: "events", art: { iconKey: "restaurant" }, date: "2026-07-14",
    payments: [julyPayment("Repas", "2026-07-17", "-28.00", "expense", "2026-07-14")] },
  { id: "salary", label: "Salaire", section: "flows", art: { iconKey: "savings" },
    payments: [julyPayment("Salaire", "2026-07-01", "1500.00", "income")] },
  { id: "outing-later", label: "Sortie prévue sans montant", section: "events", art: { iconKey: "activity" }, date: "2026-07-18", payments: [] },
  { id: "undated", label: "Sortie sans date", section: "events", art: { iconKey: "activity" }, payments: [] },
];
const july = projectJulyPilot({ ...board, month: "2026-07", cards: julyCards, groups: [], categoryCards: undefined });
const julyForecast = julyPilotForecast(july, "1000.00");
assert.equal(july.operationCount, 2);
assert.equal(july.totals.expense.amount, "-60.00");
assert.equal(july.net, "1440.00");
assert.equal(julyForecast.plannedFixed, "-25.00");
assert.equal(julyForecast.pendingExpenses, "-28.00");
assert.equal(julyForecast.projectedNet, "1415.00");
assert.equal(julyForecast.projectedCash, "975.00");
assert.equal(july.cards.flatMap(detailedRealizedCards).filter(({ card }) => card.pilotStatus === "planned" && card.amount === null).length, 1);
assert.equal(july.cards.find(card => card.id === "outing-pilot-pending").pilotStatus, "pending");
assert.equal(july.cards.find(card => card.id === "undated-pilot-undated").pilotStatus, "undated");
assert.equal(july.cards.flatMap(card => card.payments).length, 4);
assert.equal(julyPilotForecast(july, null).projectedCash, null);
const pilotHtml = renderToStaticMarkup(createElement(RealizedComposerMonth, {
  ...realizedBoardOverview(july, "late-pilot-pending"), pilot: true, initialCardId: "late-pilot-pending",
}));
assert.match(pilotHtml, /data-pilot-status="confirmed"/u);
assert.match(pilotHtml, /data-pilot-status="pending"/u);
assert.match(pilotHtml, /data-pilot-status="planned"/u);
assert.match(pilotHtml, /Filtrer par type d’opération/u);
assert.match(pilotHtml, /Montant à confirmer/u);
assert.match(pilotHtml, /Éléments budgétés/u);
assert.doesNotMatch(pilotHtml, /Bancaire Repas/u);
const { julyBankBridge, readJulyBudget, presentJulyBudgetJourney, withJulySavings } = require("@/server/phase2/planner/july-budget");
const { forecastBudgetReading } = require("@/server/phase2/forecast-budget-presentation");
const { reconstructedId } = require("@/domain/phase2/planner/realized-month-entry");
const { reconstructJulyDraft } = require("@/server/phase2/planner/reconstruct-july-draft");
const { componentId } = require("@/domain/phase2/planner/identity");
const julySource = { ...board, month: "2026-07", cards: julyCards, groups: [], categoryCards: undefined };
const historyMonths = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
const julyEvidence = {
  history: { startMonth: "2025-07", endMonth: "2026-06", mobilityLegs: [], economicEntries: historyMonths.flatMap(month => [
    { operationId: month + "-shop", date: month + "-19", amount: "120.00", subcategory: "Courses alimentaires" },
    { operationId: month + "-fuel", date: month + "-22", amount: "90.00", subcategory: "Carburant" },
  ]) },
  currentEconomicEntries: [], currentMobilityLegs: [], observedThrough: "2026-07-15",
  personNamesById: {}, completeMonthsBySource: { BANK: historyMonths },
};
const julyGlass = readJulyBudget(julySource, july, julyEvidence, null);
assert.deepEqual(julyGlass.rows.find(row => row.key === "fuel").balance, { low: "90.00", central: "90.00", high: "90.00" });
const withPartialImports = readJulyBudget(julySource, july, { ...julyEvidence, completeMonthsBySource: {} }, null);
assert.equal(withPartialImports.rows.find(row => row.key === "fuel").balance.central, "90.00");
assert.equal(withPartialImports.rows.find(row => row.key === "fuel").partialEstimate, true);
assert.equal(julyGlass.fixedPlanned, "25.00");
assert.equal(julyGlass.fixedConfirmed, "60.00");
assert.equal(julyGlass.pending.find(line => line.label === "Repas").amount, "28.00");
assert.equal(julyGlass.rows.find(row => row.key === "other").reserved, "28.00");
const semanticState = reconstructJulyDraft(julySource);
const workFixture = {
  id: "work-fixture", date: "2026-07-09", label: "Travail sur site", section: "events", art: { iconKey: "activity" },
  payments: [julyPayment("Repas du travail", "2026-07-09", "-10.00")],
  work: { name: "Personne test", participant: { kind: "HOUSEHOLD_PERSON", personId: "a1234567-1111-4111-8111-111111111111" }, mode: "onsite", items: [] },
};
assert.doesNotThrow(() => reconstructJulyDraft({ ...julySource, cards: [...julySource.cards, workFixture] }));
const fixedRoot = semanticState.contexts.find(context => context.contextOccurrenceId === reconstructedId(julySource.month, "fixed"));
const savedItems = fixedRoot.slotSelections.item.items;
const savedComponents = savedItems.map((item, index) => ({
  componentId: componentId(fixedRoot.contextOccurrenceId, "item", item.selectionId), contextOccurrenceId: fixedRoot.contextOccurrenceId,
  externalEntryId: null, label: item.label, plannedDate: null, evaluation: { economicAmount: index === 0 ? "1000.00" : "40.00" },
}));
const newId = reconstructedId(julySource.month, "fixture-new-intention");
const newComponent = { componentId: "fixture-new", contextOccurrenceId: newId, externalEntryId: null, label: "Nouvel achat",
  plannedDate: "2026-07-21", evaluation: { economicAmount: "12.00" }, binding: { relation: "EXTRA_TO_SLOT" } };
const savedDraft = {
  semanticState: { ...semanticState, contexts: [...semanticState.contexts, { contextOccurrenceId: newId, fields: { plannedDate: "2026-07-21" }, templateKey: "purchase" }] },
  board: { contexts: [{ contextOccurrenceId: fixedRoot.contextOccurrenceId, label: fixedRoot.fields.label }] },
  preview: { compiled: { components: [...savedComponents, newComponent], contexts: [{
    contextOccurrenceId: fixedRoot.contextOccurrenceId, componentSlots: [{ slotKey: "item", selections: savedItems }],
  }] } },
};
const revisedGlass = readJulyBudget(julySource, july, julyEvidence, savedDraft);
assert.equal(revisedGlass.fixedConfirmed, "60.00");
assert.equal(revisedGlass.fixedPlanned, "40.00");
assert.equal(revisedGlass.rows.find(row => row.key === "other").priced, "12.00");
assert.equal(Number(revisedGlass.strictMinimum) - Number(julyGlass.strictMinimum), 15);
assert.equal(Number(revisedGlass.totalExpenses.central) - Number(julyGlass.totalExpenses.central), 27);
const realJuly = readJulyBudget(julySource, july, julyEvidence, savedDraft, [], [], "realized");
assert.equal(realJuly.recordedExpenses, "60.00");
assert.equal(realJuly.fixedPlanned, "25.00", "The booked amount replaces the draft amount");
assert.equal(realJuly.planned.find(line => line.label === "Repas").date, "2026-07-17");
assert.ok(!realJuly.planned.some(line => line.label === "Nouvel achat"), "Unpaid draft-only rows do not raise realized expenses");
assert.ok(realJuly.rows.every(row => row.balance === null && row.reserved === "0.00"));
assert.deepEqual(realJuly.totalExpenses, { low: "113.00", central: "113.00", high: "113.00" });
const replayJourney = presentJulyBudgetJourney(withJulySavings(realJuly, "100.00"));
assert.equal(replayJourney.evidence.fixed.laterPaid, "25.00");
assert.equal(forecastBudgetReading(replayJourney.amounts).at(-1).remaining, replayJourney.amounts.margin);
const transferIn = { ...julyPayment("Virement reçu", "2026-07-22", "35.00"), flow: "transfer" };
const transferOut = { ...julyPayment("Virement sortant", "2026-07-22", "-100.00"), flow: "transfer" };
const transferSource = {
  ...julySource,
  totals: { expense: { amount: "-113.00", count: 3 }, income: { amount: realJuly.projectedIncome, count: 1 },
    refund: { amount: "0.00", count: 0 }, transfer: { amount: "-65.00", count: 2 }, other: { amount: "0.00", count: 0 } },
  cards: [...julySource.cards, { id: "fixture-transfers", section: "flows", payments: [transferIn, transferOut, transferIn] }],
};
const transferReplay = readJulyBudget(transferSource, july, julyEvidence, null, [], [], "realized");
const bridge = julyBankBridge(withJulySavings(transferReplay, "100.00"));
assert.equal(bridge.breakdown.incoming, "35.00");
assert.equal(bridge.breakdown.outgoing, "-100.00");
assert.equal(bridge.breakdown.lines.length, 2, "Regrouped transfers count once");
assert.equal(bridge.adjustment, "35.00", "Savings already deducted by the budget are counted once");
assert.equal(bridge.unreconciled, "0.00");
assert.equal(julyBankBridge(julyGlass), null, "Later bank transfers never leak into the estimate");
const reviewedJulySource = { ...julySource, cards: julySource.cards.map(card => card.id === "fixed" ? {
  ...card, id: "review-fixed", payments: card.payments.map(payment => ({ ...payment, julyOriginalCardId: card.id })),
} : card) };
const reviewedJulyBudget = readJulyBudget(reviewedJulySource, projectJulyPilot(reviewedJulySource), julyEvidence, savedDraft);
assert.equal(reviewedJulyBudget.fixedConfirmed, "60.00");
assert.equal(reviewedJulyBudget.fixedPlanned, "40.00");
assert.deepEqual(reviewedJulyBudget.final, revisedGlass.final, "Reviewed grouping must not turn paid draft entries into future expenses");
const undatedGlass = readJulyBudget(julySource, july, julyEvidence, {
  semanticState: { ...semanticState, contexts: [...semanticState.contexts, { contextOccurrenceId: newId, fields: {}, templateKey: "purchase" }] },
  board: { contexts: [] },
  preview: { compiled: { components: [{ ...newComponent, plannedDate: null }], contexts: [] } },
});
assert.equal(undatedGlass.plannedCards.find(item => item.date === null)?.knownAmount, "12.00");
assert(!undatedGlass.plannedCalendar.length);
const grocery = { id: "careful-groceries", label: "Courses", section: "daily", art: { iconKey: "groceries" },
  payments: [{ ...julyPayment("Courses prévues", "2026-07-19", "-1.00"), category: "Courses alimentaires" }] };
const julyWithGroceries = { ...julySource, cards: [...julySource.cards, grocery] };
const stockedGlass = readJulyBudget(julyWithGroceries, projectJulyPilot(julyWithGroceries), julyEvidence, null);
const usualGroceries = julyGlass.rows.find(row => row.key === "groceries");
const coveredGroceries = stockedGlass.rows.find(row => row.key === "groceries");
assert.equal(coveredGroceries.priced, "1.00");
assert.equal(Number(coveredGroceries.balance.central), Math.max(Number(usualGroceries.balance.central) - 1, 0));
assert.equal(Number(coveredGroceries.total.central), Math.max(Number(usualGroceries.total.central), 1));
const groceryJourney = presentJulyBudgetJourney(stockedGlass);
assert.equal(groceryJourney.amounts.groceries, coveredGroceries.total.central);
assert.equal(forecastBudgetReading(groceryJourney.amounts).at(-1).remaining, stockedGlass.final.central);
const classifiedJuly = { ...julySource, cards: [...julySource.cards,
  { ...grocery, id: "garage", label: "Réparation voiture", section: "events", date: "2026-07-07",
    payments: [julyPayment("Réparation", "2026-07-22", "-180.00")] },
  { ...grocery, id: "licence", label: "Permis de conduire",
    payments: [julyPayment("Permis", "2026-07-10", "-155.00")] },
  { ...grocery, id: "leisure", label: "Sortie kayak", section: "events", date: "2026-07-23",
    payments: [julyPayment("Kayak", "2026-07-23", "-27.00")] },
] };
const classified = readJulyBudget(classifiedJuly, projectJulyPilot(classifiedJuly), julyEvidence, null);
const classifiedAmounts = presentJulyBudgetJourney(classified).amounts;
const reservedJuly = withJulySavings(classified, "1200.00");
const reservedJourney = presentJulyBudgetJourney(reservedJuly);
assert.equal(reservedJourney.amounts.savings, "1200.00");
assert.equal(Number(classified.final.central) - Number(reservedJuly.final.central), 1200);
assert.deepEqual(reservedJuly.totalExpenses, classified.totalExpenses);
assert.equal(classified.rows.find(row => row.key === "vehicle-maintenance").reserved, "180.00");
assert.equal(classifiedAmounts.license, "155.00");
assert.equal(classifiedAmounts.leisure, "27.00");
assert.equal(forecastBudgetReading(classifiedAmounts).at(-1).remaining, classified.final.central);
const groceryOwner = stockedGlass.planned.find(line => line.label === "Courses prévues").owner;
const withinJuly = readJulyBudget(julyWithGroceries, projectJulyPilot(julyWithGroceries), julyEvidence, null,
  [{ id: groceryOwner, date: "2026-07-23" }]);
assert.deepEqual(withinJuly.final, stockedGlass.final);
assert.equal(withinJuly.plannedCalendar.find(item => item.category === "groceries").date, "2026-07-23");
const toAugust = readJulyBudget(julyWithGroceries, projectJulyPilot(julyWithGroceries), julyEvidence, null,
  [{ id: groceryOwner, date: "2026-08-01" }]);
assert.equal(toAugust.movedToNext, "1.00");
assert.deepEqual(toAugust.final, julyGlass.final);
const { observedCalendarItems } = require("@/app/mois-a-venir/composer/calendrier/calendar-data");
const julyCalendar = observedCalendarItems(july, true);
assert.equal(julyCalendar.find(item => item.label === "Électricité").composerStatus, "confirmed");
assert.equal(julyCalendar.find(item => item.label === "Sortie passée").composerStatus, "pending");
assert.ok(julyCalendar.filter(item => item.amount !== null).every(item => item.date <= "2026-07-15"));
assert.equal(julyCalendar.filter(item => item.amount !== null).length, 1);
const historicalCalendar = observedCalendarItems(board, false);
assert.deepEqual(observedCalendarItems(calendarSource, false), historicalCalendar);
assert.deepEqual(observedCalendarItems(reviewedCalendarSource, false), observedCalendarItems(reviewed, false));
assert.equal(historicalCalendar.filter(item => item.amount !== null).length, board.totals.expense.count);
console.log("PASS: eleven realized months, work cafés, family stays, cross-month event links, confirmed venue addresses, and consistent bank totals");
