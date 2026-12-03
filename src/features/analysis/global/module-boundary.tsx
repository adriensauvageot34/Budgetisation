"use client";

import type { RootNavigationContext } from "@/navigation";
import { useProductModuleReadiness } from "@/components/runtime";
import { ErrorState, RefreshIndicator, SectionSkeleton, type UiTransportState } from "@/ui";

export function AnalysisGlobalModuleBoundary<T>({
  route,
  module,
  state,
  active,
  onActivate,
  children,
}: {
  readonly route: RootNavigationContext;
  readonly module: "baseline" | "typical" | "evolution" | "habits" | "profiles" | "universe";
  readonly state: UiTransportState<T>;
  readonly active: boolean;
  readonly onActivate: () => void;
  readonly children: (data: T) => React.ReactNode;
}) {
  const data = state.status === "success" ? state.response.data : state.status === "error" ? state.previousData?.data : undefined;
  const readiness = state.status === "idle" || state.status === "loading"
    ? "pending"
    : state.status === "error" && data === undefined
      ? "terminal_without_anchor"
      : "ready";
  useProductModuleReadiness(route, module, readiness);
  if (!active) return <button type="button" className="button-secondary" onClick={onActivate}>Afficher le détail</button>;
  if (state.status === "idle" || state.status === "loading") return <SectionSkeleton />;
  if (state.status === "error" && data === undefined) return <ErrorState error={state.error} />;
  if (data === undefined) return null;
  return <>{children(data)}{state.status === "success" && state.refreshing ? <RefreshIndicator announce /> : state.status === "error" ? <RefreshIndicator failed announce /> : null}</>;
}
