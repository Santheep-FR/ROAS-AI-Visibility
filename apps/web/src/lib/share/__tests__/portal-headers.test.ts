import { describe, expect, it } from "vitest";
import { CLIENT_PORTAL_HEADERS, deniedPortalLocation, isClientPortalPath } from "@/lib/share/portal-headers";

describe("client portal responses", () => {
	it("keep the link out of referrers, caches and search indexes", () => {
		expect(CLIENT_PORTAL_HEADERS["Referrer-Policy"]).toBe("no-referrer");
		expect(CLIENT_PORTAL_HEADERS["Cache-Control"]).toBe("no-store");
		expect(CLIENT_PORTAL_HEADERS["X-Robots-Tag"]).toContain("noindex");
	});

	it("apply to the portal, its pages and the link entry point, and nothing else", () => {
		for (const path of ["/client", "/client/visibility", "/client/abc123"]) {
			expect(isClientPortalPath(path)).toBe(true);
		}
		for (const path of ["/", "/clients", "/clientele", "/app/org/acme", "/api/v1/brands", "/admin"]) {
			expect(isClientPortalPath(path)).toBe(false);
		}
	});

	it("send a failed link to the portal without the token in the address", () => {
		expect(deniedPortalLocation(false)).toBe("/client");
		expect(deniedPortalLocation(true)).toBe("/client?limited=1");
	});
});
