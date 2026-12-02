import { afterEach, describe, expect, it, vi } from "vitest";
import { startWorker } from "./worker";

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("startWorker", () => {
	it("fails fast when Product A delegation is not configured", async () => {
		vi.stubEnv("AUDIT_PRODUCT_A_API_URL", "");
		vi.stubEnv("AUDIT_PRODUCT_A_SERVICE_TOKEN", "");

		await expect(startWorker({ db: {} as never })).rejects.toThrow(/AUDIT_PRODUCT_A_API_URL/);
	});
});
