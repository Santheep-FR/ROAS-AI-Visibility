import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { requireAuditDatabaseUrl } from "../config/env";
import * as schema from "./schema";

export type AuditDb = ReturnType<typeof createAuditDb>;

export function createAuditDb(url: string) {
	const pool = new Pool({
		connectionString: url,
		connectionTimeoutMillis: 15_000,
		idleTimeoutMillis: 5_000,
		max: 10,
		allowExitOnIdle: true,
	});

	return drizzle({ client: pool, schema });
}

let cached: AuditDb | undefined;

export function getAuditDb(): AuditDb {
	if (!cached) cached = createAuditDb(requireAuditDatabaseUrl());
	return cached;
}
