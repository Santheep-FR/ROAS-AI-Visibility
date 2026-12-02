import { afterEach, describe, expect, it, vi } from "vitest";
import { BrightDataDisabledError } from "../services/errors";
import { assertBrightDataExecutionAllowed, assertBrightDataPreflight, getCredentialPreflightStatus } from "./preflight";

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("Bright Data operator kill switch", () => {
	it("defaults to disabled when the switch is missing", () => {
		vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "");

		expect(() => assertBrightDataExecutionAllowed()).toThrow(BrightDataDisabledError);
		expect(getCredentialPreflightStatus("worker").brightDataExecution).toBe("disabled");
	});

	it("enables execution only for an explicit value of 1", () => {
		vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "1");
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "test-token");

		expect(() => assertBrightDataExecutionAllowed()).not.toThrow();
		expect(() => assertBrightDataPreflight("worker")).not.toThrow();
		expect(getCredentialPreflightStatus("worker").brightDataExecution).toBe("enabled");
	});

	it("uses a safe error code when execution is disabled", () => {
		vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "");

		try {
			assertBrightDataExecutionAllowed();
			throw new Error("expected BrightDataDisabledError");
		} catch (error) {
			expect(error).toBeInstanceOf(BrightDataDisabledError);
			expect((error as { code?: string }).code).toBe("bright_data_disabled");
		}
	});

	it("checks the switch before provider credentials", () => {
		vi.stubEnv("AUDIT_BRIGHTDATA_ENABLED", "");
		vi.stubEnv("BRIGHTDATA_API_TOKEN", "");

		expect(() => assertBrightDataPreflight("web")).toThrow(BrightDataDisabledError);
	});
});
