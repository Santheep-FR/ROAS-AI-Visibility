import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (config: unknown) => config,
	Link: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
	useNavigate: () => () => {},
	useRouteContext: () => ({
		clientConfig: {
			branding: { name: "ROAS AI Visibility", icon: "/icons/roas-icon.png" },
		},
	}),
}));

import { SalesFooterLinks, SalesPanel } from "@/components/auth/sales-panel";
import { EmailPasswordLogin } from "@/routes/auth/login";

const PROMO = [
	"github.com/elmohq/elmo",
	"elmohq.com/docs",
	"elmohq.com/pricing",
	"Please star us on GitHub",
	"Try Elmo Cloud",
	"Don't want to self-host?",
	"Speakeasy",
	"Rated 4.7 out of 5 on G2",
	"Self-host your AEO.",
];

describe("sign-in page", () => {
	it("shows the ROAS sign-in copy and keeps the sign-in controls", () => {
		const html = renderToStaticMarkup(<EmailPasswordLogin />);

		expect(html).toContain("Sign in to ROAS AI Visibility");
		expect(html).toContain("Access your tracked prompts, competitor comparisons and citation sources.");
		expect(html).toContain("Understand how AI discovers, compares and recommends your brand.");
		expect(html).toContain(
			"See where your brand appears in sampled AI answers, which competitors appear alongside it and which sources those answers cite.",
		);
		expect(html).toContain("Track visibility across your monitored AI platforms.");
		expect(html).toContain("Compare your brand with tracked competitors.");
		expect(html).toContain("Review the answers and sources behind the results.");

		expect(html).toContain('id="email"');
		expect(html).toContain('type="email"');
		expect(html).toContain('id="password"');
		expect(html).toContain('type="password"');
		expect(html).toContain("Sign in");
		expect(html).toContain("<form");

		for (const promo of PROMO) {
			expect(html).not.toContain(promo);
		}
	});

	it("leaves the shared sales panel and footer for the other auth pages", () => {
		const panel = renderToStaticMarkup(<SalesPanel variant="self-hosted" source="self-hosted-signin" />);
		const footer = renderToStaticMarkup(<SalesFooterLinks source="self-hosted-signin" />);

		expect(panel).toContain("Please star us on GitHub");
		expect(panel).toContain("Try Elmo Cloud");
		expect(panel).toContain("Speakeasy");
		expect(footer).toContain("elmohq.com/docs");
		expect(footer).toContain("elmohq.com/pricing");
		expect(footer).toContain("github.com/elmohq/elmo");
		expect(footer).toContain("Rated 4.7 out of 5 on G2");
	});
});
