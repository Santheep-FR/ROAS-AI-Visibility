import { defineConfig } from "drizzle-kit";

export default defineConfig({
	schema: "./src/server/db/schema.ts",
	out: "./src/server/db/migrations",
	dialect: "postgresql",
	dbCredentials: {
		url: process.env.AUDIT_DATABASE_URL ?? "",
	},
	strict: true,
	verbose: true,
});
