import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forecast, inputs, referenceEvidence } from "./check-phase2-october-contract.mjs";
import { planningHarness, value, item } from "./lib/planned-actions-harness.mjs";
// Preserve every temporal assertion and action parity under the explicit temporal mode.
process.env.PHASE2_FORECAST_TEMPORAL_MODE = "AS_OF_TEMPORAL";
const require = createRequire(import.meta.url);
require.extensions[".css"] = module => { module.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? undefined : String(key) }); };
require.extensions[".tsx"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }, fileName: filename,
}).outputText, filename);
const { defaultMonthInputs, deriveMonthScenario, simulatePlannedExpenseScenario } = require("../src/server/phase2/month-scenario.ts");
const { forecastRemainingMonth } = require("../src/server/phase2/remaining-month-forecast.ts");
const { sourceCoverage, FORECAST_SOURCES } = require("../src/server/phase2/forecast-opportunities.ts");
const { projectPlannedExpenseImpact } = require("../src/server/phase2/planned-impact.ts");
const { projectMonthCalendar, projectPlannedExpenseCards } = require("../src/app/mois-a-venir/planned-expenses-projection.ts");
const months = Array.from({length:12},(_,i)=>new Date(Date.UTC(2025,9+i,1)).toISOString().slice(0,7));
const rows = [], legs = [];
const add = (month, day, subcategory, amount, person=null, preciseType=null) => rows.push({
  operationId:randomUUID(),date:`${month}-${String(day).padStart(2,"0")}`,subcategory,amount,person,preciseType,merchant:null });
for (const month of months) {
  for (const day of [2,6,10,16,22,27]) add(month,day,"Courses alimentaires","50.00");
  for (const day of [5,12,19,26]) add(month,day,"Bureau de tabac / presse","30.00");
  for (const day of [8,24]) add(month,day,"Restaurant","30.00");
  const weekdays = Array.from({length:28},(_,i)=>i+1).filter(d=>![0,6].includes(new Date(`${month}-${String(d).padStart(2,"0")}T12:00:00Z`).getUTCDay()));
  for (const day of weekdays.slice(0,5)) {
    add(month,day,"Boulangerie","6.00","Adrien","Repas du midi au travail");
    add(month,day,"Boulangerie","5.00","Manon","Repas du midi au travail");
    add(month,day,"Café au travail","2.00");
  }
  for (const day of weekdays) {
    const date=`${month}-${String(day).padStart(2,"0")}`;
    legs.push({date,origin:"Domicile Adrien & Manon",destination:"Promotrans – Montpellier",fuelCost:"1.00"},
      {date,origin:"Promotrans – Montpellier",destination:"Domicile Adrien & Manon",fuelCost:"1.00"});
  }
}
add("2026-09",30,"Courses alimentaires","6000.00"); // Atypical month is not the high scenario.
const evidence = { history:{startMonth:"2025-10",endMonth:"2026-09",economicEntries:rows,mobilityLegs:legs},
  currentEconomicEntries:[],currentMobilityLegs:[],observedThrough:"2026-10-20",personNamesById:{adrien:"Adrien"} };
const live = {...forecast,predictionEvidence:evidence};
// Decay is certifiable only with source proof. Uncovered past is tested separately.
const plan = (date="2026-10-01",projects=[],f=live) => deriveMonthScenario({...f,predictionEvidence:{...f.predictionEvidence,
  coverageBySource:Object.fromEntries(FORECAST_SOURCES.map(source=>[source,sourceCoverage(source,"2026-10-01",date,[{start:"2026-10-01",end:date}],"FULL",date)]))}},inputs,null,date,projects).economicPlan;
const category = (p,key) => [...p.narrative.prediction.essential,...p.narrative.prediction.optional].find(c=>c.key===key);
const first=plan(), twentieth=plan("2026-10-20");
const cashOnly = deriveMonthScenario(live, { ...inputs, declaredResources: {}, benefitWallets: undefined }, null, "2026-10-01");
assert(cashOnly.economicPlan, "missing meal loadings do not hide the known-resources projection");
assert(cashOnly.planningReference.resources.filter(row => row.pocket === "MEAL_BENEFIT").every(row => row.amount === null));
assert.equal(cashOnly.economicPlan.economicResources, cashOnly.economicPlan.salaryCash);
assert.equal(first.economicResources,"3928.99"); assert.equal(first.certainOutflows.total,"847.23");
assert.equal(first.afterCertainOutflows,"3081.76");
assert.equal(first.afterSavingsAllocations,"1881.76");
assert(Number(category(first,"groceries").remaining.high)<1000,"outlier is not a raw max bound");
assert(Number(category(first,"groceries").remaining.central)<1000,"robust central survives atypical month");
assert(Number(category(twentieth,"groceries").remaining.central)<Number(category(first,"groceries").remaining.central));
assert(Number(category(twentieth,"tobacco-vape").remaining.central)<Number(category(first,"tobacco-vape").remaining.central));
assert(Number(category(twentieth,"manon-work-mobility").remaining.central)<Number(category(first,"manon-work-mobility").remaining.central));
assert(first.narrative.prediction.essential.every(c=>!["household-restaurants","adrien-work-meals","manon-work-meals","adrien-work-coffee"].includes(c.key)));
assert(first.narrative.prediction.optional.every(c=>c.remaining.low==="0.00"));
assert.equal(category(first,"household-restaurants").conditionalMedianAmount,"30.00");
const restaurantInitial=Number(category(first,"household-restaurants").remaining.central);
assert(Math.abs(restaurantInitial-60)<5,"weekday exposure adjusts the two-session baseline within this synthetic fixture");
const observed = {...evidence,currentEconomicEntries:[{operationId:randomUUID(),date:"2026-10-10",amount:"150.00",subcategory:"Courses alimentaires",person:null,preciseType:null,merchant:null},
  {operationId:randomUUID(),date:"2026-10-29",amount:"999.00",subcategory:"Courses alimentaires",person:null,preciseType:null,merchant:null}]};
const current=plan("2026-10-20",[],{...live,predictionEvidence:observed});
assert.equal(category(current,"groceries").alreadyRealized,"150.00","future observed rows cannot leak into realized facts");
assert(Number(category(current,"groceries").remaining.central)<=Number(category(twentieth,"groceries").remaining.central),"a bounded late nowcast may condition the historical tail");
assert.equal((Number(category(current,"groceries").projectedMonth.central)-Number(category(current,"groceries").remaining.central)).toFixed(2),"150.00");
const project = (amount,baselineKey="household-restaurants",plannedDate="2026-10-22") => ({id:randomUUID(),targetMonth:"2026-10",status:"PLANNED",
  familyKey:"food",subtypeKey:"restaurant",title:"Sortie synthétique",plannedDate,context:{},
  costItems:[{...item(amount,"restaurant:main",["restaurant"]),baselineKey}]});
const habitual=project("60.00"), withHabit=plan("2026-10-01",[habitual]);
assert(Math.abs(Number(category(withHabit,"household-restaurants").remaining.central)-(restaurantInitial-30))<.02);
assert(category(withHabit,"household-restaurants").expectedOccurrences.central<=1);
assert.equal(withHabit.plannedExpenses.netImpact.central,"30.00","60 gross displaces one 30 habitual occurrence");
assert.equal(withHabit.narrative.remainderAfterProjects,"1821.76","the project milestone deducts its full gross; remaining categories already lose their absorbed baseline");
const fullyCovered=plan("2026-10-01",[project("30.00")]);
assert.equal(fullyCovered.plannedExpenses.netImpact.central,"0.00");
assert.equal(fullyCovered.narrative.remainderAfterProjects,"1851.76");
const cheaper=project("25.00"), cheaperPlan=plan("2026-10-01",[cheaper]);
assert.equal(cheaperPlan.plannedExpenses.netImpact.central,"-5.00");
assert.equal(projectPlannedExpenseImpact(first,cheaperPlan,cheaper).absorbedByBaseline.central,"25.00");
assert.equal(cheaperPlan.plannedExpenses.absorbedByBaseline.central,"25.00");
const two=plan("2026-10-01",[project("25.00"),project("45.00")]);
assert.equal(two.plannedExpenses.netImpact.central,"10.00");
assert.equal(two.narrative.remainderAfterProjects,"1811.76");
assert.equal(category(two,"household-restaurants").remaining.central,"0.00");
const additional=project("60.00",null), withExtra=plan("2026-10-01",[additional]);
assert.equal(Number(category(withExtra,"household-restaurants").remaining.central),restaurantInitial);
assert.equal(withExtra.plannedExpenses.netImpact.central,"60.00");
const meal={...project("18.00","adrien-work-meals"),subtypeKey:"work_meal",context:{participantPersonIds:["adrien"]},
  costItems:[{...item("18.00","work_meal:bakery",["work_meal"]),baselineKey:"adrien-work-meals"}]};
