import { BrightDataDisabledError } from "../services/errors";
import { AuditConfigError } from "./env";
import { hasBrightDataToken, isBrightDataEnabled } from "./providers";

export type ProductBProcess = "web" | "worker";

export type CredentialPreflightStatus = {
	process: ProductBProcess;
	brightDataToken: "available" | "missing";
	brightDataExecution: "enabled" | "disabled";
};

export function getCredentialPreflightStatus(process: ProductBProcess): CredentialPreflightStatus {
	return {
		process,
		brightDataToken: hasBrightDataToken() ? "available" : "missing",
		brightDataExecution: isBrightDataEnabled() ? "enabled" : "disabled",
	};
}

export function assertBrightDataExecutionAllowed(): void {
	if (!isBrightDataEnabled()) throw new BrightDataDisabledError();
}

export function assertBrightDataPreflight(process: ProductBProcess): void {
	assertBrightDataExecutionAllowed();
	if (!hasBrightDataToken()) {
		throw new AuditConfigError(
			`BRIGHTDATA_API_TOKEN is not available to the Product B ${process} process.`,
			"BRIGHTDATA_API_TOKEN",
		);
	}
}
