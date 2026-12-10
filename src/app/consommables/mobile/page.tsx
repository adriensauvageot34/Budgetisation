import { withProductAuthentication } from "@/app/product-query";
import { defaultMobileShortcuts } from "@/domain/phase2/consumables-mobile";
import { readMobileShortcutSetup } from "@/server/phase2/consumables-mobile";
import { MobileStockSetup } from "./stock-setup";

export const dynamic = "force-dynamic";
export const metadata = { title: "Consommables mobile" };

export default async function MobileConsumablesPage() {
  const setup = await withProductAuthentication(readMobileShortcutSetup);
  return <MobileStockSetup initial={setup.shortcuts ?? defaultMobileShortcuts} active={setup.active} canPair={setup.canPair} places={setup.places} />;
}
