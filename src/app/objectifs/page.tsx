import { MonthAllocationPage } from "./allocation-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Objectifs du mois" };

export default function ObjectivesPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  return <MonthAllocationPage searchParams={searchParams} />;
}
