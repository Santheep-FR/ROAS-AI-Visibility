import { createBrightDataAdapter } from "./bright-data-adapter";

export const GEMINI_EXECUTION_SOURCE = "brightdata:gd_mbz66arm2mf9cu856y";
export const GEMINI_DATASET_ID = "gd_mbz66arm2mf9cu856y";

const PAGE_URL = "https://gemini.google.com/";

export const geminiAdapter = createBrightDataAdapter({
	platformId: "gemini",
	label: "Gemini",
	datasetId: GEMINI_DATASET_ID,
	pageUrl: PAGE_URL,
	executionSource: GEMINI_EXECUTION_SOURCE,
	buildInput(input) {
		return {
			url: PAGE_URL,
			prompt: input.prompt,
			...(typeof input.triggerIndex === "number" ? { index: input.triggerIndex } : {}),
			...(input.countryCode?.trim() ? { country: input.countryCode.trim().toUpperCase() } : {}),
		};
	},
});

export default geminiAdapter;