const beforeMeal=plan("2026-10-20"), afterMeal=plan("2026-10-20",[meal]);
const replacedDay=category(beforeMeal,"adrien-work-meals").opportunities.find(o=>o.date===meal.plannedDate);
assert(Math.abs(category(afterMeal,"adrien-work-meals").remainingOpportunities-(category(beforeMeal,"adrien-work-meals").remainingOpportunities-replacedDay.probability))<1e-8);
assert(Number(category(afterMeal,"adrien-work-meals").remaining.central)<Number(category(beforeMeal,"adrien-work-meals").remaining.central));
assert.equal(category(afterMeal,"manon-work-meals").remaining.central,category(beforeMeal,"manon-work-meals").remaining.central);
const split={...habitual,costItems:[{...habitual.costItems[0],unitAmount:"45.00"},{...habitual.costItems[0],id:randomUUID(),unitAmount:"15.00",assetKey:"restaurant:alcohol_total"}]};
assert.equal(category(plan("2026-10-01",[split]),"household-restaurants").plannedOccurrencesAbsorbingHabit,1,"a split is still one root/module occurrence");
const declared=plan("2026-10-01",[{...habitual,status:"DECLARED_REALIZED"}]);
const financialNarrative = p => {
  const result = structuredClone(p.narrative);
  for (const c of [...result.prediction.essential, ...result.prediction.optional]) {
    delete c.habitualPlannedGross; delete c.habitualDeclaredGross;
    delete c.plannedEconomic; delete c.declaredRealizedEconomic;
  }
  return result;
};
assert.deepEqual(financialNarrative(declared), financialNarrative(withHabit), "lifecycle is economically neutral; only presentation buckets move");
assert.equal(category(declared,"household-restaurants").habitualDeclaredGross, "60.00");
assert.equal(category(declared,"household-restaurants").habitualPlannedGross, "0.00");
assert.deepEqual(declared.scenarios,withHabit.scenarios);
assert.equal(projectMonthCalendar([],projectPlannedExpenseCards([{...habitual,createdAt:"2026-09-30",updatedAt:"2026-09-30"}],"2026-10-01")).entries[0].amount,"60.00");
assert.deepEqual(simulatePlannedExpenseScenario(live,inputs,[],habitual,"2026-10-01").economicPlan.scenarios,withHabit.scenarios);
assert.equal(projectPlannedExpenseImpact(first,withHabit,habitual).netAdditionalImpact.central,"30.00");
for (const p of [first,twentieth,current,withHabit,two,withExtra,afterMeal]) {
  assert(Number(p.scenarios.lowConsumption)>=Number(p.scenarios.central));
  assert(Number(p.scenarios.central)>=Number(p.scenarios.highConsumption));
  for (const [r,k] of [["lowConsumption","low"],["central","central"],["highConsumption","high"]])
    assert(Math.abs(Number(p.narrative.remainderAfterEssential[r])-Number(p.narrative.optionalCost[k])-Number(p.narrative.final[r]))<.011);
}
const sparse={...evidence,history:{...evidence.history,economicEntries:rows.filter(r=>r.subcategory!=="Restaurant").concat(rows.find(r=>r.subcategory==="Restaurant"))}};
const sparseCategory=category(plan("2026-10-01",[],{...live,predictionEvidence:sparse}),"household-restaurants");
assert.equal(sparseCategory.confidence,"LOW"); assert.equal(sparseCategory.expectedOccurrences,null); assert.equal(sparseCategory.probability,null);
const uncovered=deriveMonthScenario(live,inputs,null,"2026-10-20",[]).economicPlan;
assert(uncovered.narrative.prediction.currentImportsMissing);
assert(Number(category(uncovered,"groceries").pendingExpectedEconomic.central)>0,"latest booking cannot expire uncovered past expectations");
const original=JSON.stringify(live); forecastRemainingMonth(live.referencePlan,evidence,"2026-10-20",[habitual]); assert.equal(JSON.stringify(live),original);
const {planningDate}=require("../src/server/phase2/planning-date.ts");
assert.equal(planningDate("Europe/Paris",new Date("2026-09-30T22:30:00Z")),"2026-10-01");
// Exercise canonical scope and both pagination boundaries without live writes.
const {readMonthPredictionEvidence}=require("../src/server/phase2/month-prediction-evidence.ts");
const household=randomUUID(), operationRows=Array.from({length:1001},(_,i)=>({operation_id:String(i).padStart(4,"0"),
  date_bancaire:"2026-09-30",personne_concernee:null,type_precis:null,marchand:null}));
const tables={canonical_household_scope_control:[{household_count:1,household_id:household,status:"READY"}],
  operations:operationRows,subcategories:[{subcategory_id:"food",nom_canonique:"Courses alimentaires"}],persons:[],mobility_legs:[],import_batches:[],
  financial_economic_cost_canonical:operationRows.map((r,i)=>({operation_id:r.operation_id,subcategory_id:"food",canonical_economic_net:"1.00",canonical_component_key:String(i).padStart(4,"0")}))};
const reads=[];
const client={from(table){reads.push(table);let values=[...(tables[table]??[])];const q={select(){return q;},
  eq(k,v){values=values.filter(r=>r[k]===v);return q;},in(k,v){values=values.filter(r=>v.includes(r[k]));return q;},
  gte(k,v){values=values.filter(r=>r[k]>=v);return q;},lt(k,v){values=values.filter(r=>r[k]<v);return q;},
  lte(k,v){values=values.filter(r=>r[k]<=v);return q;},
  order(k,options){values.sort((a,b)=>(a[k]<b[k]?-1:a[k]>b[k]?1:0)*(options?.ascending===false?-1:1));return q;},
  limit(n){values=values.slice(0,n);return q;},range(a,b){values=values.slice(a,b+1);return q;},
  maybeSingle(){return Promise.resolve({data:values[0]??null,error:null});},
  then(resolve,reject){return Promise.resolve({data:values,error:null}).then(resolve,reject);}};return q;}};
await assert.rejects(readMonthPredictionEvidence(client,randomUUID(),"2026-10"),/SCOPE_INVALID/);
assert.deepEqual(reads,["canonical_household_scope_control"]);
reads.length=0;
const canonicalEvidence=await readMonthPredictionEvidence(client,household,"2026-10");
assert.equal(canonicalEvidence.history.economicEntries.length,1001);
assert.equal(reads.filter(t=>t==="financial_economic_cost_canonical").length,2);
assert.equal(canonicalEvidence.observedThrough,"2026-09-30");
assert.equal(canonicalEvidence.currentEconomicEntries.length,0);
// Real Preview/Save/reload paths reuse exactly the same enriched forecast.
const h=planningHarness(), snapshots=require("../src/server/phase2/month-forecast-snapshot.ts");
snapshots.queryMonthForecast=async()=>live;
const draft={familyKey:"food",subtypeKey:"restaurant",title:"Restaurant synthétique",plannedDate:"2026-10-22",context:{},costItems:habitual.costItems};
const preview=value(await h.actions.previewPlannedExpense("2026-10",draft));
const saved=value(await h.actions.savePlannedExpense("2026-10",draft,{id:randomUUID()}));
assert.deepEqual(saved.scenario.economicPlan.scenarios,preview.after);
const reloaded=await h.service.readPlannedExpenses(h.client,h.householdId,"2026-10");
assert.deepEqual(deriveMonthScenario(live,inputs,null,planningDate("Europe/Paris"),reloaded).economicPlan.narrative,saved.scenario.economicPlan.narrative);
assert(h.client.writes.every(row=>row.table==="phase2_planned_expenses"));
const {ForecastPost, ForecastPostOperations}=require("../src/app/mois-a-venir/forecast-post.tsx");
const post=(props)=>renderToStaticMarkup(React.createElement(ForecastPost,props));
const composition=post({amount:"100.00",evidence:{paid:"60.00",planned:"40.00",estimated:"0.00"}});
assert.match(composition,/data-forecast-composition/);
assert.match(composition,/var\(--post-paid\) 0\.000% 60\.000%/);
assert.doesNotMatch(composition,/data-post-status="estimated"/);
assert.doesNotMatch(post({amount:"100.00",evidence:{paid:"30.00",planned:"20.00"}}),/data-forecast-composition/);
assert.doesNotMatch(post({amount:"50.00",evidence:{paid:"30.00",planned:"20.00",estimated:null}}),/data-forecast-composition/);
assert.match(post({amount:"20.00",evidence:{estimated:"20.00"},focus:["Encore estimé","20.00"],benchmark:{low:"10.00",central:"20.00",high:"40.00"}}),/data-forecast-benchmark/);
const postOperations=Array.from({length:6},(_,i)=>({id:String(i),label:"Opération "+i,amount:"20.00",date:"2026-10-2"+i,status:i<4?"due":"paid"}));
const cards=renderToStaticMarkup(React.createElement(ForecastPostOperations,{rows:postOperations,title:"Échéances du mois"}));
assert.match(cards,/Voir les 2 autres opérations/);
assert.match(cards,/Opération 5/);
assert.doesNotMatch(cards,/Opération 3/);
const { previewForecastSavingsFunding } = require("../src/server/phase2/forecast-savings.ts");
const { forecastFocusHref, forecastCalendarDay, forecastGoalHref, readForecastReturn } = require("../src/app/mois-a-venir/forecast-links.ts");
const goal = { goalId:randomUUID(), label:"Voyage synthétique", project:"travel", targetCents:50000, deadline:"2026-12-12",
  revision:1, allocations:[{id:randomUUID(),month:"2026-11",status:"saved",accounted:true,cents:25000},
    {id:randomUUID(),month:"2026-12",status:"planned",accounted:false,cents:10000}],
  purchaseAmounts:[] };
const funding = previewForecastSavingsFunding({costItems:project("380.00").costItems},goal,"2026-12");
assert.deepEqual([funding.bankCents,funding.fromSavings,funding.fromReservation,funding.extra],[38000,25000,10000,3000]);
const afterDebit = previewForecastSavingsFunding({costItems:project("380.00").costItems},
  {...goal,purchaseAmounts:[{goalId:goal.goalId,date:"2026-12-05",cents:12000,livretCents:2000}]},"2026-12");
