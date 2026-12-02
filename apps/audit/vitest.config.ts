import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	resolve: {
		alias: {
			"@/": `${path.resolve(dirname, "./src")}/`,
		},
	},
	test: {
		projects: [
			{
				extends: true,
				test: {
					name: "unit",
					include: ["src/**/*.test.ts"],
					exclude: ["src/**/*.integration.test.ts"],
					env: { AUDIT_DATABASE_URL: "postgres://placeholder/placeholder" },
				},
			},
			{
				extends: true,
				test: {
					name: "integration",
					include: ["src/**/*.integration.test.ts"],
					fileParallelism: false,
					env: { AUDIT_DATABASE_URL: process.env.AUDIT_TEST_DATABASE_URL ?? "" },
				},
			},
		],
	},
});
