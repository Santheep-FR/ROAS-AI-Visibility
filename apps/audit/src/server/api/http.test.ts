import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AuditConfigError } from "../config/env";
import { ProviderRequestError } from "../providers/types";
import { DuplicateAuditError, RateLimitError } from "../services/errors";
import { errorResponse } from "./http";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

async function body(response: Response): Promise<{ error?: string; message?: string }> {
	return (await response.json()) as { error?: string; message?: string };
}

describe("api error normalization", () => {
	it("returns a safe server-configuration response and logs the failing key", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const error = new AuditConfigError("AUDIT_DATABASE_URL is required.", "AUDIT_DATABASE_URL");

		const response = errorResponse(error, { operation: "audit_submission" });
		const payload = await body(response);

		expect(response.status).toBe(500);
		expect(payload).toEqual({
			error: "server_configuration",
			message: "The audit service is not configured correctly. Please try again later.",
		});
		expect(log).toHaveBeenCalledWith(expect.stringContaining("operation=audit_submission"));
		expect(log).toHaveBeenCalledWith(expect.stringContaining("configKey=AUDIT_DATABASE_URL"));
	});

	it("returns a safe database-unavailable response for connection errors", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const error = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });

		const response = errorResponse(error);
		const payload = await body(response);

		expect(response.status).toBe(500);
		expect(payload.error).toBe("database_unavailable");
		expect(payload.message).toContain("temporarily unavailable");
	});

	it("keeps generic errors generic to clients", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});

		const response = errorResponse(new Error("unexpected internal detail"));
		const payload = await body(response);

		expect(response.status).toBe(500);
		expect(payload.error).toBe("internal_error");
		expect(payload.message).not.toContain("unexpected internal detail");
	});

	it("preserves validation, duplicate, and rate-limit contracts", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const parsed = z.object({ name: z.string() }).safeParse({});

		const validation = await body(errorResponse(parsed.error!));
		const duplicate = await body(errorResponse(new DuplicateAuditError()));
		const rateLimited = errorResponse(new RateLimitError(30));

		expect(validation.error).toBe("validation_error");
		expect(duplicate.error).toBe("duplicate_submission");
		expect(rateLimited.status).toBe(429);
		expect(rateLimited.headers.get("Retry-After")).toBe("30");
	});

	it("maps provider failures to stable safe error contracts", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});

		const unconfigured = errorResponse(
			new ProviderRequestError("not_operational", "An OpenAI model is required.", false),
		);
		const authentication = errorResponse(
			new ProviderRequestError("authentication", "OpenAI rejected the supplied credentials.", false),
		);
		const invalid = errorResponse(new ProviderRequestError("data_validation", "OpenAI returned unusable text.", false));

		expect(unconfigured.status).toBe(503);
		expect((await body(unconfigured)).error).toBe("not_operational");
		expect(authentication.status).toBe(502);
		expect((await body(authentication)).error).toBe("authentication");
		expect(invalid.status).toBe(502);
		expect((await body(invalid)).error).toBe("data_validation");
	});

	it("redacts connection strings and configured secrets from development logs", async () => {
		const secretUrl = "postgresql://audit:secret-value@db.internal:5432/audit";
		vi.stubEnv("AUDIT_DATABASE_URL", secretUrl);
		vi.stubEnv("AUDIT_ACCESS_TOKEN_PEPPER", "secret-value");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const error = Object.assign(new Error(`connect failed: ${secretUrl} token=secret-value`), {
			code: "ECONNREFUSED",
		});

		errorResponse(error);
		const logged = log.mock.calls.map((call) => call.join(" ")).join("\n");

		expect(logged).toContain("code=database_error");
		expect(logged).not.toContain("secret-value");
		expect(logged).not.toContain(secretUrl);
	});

	it("redacts Product A service tokens and audit email keys from logs", async () => {
		vi.stubEnv("AUDIT_PRODUCT_A_SERVICE_TOKEN", "product-a-secret");
		vi.stubEnv("EXTERNAL_AUDIT_SERVICE_TOKENS", "external-secret");
		vi.stubEnv("AUDIT_EMAIL_API_KEY", "email-secret");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const error = new Error(
			"Product A rejected product-a-secret, external-secret, and email-secret in the Authorization header",
		);

		errorResponse(error, { operation: "delegated_execution" });
		const logged = log.mock.calls.map((call) => call.join(" ")).join("\n");

		expect(logged).not.toContain("product-a-secret");
		expect(logged).not.toContain("external-secret");
		expect(logged).not.toContain("email-secret");
		expect(logged).toContain("[redacted]");
	});
});
