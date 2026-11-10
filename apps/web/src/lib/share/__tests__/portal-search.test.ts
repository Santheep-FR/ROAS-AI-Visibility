import { describe, expect, it } from "vitest";
import { keepPortalFilters, switchPortalBrand } from "@/lib/share/portal-search";

describe("portal filter URL state", () => {
	it("keeps active filters when moving between sections of the same brand", () => {
		expect(
			keepPortalFilters(
				{ brand: "default", tags: "pricing", lookback: "1w", model: "gpt-5", country: "US" },
				"default",
			),
		).toEqual({ brand: "default", tags: "pricing", lookback: "1w", model: "gpt-5", country: "US" });
	});

	it("lets an in-page link add keys without dropping the current filters", () => {
		expect(
			keepPortalFilters({ brand: "default", tags: "pricing", lookback: "1m" }, "default", {
				prompts: "prompt-1",
				sentiment: "positive",
			}),
		).toEqual({
			brand: "default",
			tags: "pricing",
			lookback: "1m",
			prompts: "prompt-1",
			sentiment: "positive",
		});
	});

	it("pins the layout's brand id over whatever an in-page link tried to set", () => {
		expect(keepPortalFilters({ brand: "default" }, "default", { brand: "nike" }).brand).toBe("default");
	});

	it("clears filters when the client switches to another assigned brand", () => {
		expect(switchPortalBrand("seeded-slug-brand")).toEqual({ brand: "seeded-slug-brand" });
	});
});
