import { createBrightDataAdapter } from "./bright-data-adapter";

export const CHATGPT_EXECUTION_SOURCE = "brightdata:gd_m7aof0k82r803d5bjm";
export const CHATGPT_DATASET_ID = "gd_m7aof0k82r803d5bjm";

const PAGE_URL = "https://chatgpt.com/";

export const chatGptAdapter = createBrightDataAdapter({
	platformId: "chatgpt",
	label: "ChatGPT",
	datasetId: CHATGPT_DATASET_ID,
	pageUrl: PAGE_URL,
	executionSource: CHATGPT_EXECUTION_SOURCE,
	buildInput(input) {
		return {
			url: PAGE_URL,
			prompt: input.prompt,
			...(typeof input.triggerIndex === "number" ? { index: input.triggerIndex } : {}),
			...(input.countryCode?.trim() ? { country: input.countryCode.trim().toUpperCase() } : {}),
			web_search: true,
		};
	},
});

export const chatgptAdapter = chatGptAdapter;
export default chatGptAdapter;
