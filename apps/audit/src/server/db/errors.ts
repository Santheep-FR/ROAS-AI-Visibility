export function hasPostgresErrorCode(error: unknown, code: string): boolean {
	let current: unknown = error;
	const seen = new Set<unknown>();

	while (typeof current === "object" && current !== null && !seen.has(current)) {
		seen.add(current);
		if ("code" in current && current.code === code) return true;
		current = (current as { cause?: unknown }).cause;
	}

	return false;
}
