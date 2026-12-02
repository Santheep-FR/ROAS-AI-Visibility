import { AUDIT_PLATFORMS } from "../config/platforms";
import { hasBrightDataToken } from "../config/providers";
import { CHATGPT_EXECUTION_SOURCE, chatGptAdapter } from "./chatgpt";
import { GEMINI_EXECUTION_SOURCE, geminiAdapter } from "./gemini";
import { GOOGLE_AI_MODE_EXECUTION_SOURCE, googleAiModeAdapter } from "./google-ai-mode";
import type { ProviderAdapter } from "./types";

export type ProviderStatus = {
	label: string;
	operational: boolean;
	executionSource: string;
	missingCredentials: string[];
};

const ADAPTERS: Readonly<Record<string, ProviderAdapter>> = Object.freeze({
	chatgpt: chatGptAdapter,
	"google-ai-mode": googleAiModeAdapter,
	gemini: geminiAdapter,
});

function labelFor(id: string): string {
	return AUDIT_PLATFORMS.find((platform) => platform.id === id)?.label ?? id;
}

function missingBrightDataCredentials(): string[] {
	return hasBrightDataToken() ? [] : ["BRIGHTDATA_API_TOKEN"];
}

function status(id: string, adapter: ProviderAdapter, executionSource: string): ProviderStatus {
	return {
		label: labelFor(id),
		operational: adapter.isOperational(),
		executionSource,
		missingCredentials: missingBrightDataCredentials(),
	};
}

export function getProviderAdapter(platformId: string): ProviderAdapter | null {
	return ADAPTERS[platformId] ?? null;
}

export function getProviderStatus(): Record<string, ProviderStatus> {
	return {
		chatgpt: status("chatgpt", chatGptAdapter, CHATGPT_EXECUTION_SOURCE),
		"google-ai-mode": status("google-ai-mode", googleAiModeAdapter, GOOGLE_AI_MODE_EXECUTION_SOURCE),
		gemini: status("gemini", geminiAdapter, GEMINI_EXECUTION_SOURCE),
		perplexity: {
			label: labelFor("perplexity"),
			operational: false,
			executionSource: "disabled",
			missingCredentials: [],
		},
	};
}
