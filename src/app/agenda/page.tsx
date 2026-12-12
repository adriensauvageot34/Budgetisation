import { redirect } from "next/navigation";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { uuidSchema } from "@/domain/phase2/mobile-payment";
import { AgendaWorkspace } from "./workspace";

export const metadata = { title: "Google Agenda · Budgetisation" };
export const dynamic = "force-dynamic";

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ carte?: string; connexion?: string; action?: string }> }) {
  const params = await searchParams;
  const card = uuidSchema.safeParse(params.carte);
  const auth = await getBootstrapSession().catch(error => {
    if (!(error instanceof BootstrapAuthenticationRequiredError)) throw error;
    redirect("/connexion?retour=" + encodeURIComponent("/agenda" + (card.success ? "?carte=" + card.data : "")));
  });
  if (!auth.context.household) redirect("/acces-refuse");
  const intent = params.action === "reporter" || params.action === "annuler" ? params.action : undefined;
  return <AgendaWorkspace cardId={card.success ? card.data : undefined} consentFailed={params.connexion === "a-reprendre"} intent={intent} />;
}
