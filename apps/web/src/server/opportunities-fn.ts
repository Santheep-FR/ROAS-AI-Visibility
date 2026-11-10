/**
 * Its own module so the client graph resolves only this wrapper: a server
 * function's body is stripped on the way to the browser, and the pipeline behind
 * it never has to be browser-safe.
 */
import { createServerFn } from "@tanstack/react-start";
import { marketById } from "@workspace/lib/markets";
import { z } from "zod";
import { requireBrandReader } from "@/server/brand-reader.server";
import { resolveRequestedLocation } from "@/server/country-filter";
import { type OpportunitiesResponse, resolveOpportunities } from "@/server/opportunities";

export const getOpportunitiesFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			timezone: z.string().default("UTC"),
			country: z.string().optional(),
			market: z.string().optional(),
		}),
	)
	.handler(async ({ data }): Promise<OpportunitiesResponse> => {
		const reader = await requireBrandReader(data.brandId);
		const location = await resolveRequestedLocation(data.brandId, data);
		const market = Array.isArray(location) ? (marketById(data.market)?.id ?? null) : null;
		// A client's page view reads the stored report; only a member's can start a new one.
		return await resolveOpportunities(data.brandId, data.timezone, location, market, {
			generate: reader.kind === "member",
		});
	});
