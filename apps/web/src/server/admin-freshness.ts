import { getModelMeta } from "@workspace/config/models";
import {
	type LastRunRow,
	lastRunsByTargetKey,
	type PromptRunPlan,
	type TargetPlan,
	targetKey,
	targetOverdueStatus,
} from "@workspace/lib/run-policy";

export interface TargetRunStatus {
	lastRunAt: Date | null;
	isOverdue: boolean;
	overdueByMs: number | null;
}

export interface PromptLastRunRow extends LastRunRow {
	promptId: string;
}

/**
 * Latest run per scheduler target key. Country is part of that key, and a null
 * country stays on the unsuffixed key, matching `lastRunsByTargetKey`.
 */
export function lastRunsByPromptId(rows: readonly PromptLastRunRow[]): Map<string, Map<string, Date>> {
	const byPrompt = new Map<string, PromptLastRunRow[]>();
	for (const row of rows) {
		const list = byPrompt.get(row.promptId);
		if (list) list.push(row);
		else byPrompt.set(row.promptId, [row]);
	}
	return new Map([...byPrompt].map(([promptId, promptRows]) => [promptId, lastRunsByTargetKey(promptRows)]));
}

export function targetFreshness(
	prompt: { enabled: boolean; createdAt: Date },
	targets: TargetPlan[],
	lastRuns: Map<string, Date>,
	now: number,
): Record<string, TargetRunStatus> {
	const byTarget: Record<string, TargetRunStatus> = {};
	for (const target of targets) {
		const key = targetKey(target.config, target.country);
		const lastRunAt = lastRuns.get(key) ?? null;
		// A disabled prompt is parked on purpose, so it is never overdue.
		const { isOverdue, overdueByMs } = prompt.enabled
			? targetOverdueStatus({ intervalHours: target.intervalHours, lastRunAt, promptCreatedAt: prompt.createdAt, now })
			: { isOverdue: false, overdueByMs: null };
		byTarget[key] = { lastRunAt, isOverdue, overdueByMs };
	}
	return byTarget;
}

/** The union of every target the brand's prompts run, in first-seen order. */
export function targetColumnsFor(plans: (PromptRunPlan | undefined)[]): { key: string; label: string }[] {
	const columns = new Map<string, { key: string; label: string }>();
	for (const plan of plans) {
		for (const target of plan?.targets ?? []) {
			const key = targetKey(target.config, target.country);
			if (columns.has(key)) continue;
			const name = getModelMeta(target.config.model).label;
			const base = target.config.webSearch ? `${name} (web)` : name;
			const code = target.country?.trim().toUpperCase();
			columns.set(key, { key, label: code ? `${base} · ${code}` : base });
		}
	}
	return [...columns.values()];
}
