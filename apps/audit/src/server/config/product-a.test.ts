import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditConfigError } from "./env";
import { assertProductAExecutionConfigured, getProductAApiConfig } from "./product-a";

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("Product A configuration", () => {
	it("requires an internal URL and a dedicated service token", () => {
		expect(() => getProductAApiConfig({})).toThrowError(AuditConfigError);

		vi.stubEnv("AUDIT_PRODUCT_A_API_URL", "http://product-a:3000/");
		expect(() => getProductAApiConfig()).toThrowError(/SERVICE_TOKEN/);
	});

	it("normalizes the base URL and applies polling defaults", () => {
		const config = getProductAApiConfig({
			AUDIT_PRODUCT_A_API_URL: "http://product-a:3000///",
			AUDIT_PRODUCT_A_SERVICE_TOKEN: " dedicated-token ",
		});

		expect(config).toEqual({
			baseUrl: "http://product-a:3000",
			serviceToken: "dedicated-token",
			requestTimeoutMs: 20_000,
			pollIntervalMs: 5_000,
			pollTimeoutMs: 2_700_000,
		});
	});

	it("rejects URLs with credentials or unsupported protocols", () => {
		const serviceToken = "dedicated-token";
		expect(() =>
			getProductAApiConfig({
				AUDIT_PRODUCT_A_API_URL: "https://user:password@product-a.example.com",
				AUDIT_PRODUCT_A_SERVICE_TOKEN: serviceToken,
			}),
		).toThrowError(/credentials/);
		expect(() =>
			getProductAApiConfig({
				AUDIT_PRODUCT_A_API_URL: "ftp://product-a.example.com",
				AUDIT_PRODUCT_A_SERVICE_TOKEN: serviceToken,
			}),
		).toThrowError(/http or https/);
	});

	it("exposes a preflight that accepts a complete configuration", () => {
		expect(() =>
			assertProductAExecutionConfigured({
				AUDIT_PRODUCT_A_API_URL: "http://product-a:3000",
				AUDIT_PRODUCT_A_SERVICE_TOKEN: "dedicated-token",
			}),
		).not.toThrow();
	});
});
