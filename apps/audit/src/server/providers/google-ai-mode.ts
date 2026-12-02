import { brightDataCountryAndLanguage, createBrightDataAdapter } from "./bright-data-adapter";

export const GOOGLE_AI_MODE_EXECUTION_SOURCE = "brightdata:gd_mcswdt6z2elth3zqr2";
export const GOOGLE_AI_MODE_DATASET_ID = "gd_mcswdt6z2elth3zqr2";

const PAGE_URL = "https://www.google.com/";

export const googleAiModeAdapter = createBrightDataAdapter({
	platformId: "google-ai-mode",
	label: "Google AI Mode",
	datasetId: GOOGLE_AI_MODE_DATASET_ID,
	pageUrl: PAGE_URL,
	executionSource: GOOGLE_AI_MODE_EXECUTION_SOURCE,
	buildInput(input) {
		return {
			url: PAGE_URL,
			prompt: input.prompt,
			...(typeof input.triggerIndex === "number" ? { index: input.triggerIndex } : {}),
			...brightDataCountryAndLanguage(input),
		};
	},
});

export default googleAiModeAdapter;
