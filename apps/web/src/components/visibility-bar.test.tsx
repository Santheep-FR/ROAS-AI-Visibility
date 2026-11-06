import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VisibilityBar, VisibilityBarEmpty, visibilityHeroPercent } from "@/components/visibility-bar";
import { heroVisibilityPercent } from "@/server/visibility";

describe("visibility hero", () => {
	it("keeps an unplotted country empty instead of showing 0%", () => {
		expect(heroVisibilityPercent(null)).toBeNull();
		expect(visibilityHeroPercent(null, 0)).toBeNull();
		expect(visibilityHeroPercent(null, 8)).toBeNull();

		const empty = renderToStaticMarkup(<VisibilityBarEmpty />);
		expect(empty).toContain("No visibility data for the selected time range and filters.");
		expect(empty).not.toContain("0%");
	});

	it("shows 0% when runs were plotted and none of them mention the brand", () => {
		expect(heroVisibilityPercent(0)).toBe(0);
		expect(visibilityHeroPercent(0, 4)).toBe(0);

		const hero = renderToStaticMarkup(
			<VisibilityBar
				currentVisibility={0}
				totalRuns={4}
				totalPrompts={2}
				totalCitations={0}
				visibilityTimeSeries={[{ date: "2026-03-02", visibility: 0 }]}
				lookback="1w"
			/>,
		);
		expect(hero).toContain("0%");
		expect(hero).toContain("Visibility");
	});
});
