import { FREE_AUDIT_PLATFORM_IDS } from "../../lib/free-audit";
import { AuditConfigError } from "./env";

export type AuditPlatform = {
	id: string;
	label: string;
	model: string;
	enabled: boolean;
};

export const AUDIT_PLATFORMS: readonly AuditPlatform[] = Object.freeze([
	Object.freeze({ id: "chatgpt", label: "ChatGPT", model: "default", enabled: true }),
	Object.freeze({ id: "google-ai-mode", label: "Google AI Mode", model: "default", enabled: true }),
	Object.freeze({ id: "gemini", label: "Gemini", model: "default", enabled: true }),
	Object.freeze({ id: "perplexity", label: "Perplexity", model: "default", enabled: false }),
]);

export const ENABLED_PLATFORM_IDS: readonly string[] = Object.freeze(
	AUDIT_PLATFORMS.filter((platform) => platform.enabled).map((platform) => platform.id),
);

export const FREE_AUDIT_PLATFORMS: readonly AuditPlatform[] = Object.freeze(
	FREE_AUDIT_PLATFORM_IDS.map((id) => {
		const platform = AUDIT_PLATFORMS.find((candidate) => candidate.id === id && candidate.enabled);
		if (!platform) throw new AuditConfigError(`The free audit platform is unavailable: ${id}.`, "AUDIT_PLATFORMS");
		return Object.freeze({ ...platform });
	}),
);

export function getFreeAuditPlatforms(): AuditPlatform[] {
	return FREE_AUDIT_PLATFORMS.map((platform) => ({ ...platform }));
}

export function isEnabledPlatform(id: string): boolean {
	return ENABLED_PLATFORM_IDS.includes(id);
}

export function getEnabledPlatforms(): AuditPlatform[] {
	return AUDIT_PLATFORMS.filter((platform) => platform.enabled).map((platform) => ({ ...platform }));
}
