import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };

const tslibEsm = fileURLToPath(import.meta.resolve("tslib/tslib.es6.mjs"));

export default defineConfig({
	server: {
		port: 3002,
	},
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
	},
	resolve: {
		tsconfigPaths: true,
		alias: {
			"@/": new URL("./src/", import.meta.url).pathname,
			tslib: tslibEsm,
		},
	},
	plugins: [
		tailwindcss(),
		tanstackStart({
			router: {
				codeSplittingOptions: {
					defaultBehavior: [["loader", "component"], ["errorComponent"], ["notFoundComponent"]],
				},
			},
		}),
		nitro({
			traceDeps: ["pg", "unicode-properties*"],
			exportConditions: ["import"],
			alias: {
				tslib: tslibEsm,
			},
		}),
		viteReact(),
	],
});
