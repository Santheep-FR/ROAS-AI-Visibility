import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import "../config/env-file";
import { requireAuditDatabaseUrl } from "../config/env";
import { createAuditDb } from "./client";

async function main() {
	const url = requireAuditDatabaseUrl();

	if (process.env.DATABASE_URL && url === process.env.DATABASE_URL.trim()) {
		throw new Error("Refusing to migrate: AUDIT_DATABASE_URL must differ from DATABASE_URL.");
	}

	const db = createAuditDb(url);
	const migrationsFolder = fileURLToPath(new URL("./migrations", import.meta.url));
	await migrate(db, { migrationsFolder });
	console.log("Audit migrations applied to the dedicated audit database.");
	process.exit(0);
}

main().catch((error: unknown) => {
	console.error("Audit migration failed:", error instanceof Error ? error.message : "unknown error");
	process.exit(1);
});
