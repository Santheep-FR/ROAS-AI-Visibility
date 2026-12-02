import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function parseDotEnv(contents: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const rawLine of contents.split(/\r?\n/u)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line);
		if (!match?.[1]) continue;
		let value = match[2]?.trim() ?? "";
		if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
		else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
		values[match[1]] = value;
	}
	return values;
}

const AUDIT_ENV_FILE_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));

export function loadAuditEnvFile(target: NodeJS.ProcessEnv = process.env, envPath: string = AUDIT_ENV_FILE_PATH): void {
	let contents: string;
	try {
		contents = readFileSync(envPath, "utf8");
	} catch {
		return;
	}

	for (const [key, value] of Object.entries(parseDotEnv(contents))) {
		if (target[key] === undefined) target[key] = value;
	}
}

loadAuditEnvFile();