assert.deepEqual([afterDebit.fromSavings,afterDebit.fromReservation,afterDebit.extra],[23000,0,15000]);
const origin = forecastFocusHref("2026-12",{row:"savings",item:goal.goalId});
assert.equal(new URL(forecastGoalHref("2026-12",goal.goalId,origin,goal.allocations[1].id),"https://example.test").searchParams.get("retour"),origin);
assert.equal(new URL(forecastCalendarDay("2026-12-12",origin,undefined,"2026-12-19"),"https://example.test").searchParams.get("date-proposee"),"2026-12-19");
assert.equal(readForecastReturn(origin),origin);
assert.equal(readForecastReturn("//example.test/mois-a-venir?poste=savings"),undefined);
assert.equal(readForecastReturn("/\\[?poste=savings"),undefined);
const {MonthStory}=require("../src/app/mois-a-venir/month-story.tsx");
const {AppRouterContext}=require("next/dist/shared/lib/app-router-context.shared-runtime");
const router={refresh(){},push(){},replace(){},back(){},forward(){},prefetch(){}};
const storyProps={reference:live.referencePlan,targetMonth:"2026-10",plannedExpenses:[],persons:[],places:[],vehicle:null,prices:[],wallets:[],today:"2026-10-01",references:{}};
const renderStory=props=>renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(MonthStory,{...storyProps,...props})));
const html=renderStory({scenario:deriveMonthScenario(live,inputs,null,"2026-10-01")});
assert.doesNotMatch(html, /Options du mois/u);
const closingPopover = html.slice(html.indexOf('data-snapshot-outcome="true"')).split("</details>", 1)[0];
assert.match(closingPopover, /Fin de mois.*data-forecast-preserve="true".*Conserver cette estimation/su);
assert.doesNotMatch(renderStory({ scenario: deriveMonthScenario(live, inputs, null, "2026-10-01"), readOnly: true }),
  /Options du mois|Conserver cette estimation/u);
assert.match(renderStory({ scenario: deriveMonthScenario(live, inputs, null, "2026-10-01"),
  initialFocus: { row: "modulation-estimates" }, choicesToReview: 4 }), /Autres estimations.*4 choix à examiner/su);
assert.doesNotMatch(html, /data-forecast-module="benefit-wallets"|data-benefit-provider=/u);
for (const row of ["resources", "benefit-ticket"]) {
  const resourcesMarkup = renderStory({ scenario: deriveMonthScenario(live, inputs, null, "2026-10-01"),
    initialFocus: { row }, coverage: "Dernier mois financier complet" });
  const fundingModule = resourcesMarkup.slice(resourcesMarkup.indexOf('data-forecast-module="funding"'),
    resourcesMarkup.indexOf('data-forecast-module="essentials"'));
  assert.match(fundingModule, /data-budget-step="resources"[^>]*data-row-open="true".*data-benefit-provider="SWILE".*data-benefit-provider="EDENRED".*Voir les usages et les chargements/su);
  assert.match(fundingModule, /Dernier mois financier complet/u);
  assert.doesNotMatch(resourcesMarkup, /data-forecast-module="benefit-wallets"/u);
}
const { projectForecastLeisureDetail } = require("../src/server/phase2/forecast-leisure-detail.ts");
const leisureHistory = ["2026-07", "2026-08", "2026-09"].flatMap((month, index) => [
  { operationId: "restaurant-" + month, date: month + "-04", amount: String(20 * (index + 1)), subcategory: "Restaurant" },
  { operationId: "work-" + month, date: month + "-05", amount: "300.00", subcategory: "Restaurant", preciseType: "Repas du midi au travail" },
  { operationId: "bar-" + month, date: month + "-05", amount: String(10 * (index + 1)), subcategory: "Bar" },
]);
const leisureEvidence = { ...live.predictionEvidence, history: { ...live.predictionEvidence.history, economicEntries: leisureHistory } };
const barCard = { ...project("20.00"), targetMonth: "2026-10", familyKey: "outing", subtypeKey: "bar", context: {},
  costItems: [{ quantity: "1", unitAmount: "20.00", baselineKey: null, modulePath: ["bar"] }] };
const observedLeisure = [{ operationId: "paid-bar", date: "2026-10-01", amount: "12.00", subcategory: "Bar" }];
const leisure = projectForecastLeisureDetail(leisureEvidence, "2026-10", "2026-10-01", observedLeisure,
  [barCard, { ...barCard, observedMatch: true }]);
assert.deepEqual(leisure[0].transaction, { low: "30.00", central: "40.00", high: "50.00" });
assert.deepEqual(leisure[1].monthly, { low: "15.00", central: "20.00", high: "25.00" });
assert.equal(leisure[1].observed, "12.00");
assert.equal(leisure[1].planned, "20.00");
const expandedLeisure = renderStory({ scenario: deriveMonthScenario(live, inputs, null, "2026-10-01"), initialFocus: { row: "leisure" },
  predictionEvidence: leisureEvidence, observedEntries: observedLeisure });
