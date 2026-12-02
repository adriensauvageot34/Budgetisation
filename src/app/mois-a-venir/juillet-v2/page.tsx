import { redirect } from "next/navigation";
import { JULY_COMPOSER_MONTH, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";

export default function JulyForecastLegacyPage() {
  redirect(realizedComposerHref(JULY_COMPOSER_MONTH));
}
