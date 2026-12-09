import { MonthAllocationPage } from "../objectifs/allocation-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Consommables" };

export default function ConsumablesPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  return <MonthAllocationPage searchParams={searchParams} consumables />;
}