assert.match(expandedLeisure, /data-leisure-type="restaurant".*Par paiement.*Par mois avec achat.*data-leisure-type="bar".*Bars et apéros/s);
assert.match(expandedLeisure, /aria-pressed="true"[^>]*-button-ranges"[^>]*>Fourchettes<\/button>/u);
assert.match(expandedLeisure, /-view-estimates"[^>]*hidden=""/u);
const forecastLayoutCss = fs.readFileSync(new URL("../src/app/mois-a-venir/forecast-dashboard.module.css", import.meta.url), "utf8");
assert.doesNotMatch(forecastLayoutCss, /data-detail-overflow/);
assert.match(forecastLayoutCss, /\.detailBody\[data-detail-pages\]\s*\{[^}]*overflow:\s*auto hidden/u);
const { presentBudgetJourney, forecastBudgetReading, forecastFixedEvidence, presentForecastDecision, total } = require("../src/server/phase2/forecast-budget-presentation.ts");
const fuelMonths = ["2026-08", "2026-09", "2026-11"];
const fuelEntry = (date, amount) => ({ operationId: "fuel:" + date, date, amount, bankConfirmedCash: amount,
  subcategory: "Carburant", nature: "Variable", importance: "Optionnelle", person: null, preciseType: null, merchant: null });
const fuelFacts = { ...evidence, history: { ...evidence.history, endMonth: "2026-11", closedMonths: fuelMonths,
  economicEntries: [...evidence.history.economicEntries, ...fuelMonths.map((month, i) => fuelEntry(month + "-12", String(80 + i * 40))),
    fuelEntry("2026-10-12", "500.00"), fuelEntry("2026-12-01", "999.00")] },
  currentEconomicEntries: [fuelEntry("2026-12-02", "60.00"), fuelEntry("2026-12-22", "999.00")] };
const fuelReference = { ...forecast.referencePlan, targetMonth: "2026-12" };
const fuelCard = { ...project("20.00", null, "2026-12-15"), targetMonth: "2026-12",
  costItems: [{ ...item("20.00", "transport:fuel_usage", ["transport"]), baselineKey: null }] };
const fuelPrediction = forecastRemainingMonth(fuelReference, fuelFacts, "2026-12-03", [fuelCard], {}, {}, "FULL_MONTH_SAFE");
const fuel = fuelPrediction.essential.find(row => row.key === "fuel-purchases");
assert.deepEqual(fuel.projectedMonth, { low: "100.00", central: "120.00", high: "140.00" });
assert.deepEqual(fuel.remainingForecastBankCash, { low: "40.00", central: "60.00", high: "80.00" });
assert.equal(fuel.bankConfirmed, "60.00");
assert.equal(fuelPrediction.fuelUsageIncluded, "20.00");
assert.equal(fuelPrediction.projectImpact.central, "0.00");
assert.equal(fuelPrediction.essential.some(row => row.key === "manon-work-mobility"), false);
assert.equal(fuelPrediction.optional.find(row => row.key === "other-leisure"), undefined, "Fuel is not an optional purchase");
assert.equal(Number(fuelPrediction.fuelUse.commute.central) + Number(fuelPrediction.fuelUse.other.central), 120);
assert(Number(fuelPrediction.fuelUse.commute.central) > 20, "Incomplete GPS history does not set the number of workdays");
assert(Number(fuelPrediction.fuelUse.other.high) > Number(fuelPrediction.fuelUse.other.low));
const nextFuel = forecastRemainingMonth({ ...fuelReference, targetMonth: "2027-01" }, fuelFacts, "2026-12-03", [], {}, {}, "FULL_MONTH_SAFE");
assert.deepEqual(nextFuel.essential.find(row => row.key === "fuel-purchases").projectedMonth, fuel.projectedMonth);
const withoutGps = forecastRemainingMonth(fuelReference, { ...fuelFacts, history: { ...fuelFacts.history, mobilityLegs: [] } },
  "2026-12-03", [], {}, {}, "FULL_MONTH_SAFE");
assert.equal(withoutGps.fuelUse.commute, null);
assert.equal(withoutGps.fuelUse.other, null);
assert.deepEqual(withoutGps.essential.find(row => row.key === "fuel-purchases").projectedMonth, fuel.projectedMonth);
const fuelWorld = { ...live, meta: { ...live.meta, targetMonth: "2026-12" }, referencePlan: fuelReference, predictionEvidence: fuelFacts };
let fuelScenario;
try {
  process.env.PHASE2_FORECAST_TEMPORAL_MODE = "FULL_MONTH_SAFE";
  fuelScenario = deriveMonthScenario(fuelWorld, { ...inputs, fixedAmountOverrides: {}, confirmedObligations: [] }, null, "2026-12-03", [fuelCard]);
} finally {
  process.env.PHASE2_FORECAST_TEMPORAL_MODE = "AS_OF_TEMPORAL";
}
const fuelJourney = presentBudgetJourney(fuelScenario, fuelReference, [fuelCard]);
assert.equal(fuelJourney.amounts.vehicle, "120.00");
assert.deepEqual(fuelJourney.postRanges.vehicle, fuel.projectedMonth);
const fuelMarkup = renderStory({ scenario: fuelScenario, reference: fuelReference, targetMonth: "2026-12", today: "2026-12-03",
  initialFocus: { row: "vehicle" }, predictionEvidence: fuelFacts });
assert.match(fuelMarkup, /Manon · Domicile–travail.*Autres trajets · part estimée.*Pleins et historique bancaire/su);
const { goalReading, goalReadingForTrial, projectForecastGoals, projectRealizedGoalPosts, withRealizedBudgetGoalAmounts } = require("../src/server/phase2/month-goals.ts");
const monthlyGoals = { version: "month-decision@v2", assumptions: {}, goal: "150.00",
  categoryTargets: { groceries: "420.00", leisure: "200.00" } };
const groceriesGoal = goalReading("groceries", "420.00", "455.00", { observed: "240.00", planned: "90.00", estimated: "125.00" });
assert.equal(groceriesGoal.headroom, "-35.00");
assert.equal(groceriesGoal.remainingAllowance, "90.00");
assert.equal(goalReadingForTrial(goalReading("leisure", "200.00", "160.00"), "35.00").headroom, "5.00");
assert.equal(goalReadingForTrial(goalReading("end", "150.00", "160.00"), "35.00").headroom, "-25.00");
const goalCategory = { key: "groceries", projectedMonth: { low: "400.00", central: "455.00", high: "530.00" }, observedEconomic: "240.00",
  declaredRealizedEconomic: "0.00", plannedEconomic: "90.00", remainingForecastEconomic: { central: "125.00" } };
const goalCard = { familyKey: "food", subtypeKey: "groceries", status: "PLANNED", context: {},
  costItems: [{ baselineKey: "groceries", quantity: "1", unitAmount: "90.00" }] };
const projectedGoals = projectForecastGoals({ month: "2026-10", settings: monthlyGoals, cards: [{ ...goalCard, needsRealityConfirmation: true }],
  prediction: { essential: [goalCategory], optional: [] }, observed: [], controlled: [], partial: false, margin: "160.00" });
assert.equal(projectedGoals.groceries.projected, "455.00", "A target must not alter the projection");
assert.deepEqual(projectedGoals.groceries.estimatedRange, { low: "400.00", central: "455.00", high: "530.00" });
assert.deepEqual(goalReadingForTrial(projectedGoals.groceries, "20.00").estimatedRange, { low: "420.00", central: "475.00", high: "550.00" });
assert.equal(projectedGoals.groceries.planned, "0.00");
assert.equal(projectedGoals.groceries.reserved, "90.00", "A dated card waiting on evidence moves to reserved once");
assert.equal(projectedGoals.groceries.remainingAllowance, "90.00");
const actualGoalRow = { operationId: "once", date: "2026-10-04", subcategory: "Activité / loisir", amount: "70.00" };
const realizedGoals = projectRealizedGoalPosts(monthlyGoals, [actualGoalRow, actualGoalRow], true);
assert.equal(realizedGoals.leisure.projected, "70.00");
assert.equal(realizedGoals.leisure.partial, true);
assert.equal(projectRealizedGoalPosts(monthlyGoals, [actualGoalRow,
  { ...actualGoalRow, operationId: "ticket", subcategory: "Billet / entrée événement", amount: "32.00" }], false).leisure.projected, "102.00");
const referenceGroceries = (month, amount, amountStatus) => ({
  operationId: month, date: month + "-04", subcategory: "Courses alimentaires", amount, amountStatus,
});
const benchmarkRows = [
  referenceGroceries("2026-06", "200.00"), referenceGroceries("2026-07", "300.00"),
  referenceGroceries("2026-08", "400.00"), referenceGroceries("2026-09", "1000.00", "PARTIAL"),
  referenceGroceries("2026-10", "410.00"), referenceGroceries("2026-11", "950.00"),
];
const benchmark = { month: "2026-10", entries: [...benchmarkRows, benchmarkRows[0]], bankCompleteMonths: [],
  closedMonths: benchmarkRows.map(row => row.date.slice(0, 7)) };
const withoutTarget = { ...monthlyGoals, goal: null, categoryTargets: {} };
const withBenchmark = projectRealizedGoalPosts(withoutTarget, [benchmarkRows[4]], false, null, true, benchmark);
assert.equal(withBenchmark.groceries.target, null);
assert.equal(withBenchmark.groceries.projected, "410.00");
assert.deepEqual(withBenchmark.groceries.comparable, { low: "250.00", central: "300.00", high: "350.00", mean: "300.00", retrospective: false });
assert.equal(projectRealizedGoalPosts(withoutTarget, [], true, null, true, benchmark).groceries.projected, null);
assert.equal(projectRealizedGoalPosts(monthlyGoals, [benchmarkRows[0]], false, null, true,
  { ...benchmark, month: "2026-06" }).groceries.comparable.retrospective, true);
const extraTargets = { ...withoutTarget, categoryTargets: {
  vehicle: "100.00", "work-adrien": "30.00", "work-manon": "20.00", activities: "85.00",
}};
const { parseMonthDecisionSettings, assertMonthDecisionReferences } = require("../src/domain/phase2/month-decision-contract.ts");
assert.deepEqual(parseMonthDecisionSettings(extraTargets), extraTargets);
assert.doesNotThrow(() => assertMonthDecisionReferences(extraTargets, []));
assert.throws(() => parseMonthDecisionSettings({ ...extraTargets, assumptions: { vehicle: { mode: "CUSTOM", amount: "20" } } }),
  /MONTH_ASSUMPTION_INVALID/);
const activityHistory = benchmarkRows.slice(0, 3).map((row, index) => ({
  ...row, subcategory: index === 1 ? "Billet / entrée événement" : "Activité / loisir", amount: ["40.00", "80.00", "120.00"][index],
}));
const extraActuals = projectRealizedGoalPosts(extraTargets, [
  actualGoalRow, actualGoalRow,
  { ...actualGoalRow, operationId: "fuel", subcategory: "Carburant", person: "Manon", amount: "75.00" },
  { ...actualGoalRow, operationId: "coffee", subcategory: "Café au travail", person: "Adrien", amount: "5.00" },
  { ...actualGoalRow, operationId: "meal", subcategory: "Café au travail", person: "Manon", amount: "2.00" },
  { ...actualGoalRow, operationId: "clothing", subcategory: "Vêtements", amount: "45.00" },
], false, null, true, { ...benchmark, entries: activityHistory });
assert.equal(extraActuals.activities.projected, "70.00");
assert.equal(extraActuals.activities.comparable.mean, "80.00");
assert.equal(extraActuals.vehicle.projected, "75.00");
assert.equal(extraActuals["work-adrien"].projected, "5.00");
assert.equal(extraActuals["work-manon"].projected, "2.00");
assert.equal(withRealizedBudgetGoalAmounts(extraActuals, [{ key: "activities", amount: { status: "KNOWN", value: "105.00" } }])
  .activities.headroom, "-20.00");
const extraForecast = projectForecastGoals({ month: "2026-10", settings: extraTargets, observed: [actualGoalRow], cards: [],
  controlled: [], partial: false, margin: null, history: activityHistory,
  journey: { amounts: { vehicle: "80.00", "work-adrien": "36.00", "work-manon": "6.00" }, postRanges: {
    vehicle: { low: "65.00", central: "80.00", high: "145.00" },
  } },
  prediction: { fuelUse: { commute: { low: "4.00", central: "6.00", high: "8.00" } } },
  activityReference: { closedMonths: benchmark.closedMonths, leisure: [{ type: "night", planned: "20.00", reserved: null, unpriced: 0 }] },
});
assert.deepEqual(extraForecast.activities.estimatedRange, { low: "90.00", central: "90.00", high: "100.00" });
assert.equal(extraForecast.activities.remainingAllowance, "-5.00");
assert.equal(extraForecast.vehicle.estimatedRange.high, "145.00");
assert.equal(extraForecast["work-adrien"].headroom, "-6.00");
assert.equal(extraForecast["work-manon"].projected, "6.00");
assert.equal(extraForecast["work-manon"].commuteFuel.high, "8.00");
assert.match(html, /data-forecast-module="month-goals".*Objectifs du mois.*data-goal-comparison="groceries"/u);
assert.match(html, /Voiture, travail et activités<\/button>/u);
const sampleScenario = deriveMonthScenario(live, inputs, null, "2026-10-01");
assert.match(renderStory({ scenario: sampleScenario, initialFocus: { row: "goal-work-manon" } }),
  /data-goal-comparison="work-manon".*data-month-goal-progress="work-manon".*href="\/objectifs\?month=2026-10"/u);
const openGroceryGoal = renderStory({ scenario: sampleScenario, settings: monthlyGoals, initialFocus: { row: "groceries" } });
assert.doesNotMatch(openGroceryGoal, /data-month-goal-editor|Montant cible/u);
assert.match(openGroceryGoal, /data-budget-step="groceries"[^>]+data-row-open="true".*data-month-goal="groceries"/u);
const { adjustAllocationEnvelope, allocationBalance, allocationPosts, allocationReference, allocationTargets, changeActivityPlan, changeEnvelope, changeProject,
  readAllocationAmount, rebalanceAllocation, seedAllocation, parseAllocationDraft, parseSavedAllocation } =
  require("../src/domain/phase2/month-allocation.ts");
const allocationFacts = { central: 200000, prudent: 194000, fixed: 50000, savings: 100000, protectedOther: 15000, partial: false,
  posts: Object.fromEntries(allocationPosts.map(key => [key, { estimate: 0, engaged: 0, floor: 0 }])),
  sources: [{ id: "card:linked", label: "Billets", covered: 2500, engaged: 2500, kind: "outing" }] };
allocationFacts.posts.groceries = { estimate: 24000, engaged: 7500, floor: 20000 };
allocationFacts.posts.activities = { estimate: 6000, engaged: 2000, floor: 0 };
allocationFacts.posts["tobacco-vape"] = { estimate: 2000, engaged: 2000, floor: 0 };
const allocation = seedAllocation(allocationFacts, {}, null);
assert.equal(allocationBalance(allocationFacts, allocation).free, 3000);
const shifted = changeEnvelope(allocationFacts, allocation, "groceries", 29500);
assert.equal(shifted.envelopes.activities.cents, 3500);
assert.equal(allocationBalance(allocationFacts, shifted).remainder, 0);
const locked = structuredClone(allocation);
locked.envelopes.activities.locked = true;
assert.equal(changeEnvelope(allocationFacts, locked, "groceries", 29500).envelopes.activities.cents, 6000);
assert.equal(allocationBalance(allocationFacts, changeEnvelope(allocationFacts, locked, "groceries", 29500)).free, -2500);
const cappedEnvelope = adjustAllocationEnvelope(allocationFacts, locked, "groceries", 29500);
assert.equal(cappedEnvelope.missing, 2500);
assert.equal(cappedEnvelope.draft.envelopes.groceries.cents, 27000);
assert.equal(cappedEnvelope.draft.envelopes.activities.cents, 6000);
assert.equal(allocationBalance(allocationFacts, cappedEnvelope.draft).free, 0);
assert.deepEqual(adjustAllocationEnvelope(allocationFacts, cappedEnvelope.draft, "groceries", 27500),
  { draft: cappedEnvelope.draft, missing: 500 });
const newProject = { id: "project:one", label: "Sortie", kind: "outing", cents: 4500, locked: true, links: ["card:linked"] };
const projectDraft = changeProject(allocationFacts, allocation, newProject, "activities");
assert.equal(projectDraft.envelopes.activities.cents, 4000);
assert.equal(allocationBalance(allocationFacts, projectDraft).projectTotal, 2000);
assert.equal(allocationBalance(allocationFacts, projectDraft).free, 3000);
assert.equal(allocationTargets(allocationFacts, projectDraft).activities, 6000);
const cautious = rebalanceAllocation(allocationFacts, { ...projectDraft, basis: "prudent", minimum: 2500 });
assert.deepEqual(cautious.projects, projectDraft.projects);
assert.equal(cautious.envelopes.groceries.cents, 20500);
assert.equal(allocationBalance(allocationFacts, cautious).free, 0);
assert.equal(readAllocationAmount("12,03"), 1203);
assert.equal(readAllocationAmount("12.034"), null);
assert.deepEqual(parseAllocationDraft(cautious), cautious);
assert.throws(() => parseAllocationDraft({ ...cautious, projects: [newProject, { ...newProject, id: "project:other" }] }), /ALLOCATION_DUPLICATE/u);
const opening = { date: "2026-10-01", targets: allocationTargets(allocationFacts, projectDraft) };
const savedAllocation = parseSavedAllocation({ ...cautious, opening, targets: allocationTargets(allocationFacts, cautious), updatedOn: "2026-10-02" });
assert.deepEqual(parseMonthDecisionSettings({ ...withoutTarget, allocation: savedAllocation }).allocation, savedAllocation);
const { activityCost, activityFloors, consumablePurchases, emptyActivityFacts, emptyActivityPlan, parseActivityPlan, plannedBudget } =
  require("../src/domain/phase2/month-activity-plan.ts");
const { productRows } = require("../src/domain/phase2/consumables.ts");
const catalogProducts = Object.fromEntries(Object.keys(productRows).map(key => [key, { state: "unknown" }]));
assert.deepEqual(parseActivityPlan({ ...emptyActivityPlan(), products: catalogProducts }).products.liquids.state, "unknown");
assert.equal(plannedBudget({ ...emptyActivityPlan(), products: catalogProducts }, emptyActivityFacts(), "central").unpriced.length, 0);
for (const { art } of Object.values(productRows)) assert(fs.existsSync(new URL("../public" + art, import.meta.url)), art);
const habitFacts = emptyActivityFacts();
habitFacts.prices = { fontes: 1500, loop: 2200, manon: 1000, detergent: 900 };
habitFacts.meals.manon = { used: 1, included: 1300, wallet: 600 };
const habitPlan = emptyActivityPlan();
habitPlan.activities = { fontes: { count: 2, included: 1500 }, manon: { count: 3 }, delivery: { count: 2 } };
habitPlan.products = { detergent: { state: "buy", included: 400 } };
assert.equal(activityCost("fontes", habitPlan, habitFacts, "central").additional, 1500);
assert.equal(activityCost("manon", habitPlan, habitFacts, "central").delta, 700);
assert.equal(activityCost("manon", habitPlan, habitFacts, "central").bankPart, 800);
assert.equal(activityCost("delivery", habitPlan, habitFacts, "prudent").cost, 9000);
assert.equal(plannedBudget(habitPlan, habitFacts, "central").byPost.groceries.additional, 500);
const stock = { detergent: { state: "soon", checkedOn: "2026-10-14" } };
assert.deepEqual(parseMonthDecisionSettings({ ...withoutTarget, consumableStock: stock }).consumableStock, stock);
assert.throws(() => parseMonthDecisionSettings({ ...withoutTarget, consumableStock: { detergent: { state: "buy" } } }),
  /ALLOCATION_ACTIVITIES_INVALID/u);
const purchases = { ...emptyActivityPlan(), products: {
  detergent: { state: "buy", quantity: 2, included: 500 }, coffee: { state: "buy" }, salt: { state: "soon" },
} };
assert.deepEqual(consumablePurchases(parseActivityPlan(purchases), habitFacts).totals,
  { cost: 1800, covered: 500, additional: 1300, unpriced: 1 });
assert.deepEqual(consumablePurchases({ ...purchases, products: { detergent: { state: "buy", included: 900 } } }, habitFacts).totals,
  { cost: 900, covered: 900, additional: 0, unpriced: 0 });
assert.throws(() => parseActivityPlan({ ...purchases, products: { detergent: { state: "buy", quantity: 0 } } }),
  /ALLOCATION_ACTIVITIES_INVALID/u);
const { fillConsumableOrder, openConsumable, consumableUse, consumableFrequency } =
  require("../src/domain/phase2/consumable-tracking.ts");
const inUse = openConsumable({ state: "enough", openedOn: "2026-07-01", openedPrice: 2400, spares: 2 }, "2026-10-01", 2600);
assert.equal(inUse.spares, 1);
assert.deepEqual(consumableUse(inUse), { days: 92, cents: 794, samples: 1 });
const restoredStock = parseMonthDecisionSettings({ ...withoutTarget, consumableStock: { detergent: inUse } }).consumableStock.detergent;
assert.equal(restoredStock.openedOn, "2026-10-01");
assert.deepEqual(restoredStock.cycles, [{ days: 92, price: 2400 }]);
const observedDates = ["2026-07-01", "2026-08-01", "2026-09-01"].map(date => ({ date, quantity: 1, name: "Lessive 24 doses" }));
assert.equal(consumableFrequency({ names: ["Lessive 24 doses"], history: observedDates }, []).next, "2026-10-02");
assert.equal(consumableFrequency({ names: ["Autre format"], history: observedDates }, []), null);
const bought = { id: "receipt-1", date: "2026-10-05", quantity: 1, total: 900, covered: 0, store: "Supermarché" };
const partialPurchase = fillConsumableOrder({ state: "buy", quantity: 2, price: 900, included: 500 }, bought, 900);
assert.equal(partialPurchase.quantity, 1);
assert.equal(partialPurchase.receipts[0].covered, 500);
const awaitingBank = { ...emptyActivityPlan(), products: { detergent: partialPurchase } };
assert.equal(plannedBudget(awaitingBank, habitFacts, "central").byPost.groceries.additional, 1300);
const linkedPurchase = fillConsumableOrder(partialPurchase, { ...bought, link: "operation:receipt" }, 900);
const linkedPlan = parseActivityPlan({ ...awaitingBank, products: { detergent: linkedPurchase } });
assert.equal(plannedBudget(linkedPlan, habitFacts, "central").byPost.groceries.additional, 900);
assert.equal(consumablePurchases(linkedPlan, habitFacts).totals.cost, 900);
assert.throws(() => parseActivityPlan({ ...habitPlan, workShared: true,
  activities: { ...habitPlan.activities, adrien: { count: 1 } } }), /ALLOCATION_ACTIVITIES_INVALID/u);
const scenarioHabitFacts = { ...allocationFacts, central: 218000, activityPlan: habitFacts };
const scenarioHabitDraft = changeActivityPlan(scenarioHabitFacts, allocation, habitPlan).draft;
assert.equal(scenarioHabitDraft.envelopes.vehicle.cents, 3000, "Entire trip count remains protected in the selected budget");
assert.equal(scenarioHabitDraft.envelopes["work-manon"].cents, 2000, "A reserved meal cannot be arbitraged away");
const alreadyPlannedFacts = { ...scenarioHabitFacts, posts: { ...scenarioHabitFacts.posts,
  vehicle: { estimate: 2000, engaged: 1500, floor: 0 } } };
assert.equal(activityFloors(alreadyPlannedFacts, { ...habitPlan, activities: { fontes: { count: 1, included: 1500 } } }, "central").posts.vehicle.floor, 1500);
const lockedVehicle = { ...scenarioHabitDraft, envelopes: { ...scenarioHabitDraft.envelopes,
  vehicle: { ...scenarioHabitDraft.envelopes.vehicle, locked: true } } };
assert.equal(changeActivityPlan(scenarioHabitFacts, lockedVehicle, { ...habitPlan,
  activities: { ...habitPlan.activities, fontes: { count: 3 } } }).locked, "vehicle");
const dateNight = { ...emptyActivityPlan(), activities: { dieze: { count: 1 } },
  dieze: { people: 2, supplies: 2500, drinks: 1200, uber: true, ride: 1700 } };
assert.equal(activityCost("dieze", dateNight, habitFacts, "prudent").cost, 10600);
assert.equal(plannedBudget(dateNight, habitFacts, "prudent").byPost.vehicle.additional, 1700);
assert.equal(plannedBudget(dateNight, habitFacts, "prudent").byPost.activities.additional, 8900);
const { objectiveSavingsReservations } = require("../src/server/phase2/month-inputs.ts");
const marginGoal = randomUUID();
const saving = { id: randomUUID(), label: "Voyage", kind: "savings", cents: 10000, locked: true, links: [], marginGoal };
const objectiveDraft = parseAllocationDraft({ ...scenarioHabitDraft, projects: [saving] });
assert.deepEqual(objectiveDraft.projects, [saving]);
const newReservations = objectiveSavingsReservations(objectiveDraft);
assert.equal(newReservations[0].amount, "100.00");
assert.equal(allocationBalance(scenarioHabitFacts, objectiveDraft).free,
  allocationBalance(scenarioHabitFacts, scenarioHabitDraft).free - 10000);
const forecastWithoutReservation = deriveMonthScenario(live, inputs, null, "2026-10-01").economicPlan;
const forecastWithReservation = deriveMonthScenario(live, { ...inputs,
  declaredOutflows: [...(inputs.declaredOutflows ?? []), ...newReservations] }, null, "2026-10-01").economicPlan;
assert.equal(Number(forecastWithReservation.savingsAllocations.total) - Number(forecastWithoutReservation.savingsAllocations.total), 100);
assert.equal(forecastWithReservation.savingsAllocations.items.filter(row => row.id === saving.id).length, 1);
const simulation = { resources: 20000, destinations: { clothes: 6000, friends: 4000, reserve: 0, saving: 10000 }, goalId: marginGoal };
assert.deepEqual(parseMonthDecisionSettings({ ...withoutTarget, conditionalIncome: simulation }).conditionalIncome, simulation);
const { allocationCashReading, allocationDrift, allocationFlexibility, allocationMonthComparison, allocationProposals,
  allocationWeeklyPace, allocationWithoutProject, projectMonthCost } = require("../src/domain/phase2/month-allocation-insights.ts");
const pressure = { ...projectDraft, basis: "prudent", minimum: 2500 };
const proposedAllocations = allocationProposals(allocationFacts, pressure);
assert.equal(proposedAllocations.length, 2);
assert.equal(proposedAllocations[0].next.envelopes.groceries.cents, pressure.envelopes.groceries.cents);
assert.equal(proposedAllocations[0].result.free, -3500);
assert.equal(proposedAllocations[1].result.free, 0);
assert.equal(proposedAllocations[1].next.envelopes.groceries.cents, 20500);
assert.deepEqual(proposedAllocations[1].next.projects, pressure.projects);
assert.equal(allocationFlexibility(allocationFacts, locked).find(row => row.key === "activities").room, 0);
const laterFacts = { ...allocationFacts, central: 198000, fixed: 52000,
  trackedCards: [{ id: "card:new", label: "Train", cents: 800, date: "2026-10-25" }] };
const reference = allocationReference({ ...allocationFacts, trackedCards: [] });
assert.deepEqual(parseSavedAllocation({ ...savedAllocation, reference }).reference, reference);
assert.deepEqual(allocationDrift(allocationFacts, undefined, "central"), []);
assert.deepEqual(allocationDrift(laterFacts, reference, "central").map(row => [row.key, row.delta]),
  [["resources", -2000], ["fixed", 2000], ["card:new", 800]]);
const pace = allocationWeeklyPace("2026-12", "2026-12-09", 20001, 7000);
assert.equal(pace.weeks[0].start, "2026-12-09");
assert.equal(pace.weeks.at(-1).end, "2026-12-31");
assert.equal(pace.weeks.reduce((sum, week) => sum + week.cents, 0), 13001);
assert.equal(allocationWeeklyPace("2027-01", "2026-12-09", 20001, 7000), null);
assert.equal(allocationWeeklyPace("2026-12", "2026-12-31", 1, 200).over, 199);
const cashPath = { opening: "120.00", missing: [], estimatedDates: true, points: [
  { date: "2026-10-20", amount: "20.00", inflow: false },
  { date: "2026-10-20", amount: "220.00", inflow: true },
  { date: "2026-10-23", amount: "10.00", inflow: false },
] };
const cash = allocationCashReading(cashPath, "2026-10-12", "2026-10-20");
assert.deepEqual(cash.point, { date: "2026-10-20", cents: 2000 });
assert.equal(allocationCashReading({ ...cashPath, missing: ["Transfert à confirmer"] }, "2026-10-12", null).point, null);
const compare = allocationMonthComparison(allocationFacts, allocationWithoutProject(projectDraft, newProject), "2026-10", cash.dated);
assert.deepEqual(projectMonthCost(compare, 2000, "2026-10-20"), { remainder: 3000, gap: 0, bankAfter: 0 });
assert.equal(projectMonthCost(compare, 2000, "2026-10-21").bankAfter, 20000);
const allocatedReview = projectRealizedGoalPosts({ ...withoutTarget, allocation: savedAllocation }, [], true);
assert.equal(allocatedReview.groceries.initialTarget, "240.00");
assert.equal(allocatedReview.groceries.target, "205.00", "Applied targets are readable even for Plan-owned categories");
const { AllocationWorkspace } = require("../src/app/objectifs/allocation-workspace.tsx");
const { EnvelopeActivities } = require("../src/app/objectifs/allocation-planning.tsx");
const { ConsumablesPlanner } = require("../src/app/objectifs/consumables-planner.tsx");
const inventoryProps = {
  plan: emptyActivityPlan(), facts: { ...emptyActivityFacts(), references: { mascara: { names: ["Mascara de test"], price: 2500 } } },
  stock: {}, jump: 0, pending: false, month: "2026-10", today: "2026-10-14", onChange() {}, onSelect() {}, onObserve() {}, onPurchase() {},
};
const inventoryHtml = renderToStaticMarkup(React.createElement(ConsumablesPlanner, inventoryProps));
assert.equal((inventoryHtml.match(/<article /gu) ?? []).length, Object.keys(productRows).length);
assert.match(inventoryHtml, /Référence à confirmer/u);
assert.match(inventoryHtml, /Stock à vérifier/u);
assert.doesNotMatch(inventoryHtml, /Mascara de test/u);
assert.match(renderToStaticMarkup(React.createElement(ConsumablesPlanner, { ...inventoryProps, selected: "mascara" })), /Mascara de test/u);
const allocationHtml = renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},
  React.createElement(AllocationWorkspace,{ month:"2026-10", facts:allocationFacts, initial:allocation, saved:null,
    templates:[], revision:"fixture" })));
