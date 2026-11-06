import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TargetCountriesField } from "@/components/target-countries-field";

describe("TargetCountriesField", () => {
	it("shows country names for stored codes and explains an empty selection", () => {
		const empty = renderToStaticMarkup(<TargetCountriesField value={[]} onValueChange={() => {}} />);
		expect(empty).toContain("Target Countries");
		expect(empty).toContain("Select regions or countries...");
		expect(empty).toContain("Select a region, such as Europe");
		expect(empty).toContain("Leave empty to keep this brand on one unscoped run");

		const selected = renderToStaticMarkup(<TargetCountriesField value={["GB", "US"]} onValueChange={() => {}} />);
		expect(selected).toContain("United Kingdom");
		expect(selected).toContain("United States");
		expect(selected).not.toContain(">GB<");
		expect(selected).not.toContain(">US<");
	});
});
