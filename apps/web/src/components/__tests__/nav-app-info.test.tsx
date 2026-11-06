import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ current: "local" as string | undefined }));

vi.mock("@tanstack/react-router", () => ({
	useRouteContext: () => ({ clientConfig: { mode: mode.current } }),
}));

import { NavAppInfo } from "@/components/nav-app-info";

const UPSTREAM = [
	"github.com/elmohq/elmo/releases/",
	'href="https://github.com/elmohq/elmo"',
	'href="https://www.elmohq.com/"',
];

describe("sidebar project links", () => {
	it("keeps the legal menu and drops the upstream project links", () => {
		mode.current = "local";
		const html = renderToStaticMarkup(<NavAppInfo />);

		expect(html).toContain('aria-label="Legal"');
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).toContain('href="https://roas.in/"');
		expect(html).toContain('aria-label="ROAS Digital website"');
		expect(html).toContain('target="_blank"');
		for (const link of UPSTREAM) expect(html).not.toContain(link);
		expect(html).not.toContain("v0.");
	});

	it("renders nothing for a whitelabel deployment", () => {
		mode.current = "whitelabel";
		expect(renderToStaticMarkup(<NavAppInfo />)).toBe("");
	});
});