assert.equal((allocationHtml.match(/<meter /gu) ?? []).length, allocationPosts.length + 2);
assert.doesNotMatch(allocationHtml, /type="range"/u);
for (const label of ["Prudente", "Minimum à garder", "Verrouiller Courses alimentaires", "Appliquer les objectifs",
  "Augmenter Courses alimentaires de 5 €", "Baisser Courses alimentaires de 5 €", "Reste prévu en fin de mois",
  "Ce que tu peux réduire", "Si les revenus baissent", "Projets et cagnottes", "Fourchette estimée",
  "Charges fixes", "Épargne Voyage", "Montant figé", "Marge à répartir", "Consommables"])
  assert(allocationHtml.includes(label));
assert.doesNotMatch(allocationHtml, /data-objective-module="activities"/u);
const activityProps = { plan: dateNight, facts: habitFacts, basis: "prudent", parentAmount: 16000, pending: false, onChange() {} };
const renderEnvelope = post => renderToStaticMarkup(React.createElement(EnvelopeActivities, { ...activityProps, post }));
assert.match(renderEnvelope("activities"), /<article .*Soirée au Dièze/u);
assert.match(renderEnvelope("activities"), /Fontès/u);
assert.match(renderEnvelope("activities"), /Voiture et carburant.*17,00/u);
assert.match(renderEnvelope("vehicle"), /Soirée au Dièze/u);
assert.match(renderEnvelope("household-restaurants"), /Uber Eats à deux/u);
assert.match(renderEnvelope("other-leisure"), /Vêtements/u);
assert.match(allocationHtml, /data-adaptive-region=""[^>]+data-objective-module="resources"/u);
assert.doesNotMatch(allocationHtml, /<details|aria-label="Détail des objectifs"/u);
assert.doesNotMatch(html, /Engagements et cartes prévues/u);
const emptyDraftStory = renderStory({ scenario: sampleScenario, draft: { composerHref: "/composer", rootCount: 0 },
  initialFocus: { row: "planned" } });
