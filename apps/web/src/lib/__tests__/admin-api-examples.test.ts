import { describe, expect, it } from "vitest";
import { PRODUCTION_API_BASE_URL, PRODUCTION_API_EXAMPLES } from "@/lib/admin-api-examples";

describe("admin production HTTP examples", () => {
	it("uses the production API base URL and Bearer authentication", () => {
		const code = PRODUCTION_API_EXAMPLES.map((example) => example.code).join("\n");

		expect(PRODUCTION_API_BASE_URL).toBe("https://visibility.roas.in/api/v1");
		expect(code).toContain("https://visibility.roas.in/api/v1/me");
		expect(code).toContain("Authorization: Bearer elmo_YOUR_API_KEY");
		expect(code).not.toMatch(/npm install|pip install|@elmohq\/sdk|elmo-sdk|ELMO_API_KEY|ELMO_BASE_URL|npx skills add/);
	});
});
