export const FREE_AUDIT_PROMPT_COUNT = 5;
export const FREE_AUDIT_PLATFORM_IDS = Object.freeze(["chatgpt", "google-ai-mode", "gemini"] as const);
export const FREE_AUDIT_RUNS_PER_PROMPT = 1;
export const FREE_AUDIT_EXPECTED_ANSWERS = 15;

export function expectedFreeAuditAnswers(
	promptCount: number = FREE_AUDIT_PROMPT_COUNT,
	platformCount: number = FREE_AUDIT_PLATFORM_IDS.length,
	runsPerPrompt: number = FREE_AUDIT_RUNS_PER_PROMPT,
): number {
	return promptCount * platformCount * runsPerPrompt;
}