assert.doesNotMatch(emptyDraftStory, /Engagements et cartes prévues|Brouillon Composer/u);
assert.match(emptyDraftStory, /data-budget-step="leisure"[^>]*data-row-open="true".*Préparer une dépense/u);
assert.match(emptyDraftStory, /aria-pressed="true"[^>]*-button-projects"[^>]*>Cartes du mois<\/button>/u);
const savedDraftStory = renderStory({ scenario: sampleScenario, draft: { composerHref: "/composer", rootCount: 1 } });
assert.match(savedDraftStory, /Engagements et cartes prévues.*Brouillon Composer/u);
assert.doesNotMatch(savedDraftStory, /Préparer une dépense/u);
const budget = presentBudgetJourney(sampleScenario, live.referencePlan);
const stages = forecastBudgetReading(budget.amounts);
const fixedStates = forecastFixedEvidence([
  { state: "OBSERVED", amount: "71.00", observedAmount: "70.00" },
  { state: "OVERDUE_UNOBSERVED", amount: "75.00" },
  { state: "EXPECTED", amount: "45.00" },
  { state: "CANCELLED", amount: "20.00" },
]);
assert.deepEqual(fixedStates, { paid: "70.00", bank: "70.00", pending: "75.00", due: "45.00" });
const decision = presentForecastDecision(sampleScenario, live.referencePlan, []);
const fixedOnly = presentForecastDecision({ ...sampleScenario, planningReference: { ...sampleScenario.planningReference,
  certainOutflows: { ...sampleScenario.planningReference.certainOutflows,
    items: sampleScenario.planningReference.certainOutflows.items.map(item => ({ ...item, state: "OVERDUE_UNOBSERVED", amount: "2.99" })) },
} }, live.referencePlan, []);
assert.equal(fixedOnly.commitments.pending, "0.00", "Fixed debits stay out of Composer commitments");
assert(Number(fixedOnly.reserved) > 0, "Fixed debits remain in the summary to verify");
assert.equal(decision.essentialRemaining, total(budget.evidence.fixed.due, sampleScenario.economicPlan.narrative.prediction.essentialRemaining.central));
assert.match(html, /data-forecast-module="other-spending".*Loisirs et autres dépenses.*data-budget-step="leisure"/);
assert.doesNotMatch(html, /data-budget-step="projects"/);
assert.match(html, /data-forecast-toolbar/);
assert.match(html, /Fin de mois/);
assert.match(html, /data-forecast-account/);
assert.match(html, /Estimation du mois.*Déjà engagé/);
const { previewForecastExtra } = require("../src/app/mois-a-venir/forecast-extra-action.ts");
assert.deepEqual(await previewForecastExtra("250.00", null, "080,25"), { margin: "169.75", bank: null });
assert.deepEqual(await previewForecastExtra("50.00", "20.00", "80"), { margin: "-30.00", bank: "-60.00" });
assert.deepEqual(await previewForecastExtra(null, null, "80"), { margin: null, bank: null });
assert.deepEqual(await previewForecastExtra("250.00", "125.00", "0"), { margin: null, bank: null });
assert.match(html, /data-forecast-card-counts/);
assert.match(html, /Dépenses estimées/);
assert.match(html, /Validées par vous/);
assert.match(html, /Confirmées en banque/);
assert.equal(total(budget.amounts.groceries, budget.amounts["tobacco-vape"], budget.amounts.vehicle ?? "0.00", budget.amounts.essential), sampleScenario.economicPlan.necessaryVariables.total.central);
assert.equal(total(budget.amounts["work-adrien"] ?? "0.00", budget.amounts["work-manon"] ?? "0.00", budget.amounts.leisure ?? "0.00", budget.amounts.optional), sampleScenario.economicPlan.flexibleVariables.total.central);
for (const key of ["groceries", "tobacco-vape"]) {
  assert.equal(budget.amounts[key], sampleScenario.economicPlan.narrative.prediction.essential.find(category => category.key === key).baselineProvision.central);
  assert.match(html, new RegExp(key === "groceries" ? "Courses alimentaires" : "Tabac et vape"));
}
assert.equal(stages.at(-1).remaining, budget.amounts.margin);
assert.deepEqual(stages.slice(0, 3).map(stage => stage.id), ["resources", "fixed", "savings"]);
assert(stages.findIndex(stage => stage.id === "work-adrien") > stages.findIndex(stage => stage.id === "vehicle"));
assert(stages.findIndex(stage => stage.id === "leisure") > stages.findIndex(stage => stage.id === "work-adrien"));
const partialStages = forecastBudgetReading({ ...budget.amounts, resources: null, margin: null });
assert(partialStages.every(stage => stage.remaining === null));
assert.equal(partialStages[1].amount, budget.amounts.fixed);
const experiment = forecastBudgetReading(budget.amounts, { purchase: "15.00", savings: "25.00" });
assert.equal(total(experiment.find(stage => stage.id === "optional").remaining, "25.00"), stages.find(stage => stage.id === "optional").remaining);
assert.equal(experiment.find(stage => stage.id === "leisure").amount, total(budget.amounts.leisure ?? "0.00", budget.amounts.projects, "15.00"));
assert.equal(total(experiment.at(-1).remaining, "40.00"), budget.amounts.margin);
assert.match(html, /data-forecast-variant="plan"/);
for (const title of ["Ressources du mois", "Charges fixes", "Fin de mois", "Voiture", "Dépenses liées au travail", "Loisirs et autres dépenses", "Courses alimentaires", "Tabac et vape", "Épargne et cagnottes", "Sorties, restos, loisirs et achats prévus", "Charges contraintes", "À moduler", "Réduire une estimation", "Ajouter au budget", "Tester une réservation"]) assert(html.includes(title), title);
const emptyResiduals = stages.filter(stage => ["essential", "optional"].includes(stage.id) && stage.amount === "0.00").map(stage => stage.id);
assert.deepEqual([...html.matchAll(/data-budget-step="([^"]+)"/g)].map(match => match[1]), stages.filter(stage => !emptyResiduals.includes(stage.id)).map(stage => stage.id));
assert(html.indexOf('data-budget-step="savings"') < html.indexOf('data-forecast-module="modulation"'));
assert(html.indexOf('data-forecast-module="modulation"') < html.indexOf('data-forecast-module="deadlines"'));
assert.match(html, /data-choice-group="reduce".*data-choice-group="add"/);
assert(html.indexOf("Cartes du mois") < html.indexOf("Fin de mois"));
assert.doesNotMatch(html, /Achats en plus|data-forecast-module="verification"/);
const { trackPlannedCards, summarizeCardTracking } = require("../src/server/phase2/card-tracking.ts");
const card = { title: "Sortie", grossCost: "20.00", context: {}, status: "PLANNED" };
const tracked = trackPlannedCards("2026-10", "2026-10-15", [
  { ...card, id: "incomplete", plannedDate: null },
  { ...card, id: "ready", plannedDate: "2026-10-16" },
  { ...card, id: "overdue", plannedDate: "2026-10-14" },
  { ...card, id: "human", plannedDate: "2026-10-14", status: "DECLARED_REALIZED" },
  { ...card, id: "bank", plannedDate: "2026-10-12", status: "DECLARED_REALIZED", observedMatch: { bankObserved: true } },
], []);
assert.deepEqual(tracked.map(card => card.lane), ["incomplete", "ready", "overdue", "human", "evidence"]);
assert.deepEqual(summarizeCardTracking(tracked), { future: 2, overdue: 1, validated: 2, unpriced: 0, humanAmount: "20.00" });
assert.doesNotMatch(html,/forecast-reading|data-forecast-detail/);
const partial=deriveMonthScenario(live,{...inputs,declaredResources:{"benefit:swile":"190.00"}},null,"2026-10-01");
assert.equal(partial.economicPlan.economicResources,"3738.99");
assert.deepEqual(partial.planningReference.resources.map(resource=>resource.amount),["1988.39","1560.60","190.00",null]);
assert.deepEqual(partial.planningReference.certainOutflows,first.certainOutflows);
const partialHtml=renderStory({scenario:partial,draft:{composerHref:"/mois-a-venir/composer?month=2026-10",rootCount:2}});
for(const title of ["Ressources du mois","Charges fixes","Voiture","Courses alimentaires","Tabac et vape","Une sortie ou un achat","Brouillon Composer","Dépenses estimées"])
  assert.ok(partialHtml.includes(title),title);
assert.doesNotMatch(partialHtml,/id="essential-projection"/);
assert.match(partialHtml,/Calcul avec les ressources chiffrées/);
const { forecastCashPath } = require("../src/server/phase2/forecast-cash-path.ts");
const { readForecastMoves } = require("../src/server/phase2/forecast-move.ts");
const debit = { date: "2026-10-28", amount: "-700", label: "Échéance" };
const dated = forecastCashPath("100", [
  { date: "2026-10-25", amount: "500", label: "Salaire" }, debit,
  { date: "2026-10-30", amount: "150", label: "Rentrée" },
], []);
assert.equal(dated.lowest.amount, "-100.00");
assert.equal(dated.firstShortfall.date, "2026-10-28");
assert.equal(dated.points.at(-1).amount, "50.00");
assert.equal(forecastCashPath("100", [{ date: debit.date, amount: "650", label: "Rentrée" }, debit], []).lowest.amount, "-600.00");
assert.equal(forecastCashPath(null, [debit], ["Solde inconnu"]).lowest, null);
const { afterForecastAddition, applyForecastReductions, forecastAdjustableRemainder, forecastReductionFits, readForecastEdits, withUndatedForecastEdits } = require("../src/server/phase2/forecast-adjustments.ts");
const edits = readForecastEdits({ purchase: "80", savings: "40,50", reductions: [{ key: "groceries", amount: "20", keep: "40" }] });
const beforeRepair = forecastCashPath("150.00", [{ date: "2026-10-10", amount: "500.00", label: "Salaire" }], []);
const repair = readForecastEdits({ purchase: "300", purchaseDate: "2026-10-08", alternativeDate: "2026-10-12",
  purchaseKind: "repair", deposit: "40", depositDate: "2026-10-05" }, "2026-10", "2026-10-01");
assert.equal(withUndatedForecastEdits(beforeRepair, repair).firstShortfall.amount, "-150.00");
assert.equal(withUndatedForecastEdits(beforeRepair, repair, repair.alternativeDate).firstShortfall, null);
assert.equal(withUndatedForecastEdits(beforeRepair, repair).points.at(-1).amount, "350.00");
assert.throws(() => readForecastEdits({ ...repair, deposit: "300" }, "2026-10", "2026-10-01"), TypeError);
const goalId = randomUUID(), cardId = randomUUID();
const reservationInputs = { ...inputs, declaredOutflows: [{ id: randomUUID(), label: "Cadeaux", amount: "80.00",
  kind: "SAVINGS", dueDate: null, adjustability: "PROTECTED", source: "ANNUAL_PLAN",
  annualGoalRef: "cagnotte:" + goalId, availableForLinkedPurchases: true }] };
const gift = { id: cardId, targetMonth: "2026-10", status: "PLANNED", plannedDate: "2026-10-12",
  costItems: [{ id: randomUUID(), assetKey: null, label: "Cadeau", quantity: "1", unitAmount: "60.00", baselineKey: null }],
  context: { savingsFunding: { goalId, useReservation: true } } };
const giftPlan = deriveMonthScenario(live, reservationInputs, null, "2026-10-01", [gift]).economicPlan;
assert.equal(giftPlan.savingsAllocations.total, "20.00");
assert.equal(giftPlan.savingsPurchaseCoverage[cardId], "60.00");
assert.equal(giftPlan.plannedExpenses.grossCost, "60.00");
const { withGroceryRemainder } = require("../src/server/phase2/forecast-adjustments.ts");
const groceryCtx = { forecast: live, inputs, expenses: [], asOf: "2026-10-18" };
const originalGroceries = category(deriveMonthScenario(live, inputs, null, groceryCtx.asOf).economicPlan, "groceries");
const revisedGroceries = category(deriveMonthScenario(live, withGroceryRemainder(groceryCtx, "90.00").inputs, null, groceryCtx.asOf).economicPlan, "groceries");
assert.deepEqual(revisedGroceries.pendingExpectedEconomic, originalGroceries.pendingExpectedEconomic);
assert.equal(revisedGroceries.futureExpectedEconomic.central, "90.00");
assert.equal(afterForecastAddition("200.00", edits), "79.50");
assert.equal(afterForecastAddition(null, edits), null);
assert.equal(forecastReductionFits(edits.reductions[0], "59.99"), false);
assert.equal(forecastReductionFits(edits.reductions[0], "60.00"), true);
assert.throws(() => readForecastEdits({ reductions: [{ key: "groceries", amount: "10" }] }), TypeError);
assert.throws(() => readForecastEdits({ savings: "-1" }), TypeError);
assert(withUndatedForecastEdits(dated, edits).missing.length > 0);
assert.equal(forecastAdjustableRemainder({ pendingExpectedEconomic: { central: "12" }, remainingForecastEconomic: { central: "150" } }), null);
const groceryForecast = sampleScenario.economicPlan.narrative.prediction.essential.find(category => category.key === "groceries");
if (Number(forecastAdjustableRemainder(groceryForecast)) > 10) {
  const changed = applyForecastReductions({ forecast: live, inputs, asOf: "2026-10-01", expenses: [] }, [
    { key: "groceries", amount: "10", keep: "1" },
  ]);
  assert.equal(Number(changed.decision.assumptions.groceries.amount), Number(groceryForecast.remainingForecastEconomic.central) - 10);
}
const { julyBudgetWindow } = require("../src/server/phase2/planner/july-budget.ts");
const { ForecastDiagnosis } = require("../src/app/mois-a-venir/forecast-decision.tsx");
const window = julyBudgetWindow({
  plannedIncome: "638.00", totalExpenses: { low: "2390.00", central: "2500.00", high: "2600.00" },
  fixedConfirmed: "950.00", rows: [{ recorded: "290.00" }, { recorded: "120.00" }],
});
assert.deepEqual(window, { income: "638.00", expenses: "1140.00", difference: "-502.00" });
const renderDiagnosis = (overrides = {}) => renderToStaticMarkup(React.createElement(ForecastDiagnosis, {
  month: "2026-07", cutoff: "2026-07-15", margin: "-502", range: ["-630", "-380"], remaining: window,
  bankEnd: null, cash: forecastCashPath(null, [], []), resourceNames: [], unpriced: 1, reserved: "40.00", restaurant: null,
  action: { id: "pending", label: "Vérifier les dépenses" }, ...overrides,
}));
const julyDiagnosis = renderDiagnosis();
assert.match(julyDiagnosis, /Sur le compte le .*15 juil/);
assert.match(julyDiagnosis, /Solde inconnu/);
assert.match(julyDiagnosis, /Dépenses à couvrir/);
assert.match(julyDiagnosis, /502,00[^<]*manquent/);
assert.match(julyDiagnosis, /0 € de marge/);
assert.match(renderDiagnosis({ margin: "500", range: ["200", "800"] }), /La marge du budget est positive\. Le compte reste à vérifier/);
assert.match(renderDiagnosis({ margin: "500", range: ["-30", "800"], bankEnd: "300", unpriced: 0 }), /Le scénario coûteux absorbe la marge/);
assert.deepEqual(readForecastMoves([{ id: habitual.id, date: "2026-11-02" }], "2026-10", "2026-10-01"), [{ id: habitual.id, date: "2026-11-02" }]);
assert.throws(() => readForecastMoves([{ id: habitual.id, date: "2026-11-31" }], "2026-10", "2026-10-01"), TypeError);
assert.throws(() => readForecastMoves([{ id: habitual.id, date: "2026-12-01" }], "2026-10", "2026-10-01"), TypeError);
const observedId=randomUUID();
const confirmedProject={...habitual,status:"DECLARED_REALIZED",context:{realityLink:{kind:"OPERATION",id:observedId,linkMode:"USER_CONFIRMED"}}};
const partialWithObservation=deriveMonthScenario({...live,predictionEvidence:{...evidence,currentEconomicEntries:[
  {operationId:observedId,date:"2026-10-22",amount:"60.00",subcategory:"Restaurant",person:null,merchant:null},
]}},partial.inputs,null,"2026-10-23",[confirmedProject]);
assert.equal(partialWithObservation.economicPlan.economicResources,"3738.99");
assert.equal(partialWithObservation.observationMatches[0]?.plannedExpenseId,habitual.id);
assert.equal(partialWithObservation.observationMatches[0]?.declared,true);
const { ArchivedMonthForecast } = require("../src/app/mois-a-venir/archived-month-forecast.tsx");
const { archivedForecastCutoff, forecastWindowMonths, showsArchivedForecast, monthEntry, officialForecastLabel } = require("../src/app/mois-a-venir/month-entry.ts");
const { buildMonthReference } = require("../src/server/phase2/month-reference.ts");
assert.equal(forecastWindowMonths.length,17);
assert.equal(forecastWindowMonths[0],"2026-08");
assert.equal(forecastWindowMonths.at(-1),"2027-12");
assert.equal(showsArchivedForecast("2026-08","2026-11",undefined),false);
assert.equal(showsArchivedForecast("2026-08","2026-11","previsions"),true);
assert.equal(showsArchivedForecast("2026-08","2026-11","bilan"),false);
assert.equal(showsArchivedForecast("2026-11","2026-11",undefined),false);
assert.equal(showsArchivedForecast("2026-07","2026-11",undefined),false);
assert.equal(officialForecastLabel(monthEntry("2026-10-25","2026-11",[])), "Voir les prévisions au 25 octobre");
assert.equal(officialForecastLabel(monthEntry("2026-11-30","2026-11",[])), "Voir les prévisions au 30 novembre");
assert.equal(archivedForecastCutoff("2026-11"), "2026-10-31");
assert.equal(officialForecastLabel(monthEntry("2026-12-01","2026-11",[])), "Voir la prévision archivée du 31 octobre");
const workMealEstimates = new Set();
for (const month of forecastWindowMonths) {
  const monthReference = buildMonthReference(referenceEvidence,month,["2026-03-31","2026-05-31","2026-07-31"].map(date=>({componentKey:"obligation:edf",date})));
  workMealEstimates.add(monthReference.flexible.find(item=>item.key==="manon-work-meals").central);
  const monthForecast = {...forecast,meta:{...forecast.meta,targetMonth:month},referencePlan:monthReference};
  const beforeMonth = new Date(Date.parse(`${month}-01T00:00:00Z`)-86400000).toISOString().slice(0,10);
  const monthScenario = deriveMonthScenario(monthForecast,defaultMonthInputs(),null,beforeMonth);
  const dueDate = monthScenario.planningReference.certainOutflows.items.find(item=>item.key==="obligation:edf").date;
  assert.equal(new Date(`${dueDate}T12:00:00Z`).toISOString().slice(0,10),dueDate);
  assert.ok(dueDate.startsWith(month));
  assert.equal(monthScenario.planningReference.resources.find(resource=>resource.key==="benefit:swile").amount,null);
}
assert.ok(workMealEstimates.size>1,"Workday-dependent monthly estimates vary across the window");
const archive=renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(ArchivedMonthForecast,{
  entry:monthEntry("2026-11-23","2026-10",[]),forecast:live,scenario:partial,cutoff:"2026-09-30",initialFocus:{row:"resources"},
})));
assert.match(archive,/Fin de mois/);
assert.match(archive,/month=2026-10&amp;vue=bilan/);
assert.match(archive,/data-forecast-workspace/);
assert.match(archive,/data-forecast-module="essentials"/);
assert.doesNotMatch(archive,/Modifier le solde Banque|Ajouter une dépense|Compléter les ressources|Déjà observé/);
// Precision controls now belong to the existing OverlayFrame, outside the narrative.
assert(!fs.readFileSync("src/app/mois-a-venir/month-forecast-view.tsx","utf8").includes("Améliorer la précision du mois"));
assert(fs.readFileSync("src/app/mois-a-venir/month-control-update.tsx","utf8").includes("save-bank-balance"));
assert(fs.readFileSync("src/app/mois-a-venir/month-control-center.tsx","utf8").includes("<OverlayFrame"));
console.log("PASS: V4 narrative order, robust recent quantiles, remaining days/workdays, imported vs future, optional zero/frequency/price, root/slot anti-double-count, marginal impact, lifecycle neutrality, Preview/Save/reload and historical zero-write");
