import { parseScrapeTargets, providersByModel } from "@workspace/config/scrape-targets";
import type { ProviderAccess } from "@workspace/lib/providers";
import { describeProvider, resolveProviderAccess } from "@workspace/lib/providers";
import { estimateRunCostUsd } from "@workspace/lib/usage";
import { PRODUCTION_API_BASE_URL, PRODUCTION_API_EXAMPLES } from "@/lib/admin-api-examples";
import { requireAdmin } from "@/server/admin-guard.server";

export interface ConfiguredTarget {
	model: string;
	providerId: string;
	providerName: string;
	access: ProviderAccess;
	version: string | null;
	webSearch: boolean;
	costPerRunUsd: number | null;
}

export interface UnconfiguredPlatform {
	model: string;
	providers: { id: string; name: string; access: ProviderAccess }[];
}

export interface ProviderOverview {
	configured: ConfiguredTarget[];
	unconfigured: UnconfiguredPlatform[];
	productionApiBaseUrl: typeof PRODUCTION_API_BASE_URL;
	productionExamples: typeof PRODUCTION_API_EXAMPLES;
}

function buildProviderOverview(): ProviderOverview {
	const configs = parseScrapeTargets(process.env.SCRAPE_TARGETS);
	const configuredModels = new Set(configs.map((config) => config.model));
	const unconfigured: UnconfiguredPlatform[] = [];

	for (const [model, providerIds] of providersByModel()) {
		if (configuredModels.has(model)) continue;
		unconfigured.push({
			model,
			providers: providerIds.map((id) => {
				const provider = describeProvider(id);
				return { id: provider.id, name: provider.name, access: provider.access };
			}),
		});
	}

	return {
		configured: configs.map((config) => {
			const provider = describeProvider(config.provider);
			return {
				model: config.model,
				providerId: config.provider,
				providerName: provider.name,
				access: resolveProviderAccess(config),
				version: config.version ?? null,
				webSearch: config.webSearch,
				costPerRunUsd: estimateRunCostUsd(config.provider, config.webSearch),
			};
		}),
		unconfigured,
		productionApiBaseUrl: PRODUCTION_API_BASE_URL,
		productionExamples: PRODUCTION_API_EXAMPLES,
	};
}

/** The admin providers route loader calls this. requireAdmin runs before any target is read. */
export async function loadProviderOverview(): Promise<ProviderOverview> {
	await requireAdmin();
	return buildProviderOverview();
}
