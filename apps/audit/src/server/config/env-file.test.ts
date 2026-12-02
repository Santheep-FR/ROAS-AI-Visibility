import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadAuditEnvFile } from "./env-file";

let tempDirectory: string | null = null;

afterEach(() => {
	if (tempDirectory) rmSync(tempDirectory, { force: true, recursive: true });
	tempDirectory = null;
});

describe("loadAuditEnvFile", () => {
	it("fills missing values while preserving injected process values", () => {
		tempDirectory = mkdtempSync(join(tmpdir(), "audit-env-"));
		const envPath = join(tempDirectory, ".env");
		writeFileSync(envPath, "AUDIT_ENV_TEST_FROM_FILE=file-value\nAUDIT_ENV_TEST_INJECTED=file-value\n");
		const target: NodeJS.ProcessEnv = { AUDIT_ENV_TEST_INJECTED: "process-value" };

		loadAuditEnvFile(target, envPath);

		expect(target.AUDIT_ENV_TEST_FROM_FILE).toBe("file-value");
		expect(target.AUDIT_ENV_TEST_INJECTED).toBe("process-value");
	});

	it("leaves the target unchanged when the env file is absent", () => {
		tempDirectory = mkdtempSync(join(tmpdir(), "audit-env-"));
		const target: NodeJS.ProcessEnv = { AUDIT_ENV_TEST_EXISTING: "existing-value" };

		loadAuditEnvFile(target, join(tempDirectory, "missing.env"));

		expect(target.AUDIT_ENV_TEST_EXISTING).toBe("existing-value");
	});
});
