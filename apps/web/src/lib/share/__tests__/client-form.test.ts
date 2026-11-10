import { describe, expect, it } from "vitest";
import { type ClientFormValues, checkExpiry, EXPIRY_CHOICES, validateClientForm } from "../client-form";
import { buildShareUrl } from "../url";

const NOW = new Date("2026-11-09T12:00:00.000Z");

const valid: ClientFormValues = { name: "Acme", brandIds: ["brand-1"], expiryChoice: "30", customDate: "" };

describe("checking the Add Client form", () => {
	it("accepts a name, brands and the default 30-day expiry", () => {
		expect(validateClientForm(valid, NOW)).toEqual({
			ok: true,
			data: { name: "Acme", brandIds: ["brand-1"], expiry: { kind: "days", days: 30 } },
		});
	});

	it("trims the name and drops repeated brands", () => {
		const checked = validateClientForm({ ...valid, name: "  Acme  ", brandIds: ["a", "b", "a"] }, NOW);

		expect(checked).toMatchObject({ ok: true, data: { name: "Acme", brandIds: ["a", "b"] } });
	});

	it("asks for a name, at most 100 characters", () => {
		expect(validateClientForm({ ...valid, name: "   " }, NOW)).toEqual({
			ok: false,
			errors: { name: "Enter a client name" },
		});
		expect(validateClientForm({ ...valid, name: "x".repeat(101) }, NOW)).toMatchObject({
			ok: false,
			errors: { name: expect.stringContaining("100") },
		});
		expect(validateClientForm({ ...valid, name: "x".repeat(100) }, NOW).ok).toBe(true);
	});

	it("asks for at least one brand", () => {
		expect(validateClientForm({ ...valid, brandIds: [] }, NOW)).toEqual({
			ok: false,
			errors: { brands: "Choose at least one brand" },
		});
	});

	it("reports every problem at once", () => {
		const checked = validateClientForm({ name: "", brandIds: [], expiryChoice: "custom", customDate: "" }, NOW);

		expect(checked.ok).toBe(false);
		expect(checked.ok === false && Object.keys(checked.errors).sort()).toEqual(["brands", "expiry", "name"]);
	});
});

describe("choosing when a link expires", () => {
	it("offers 7, 15, 30, 60 and 90 days, a custom date and never", () => {
		expect(EXPIRY_CHOICES.map((choice) => choice.value)).toEqual(["7", "15", "30", "60", "90", "custom", "never"]);
	});

	it.each([
		["7", { kind: "days", days: 7 }],
		["15", { kind: "days", days: 15 }],
		["60", { kind: "days", days: 60 }],
		["90", { kind: "days", days: 90 }],
		["never", { kind: "never" }],
	] as const)("turns %s into the matching expiry", (choice, expiry) => {
		expect(checkExpiry(choice, "", NOW)).toEqual({ ok: true, expiry });
	});

	it("accepts a custom date from today onwards", () => {
		expect(checkExpiry("custom", "2026-11-09", NOW)).toEqual({
			ok: true,
			expiry: { kind: "date", date: "2026-11-09" },
		});
		expect(checkExpiry("custom", "2027-02-01", NOW).ok).toBe(true);
	});

	it("rejects a missing, malformed or past custom date", () => {
		for (const date of ["", "soon", "2026-13-40", "2026-11-08"]) {
			expect(checkExpiry("custom", date, NOW).ok).toBe(false);
		}
	});
});

describe("building the address a client opens", () => {
	it("joins the app address, the client path and the token", () => {
		expect(buildShareUrl("https://app.example.com", "abc_123-XYZ")).toBe("https://app.example.com/client/abc_123-XYZ");
	});

	it("does not double the slash after a trailing one", () => {
		expect(buildShareUrl("https://app.example.com/", "tok")).toBe("https://app.example.com/client/tok");
	});
});
