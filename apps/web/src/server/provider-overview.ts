import { createServerFn } from "@tanstack/react-start";

export type {
	ConfiguredTarget,
	ProviderOverview,
	UnconfiguredPlatform,
} from "@/server/provider-overview.server";

/**
 * The implementation lives in a server module and is imported from the handler.
 * The client compiler replaces that handler, so the route never loads requireAdmin.
 */
export const getProviderOverviewFn = createServerFn({ method: "GET" }).handler(async () => {
	const { loadProviderOverview } = await import("@/server/provider-overview.server");
	return loadProviderOverview();
});
