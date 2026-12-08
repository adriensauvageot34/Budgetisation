"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { preserveMonthForecast, updateMonthInputs, type simulateMonthBehavior } from "./actions";
import { categoryDecisionCapabilities, type CategoryDecisionCapabilities } from "@/domain/phase2/month-choice-contract";
import { controlMoney } from "@/domain/phase2/month-control-display";
import { CurrencyStepper, ControlFormFields } from "./currency-stepper";
import material from "./month-material.module.css";
type MonthDecisionProjection = Extract<Awaited<ReturnType<typeof simulateMonthBehavior>>, { ok: true }>["decision"];
type MonthCategoryControl = MonthDecisionProjection["categoryControls"][number];

const money = (value: string | number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(Number(value));
const button = `${material.clayButton} px-4 py-2 text-sm font-bold disabled:opacity-50`;
const field = `${material.field} px-3 py-2 text-sm`;

export function MonthAssumptionEditor({ categoryKey, label, targetMonth, settings, capabilities }: {
  categoryKey: string; label: string; targetMonth: string; settings: MonthDecisionSettings; capabilities?: CategoryDecisionCapabilities }) {
  if (categoryDecisionCapabilities(categoryKey, capabilities)?.adjustability !== "ADJUSTABLE") return null;
  const assumption = settings.assumptions[categoryKey as keyof typeof settings.assumptions];
  return <ActiveChoiceEditor key={`${categoryKey}:${assumption?.mode}:${assumption?.amount}`} categoryKey={categoryKey} label={label} targetMonth={targetMonth} initialMode={assumption?.mode ?? "NONE"} initialAmount={assumption?.amount ?? "0.00"} />;
}

function ActiveChoiceEditor({ categoryKey, label, targetMonth, initialMode, initialAmount }: { categoryKey: string; label: string; targetMonth: string; initialMode: "NONE" | "LOWER" | "HIGHER" | "CUSTOM"; initialAmount: string }) {
  const [mode, setMode] = useState(initialMode), [amount, setAmount] = useState(initialAmount);
  return <section><h3 className="text-2xl font-black">Comment voyez-vous {label} ce mois-ci ?</h3>
    <p className="mt-3 text-sm text-slate-600">Un choix pour ce mois. Les achats réalisés et les projets explicites restent comptés.</p>
    <form action={updateMonthInputs} className="mt-6 space-y-6"><ControlFormFields month={targetMonth} intent={mode === "NONE" ? "clear-month-assumption" : "save-month-assumption"} values={{ categoryKey, assumptionMode: mode }} />
      <div className="flex flex-wrap gap-3">{([["LOWER", "Moins"], ["NONE", "Comme d’habitude"], ["HIGHER", "Plus"], ["CUSTOM", "Montant précis"]] as const).map(([key, title]) => <button type="button" key={key} aria-pressed={mode === key} className={`${material.clayChip} px-4 py-3 font-bold`} onClick={() => setMode(key)}>{title}</button>)}</div>
      {mode === "LOWER" || mode === "HIGHER" ? <p className="text-lg font-bold">{mode === "LOWER" ? "−20 %" : "+20 %"} sur le reste habituel</p> : mode === "CUSTOM" ? <CurrencyStepper value={amount} onChange={setAmount} name="assumptionAmount" label={`le reste prévu ${label}`} /> : <p>Les habitudes connues servent de référence.</p>}
      <button className={`${material.clayPrimary} px-5 py-3 font-bold`}>Enregistrer mon choix</button></form>
  </section>;
}

export function CategoryTargetEditor({ control, targetMonth }: { control: MonthCategoryControl; targetMonth: string }) {
  if (!control.capabilities.targetAllowed) return null;
  return <div className="mt-2 text-sm">
    <p className="text-slate-600">Déjà réalisé : <strong>{money(control.realized)}</strong> · Prévu ce mois : <strong>≈ {money(control.forecast)}</strong></p>
    {control.target === null ? <p className="mt-1 text-slate-500">Aucun objectif défini</p> : <p className="mt-1 font-semibold">Objectif : {controlMoney(control.target, true)} · <span className={control.status === "UNDER_TARGET" || control.status === "ON_TARGET" ? "text-emerald-800" : "text-amber-900"}>
      {control.status === "ALREADY_OVER_TARGET" ? `Déjà dépassé de ${money(control.realizedOverTarget)}` : control.status === "FORECAST_OVER_TARGET" ? `≈ ${money(control.varianceToTarget!)} au-dessus` : control.status === "ON_TARGET" ? "À l’objectif" : `≈ ${money(control.marginToTarget!)} de marge`}</span></p>}
    <details className={`${material.disclosure} mt-2`}><summary className="cursor-pointer font-bold text-violet-900">{control.target === null ? "Définir un objectif" : "Modifier"}</summary>
      <form action={updateMonthInputs} className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="targetMonth" value={targetMonth} /><input type="hidden" name="intent" value="save-category-target" /><input type="hidden" name="categoryKey" value={control.key} />
        <label className="grid gap-1 text-sm">Objectif {control.label} (€)<input className={`${field} w-32`} type="number" name="categoryTarget" min="0" step="0.01" required defaultValue={control.target ?? ""} /></label>
        <button className={button}>Enregistrer</button></form>
      <p className="mt-2 text-xs text-slate-600">Un repère pour ce mois, sans création de dépense ni copie au mois suivant.</p>
    </details>
    {control.target !== null && <form action={updateMonthInputs} className="mt-2"><input type="hidden" name="targetMonth" value={targetMonth} /><input type="hidden" name="intent" value="clear-category-target" /><input type="hidden" name="categoryKey" value={control.key} /><button className="text-xs font-bold underline">Retirer l’objectif</button></form>}
  </div>;
}

export function MonthGoalEditor({ targetMonth, settings, goal }: { targetMonth: string; settings: MonthDecisionSettings;
  goal: { globalDelta: string | null; globalSatisfied: boolean } }) {
  return <section className={`${material.glassSoft} p-4`}><h3 className="font-bold">Notre objectif de fin de mois</h3>
    <p className="mt-2 text-xs text-slate-600">Un repère personnel, sans déduction ni création de dépense. Il ne se transmet pas au mois suivant.</p>
    <form action={updateMonthInputs} className="mt-3 flex items-end gap-2"><input type="hidden" name="targetMonth" value={targetMonth} /><input type="hidden" name="intent" value="save-month-goal" />
      <label className="text-sm">Garder au moins<input className={`${field} ml-2 w-32`} type="number" min="0" step="0.01" name="monthGoal" required defaultValue={settings.goal ?? ""} /> €</label><button className={button}>Enregistrer l’objectif</button></form>
    {settings.goal !== null && <><p className="mt-3 text-sm">{goal.globalSatisfied ? "Objectif respecté" : "Écart à l’objectif"} · {goal.globalDelta === null ? "Projection à compléter" : money(goal.globalDelta)}</p>
      <form action={updateMonthInputs} className="mt-2"><input type="hidden" name="targetMonth" value={targetMonth} /><input type="hidden" name="intent" value="clear-month-goal" /><button className="text-xs font-bold underline">Retirer l’objectif</button></form></>}
  </section>;
}

export function PreserveForecastButton({ targetMonth }: { targetMonth: string }) {
  const router = useRouter(), [pending, startTransition] = useTransition(), [message, setMessage] = useState<string | null>(null);
  return <div className="mt-2 border-t border-violet-200 pt-2" data-forecast-preserve>
    <button type="button" className={button} aria-disabled={pending} onClick={() => {
      if (pending) return;
      setMessage(null);
      startTransition(async () => {
        try { const result = await preserveMonthForecast(targetMonth); setMessage(result.message); if (result.ok) router.refresh(); }
        catch { setMessage("L’estimation n’a pas été conservée. Réessayez."); }
      });
    }}>{pending ? "Enregistrement…" : "Conserver cette estimation"}</button>
    <p className="mt-1 text-xs text-slate-600">Pour la comparer aux dépenses réelles dans le bilan du mois.</p>
    {message && <p role="status" className="mt-2 text-sm">{message}</p>}
  </div>;
}
