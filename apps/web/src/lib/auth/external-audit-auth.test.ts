import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalAuditAuthError, requireExternalAuditServiceToken } from "./external-audit-auth";

function requestWithToken(token?: string): Request {
	return new Request("http://localhost/api/v1/external-audits", {
		headers: token ? { Authorization: `Bearer ${token}` } : {},
	});
}

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("requireExternalAuditServiceToken", () => {
	it("rejects requests without a bearer token", () => {
		vi.stubEnv("EXTERNAL_AUDIT_SERVICE_TOKENS", "service-token");
		expect(() => requireExternalAuditServiceToken(requestWithToken())).toThrow(ExternalAuditAuthError);
	});

	it("rejects unknown tokens", () => {
		vi.stubEnv("EXTERNAL_AUDIT_SERVICE_TOKENS", "service-token");
		expect(() => requireExternalAuditServiceToken(requestWithToken("wrong"))).toThrow(ExternalAuditAuthError);
	});

	it("rejects every token when no tokens are configured", () => {
		vi.stubEnv("EXTERNAL_AUDIT_SERVICE_TOKENS", "");
		expect(() => requireExternalAuditServiceToken(requestWithToken("service-token"))).toThrow(ExternalAuditAuthError);
	});

	it("accepts a configured token", () => {
		vi.stubEnv("EXTERNAL_AUDIT_SERVICE_TOKENS", "old-token, service-token");
		expect(() => requireExternalAuditServiceToken(requestWithToken("service-token"))).not.toThrow();
	});
});
