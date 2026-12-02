import { AuditConfigError } from "./env";

export const BRIGHTDATA_BASE_URL = "https://api.brightdata.com";
export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export function getBrightDataToken(): string {
	const token = process.env.BRIGHTDATA_API_TOKEN?.trim() ?? "";
	if (!token) {
		throw new AuditConfigError("BRIGHTDATA_API_TOKEN is required for this provider.", "BRIGHTDATA_API_TOKEN");
	}
	return token;
}

export function hasBrightDataToken(): boolean {
	return Boolean(process.env.BRIGHTDATA_API_TOKEN?.trim());
}

export function isBrightDataEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.AUDIT_BRIGHTDATA_ENABLED?.trim() === "1";
}

export function getBrightDataLanguageCode(): string {
	return process.env.AUDIT_BRIGHTDATA_LANGUAGE_CODE?.trim() || "en";
}

export type BrightDataSpendPolicy = {
	costMicrocentsPerRecord: number;
	maxRecordsPerOperation: number;
};

export function getBrightDataSpendPolicy(): BrightDataSpendPolicy | null {
	const costRaw = process.env.AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD?.trim() ?? "";
	const maxRaw = process.env.AUDIT_BRIGHTDATA_MAX_RECORDS_PER_OPERATION?.trim() ?? "";
	if (!costRaw || !maxRaw) return null;

	const costMicrocentsPerRecord = Number(costRaw);
	const maxRecordsPerOperation = Number(maxRaw);
	if (
		!Number.isInteger(costMicrocentsPerRecord) ||
		costMicrocentsPerRecord <= 0 ||
		!Number.isInteger(maxRecordsPerOperation) ||
		maxRecordsPerOperation <= 0
	) {
		return null;
	}

	return { costMicrocentsPerRecord, maxRecordsPerOperation };
}

export function requireBrightDataSpendPolicy(): BrightDataSpendPolicy {
	const policy = getBrightDataSpendPolicy();
	if (!policy) {
		throw new AuditConfigError(
			"AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD and AUDIT_BRIGHTDATA_MAX_RECORDS_PER_OPERATION must be positive integers before paid Bright Data execution.",
			"AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD",
		);
	}
	return policy;
}

export function centsForBrightDataRecords(records: number, costMicrocentsPerRecord: number): number {
	return Math.ceil((records * costMicrocentsPerRecord) / 10_000);
}

export function getOpenAiCredentials(): string {
	const key = process.env.AUDIT_OPENAI_API_KEY?.trim() ?? "";
	if (!key) throw new AuditConfigError("AUDIT_OPENAI_API_KEY is required for this provider.", "AUDIT_OPENAI_API_KEY");
	return key;
}

export function hasOpenAiCredentials(): boolean {
	return Boolean(process.env.AUDIT_OPENAI_API_KEY?.trim());
}

export function getOpenAiModel(): string {
	return process.env.AUDIT_OPENAI_MODEL?.trim() || "";
}
