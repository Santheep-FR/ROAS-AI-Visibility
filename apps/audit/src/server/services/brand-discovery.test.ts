import { describe, expect, it } from "vitest";
import type { FetchResult } from "../security/ssrf";
import { BrandDiscoveryError, discoverBrandFromHtml, discoverBrandFromWebsite } from "./brand-discovery";

describe("discoverBrandFromHtml", () => {
	it("derives brand, category, products and services from reliable page signals", () => {
		const html = `<!doctype html>
<html>
<head>
  <title>Products | Northstar Labs</title>
  <meta name="description" content="Northstar Labs builds analytics software for operations teams." />
  <meta property="og:site_name" content="Northstar Labs" />
  <script type="application/ld+json">{
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "name": "Northstar Labs", "category": "Analytics software", "description": "Analytics software for operations teams." },
      { "@type": "Product", "name": "Signal Board" },
      { "@type": "Service", "name": "Implementation support" }
    ]
  }</script>
</head>
<body><h1>Analytics for growing teams</h1></body>
</html>`;

		const result = discoverBrandFromHtml({ html, host: "northstarlabs.example" });

		expect(result.profile.name).toBe("Northstar Labs");
		expect(result.profile.category).toBe("Analytics software");
		expect(result.profile.description).toBe("Northstar Labs builds analytics software for operations teams.");
		expect(result.profile.products).toContain("Signal Board");
		expect(result.profile.services).toContain("Implementation support");
		expect(result.missingFields).toEqual([]);
	});

	it("uses the page title but does not identify a brand from the domain alone", () => {
		const html = `<html><head><title>Performance Marketing Agency for Growth | Bright Path</title></head><body><p>We are a performance marketing agency.</p></body></html>`;

		const result = discoverBrandFromHtml({ html, host: "unknown-domain.example" });

		expect(result.profile.name).toBe("Bright Path");
		expect(result.profile.category).toBe("Performance Marketing Agency");

		const withoutBrandSignal = discoverBrandFromHtml({
			html: "<html><head><title>Home</title></head><body><p>Welcome.</p></body></html>",
			host: "mystery.example",
		});
		expect(withoutBrandSignal.profile.name).toBe("");
		expect(withoutBrandSignal.missingFields).toContain("name");
	});

	it("does not treat BreadcrumbList structured data as a business category", () => {
		const html = `<html>
<head>
  <title>Home</title>
  <meta name="description" content="Welcome to Northstar Labs." />
  <script type="application/ld+json">{
    "@type": "BreadcrumbList",
    "itemListElement": [{ "@type": "ListItem", "position": 1, "name": "Home" }]
  }</script>
</head>
<body><p>Welcome.</p></body>
</html>`;

		const result = discoverBrandFromHtml({ html, host: "northstarlabs.example" });

		expect(result.profile.category).toBe("");
		expect(result.missingFields).toContain("category");
	});

	it("does not treat WebPage structured data as a business category and falls back to visible text", () => {
		const html = `<html>
<head>
  <title>Home | Bright Path</title>
  <script type="application/ld+json">{ "@type": "WebPage", "name": "Home", "category": "Navigation" }</script>
</head>
<body><p>We are a boutique design studio.</p></body>
</html>`;

		const result = discoverBrandFromHtml({
			html,
			host: "brightpath.example",
			visibleText: "We are a boutique design studio.",
		});

		expect(result.profile.category).toBe("boutique design studio");
	});

	it("uses explicit Organization structured data for the business category", () => {
		const html = `<html>
<head>
  <title>Home</title>
  <script type="application/ld+json">{ "@type": "Organization", "name": "Northstar Labs", "category": "Analytics software" }</script>
</head>
<body></body>
</html>`;

		const result = discoverBrandFromHtml({ html, host: "northstarlabs.example" });

		expect(result.profile.category).toBe("Analytics software");
	});

	it("uses explicit LocalBusiness structured data for the business category", () => {
		const html = `<html>
<head>
  <title>Home</title>
  <script type="application/ld+json">{ "@type": "LocalBusiness", "name": "Bright Path Dental", "category": "Dental clinic", "industry": "Healthcare" }</script>
</head>
<body></body>
</html>`;

		const result = discoverBrandFromHtml({ html, host: "brightpathdental.example" });

		expect(result.profile.category).toBe("Dental clinic");
	});

	it("does not guess a category when the page has no reliable category signal", () => {
		const result = discoverBrandFromHtml({
			html: "<html><head><title>Welcome</title><meta name='description' content='Welcome to our site.'></head><body><p>Welcome to our site.</p></body></html>",
			host: "mystery.example",
		});

		expect(result.profile.category).toBe("");
		expect(result.missingFields).toContain("category");
	});

	it("prefers Organization category data in mixed structured data", () => {
		const html = `<html>
<head>
  <title>Home</title>
  <script type="application/ld+json">{
    "@graph": [
      { "@type": "BreadcrumbList", "name": "Home" },
      { "@type": "WebPage", "category": "Navigation" },
      { "@type": "Organization", "name": "Northstar Labs", "category": "Analytics software" }
    ]
  }</script>
</head>
<body></body>
</html>`;

		const result = discoverBrandFromHtml({ html, host: "northstarlabs.example" });

		expect(result.profile.category).toBe("Analytics software");
	});
});

describe("discoverBrandFromWebsite", () => {
	it("reads one homepage response and exposes reusable page content", async () => {
		const fetchPage = async (): Promise<FetchResult> => ({
			ok: true,
			url: "https://brightpath.example/",
			finalUrl: "https://brightpath.example/",
			status: 200,
			contentType: "text/html",
			body: "<html><head><title>Bright Path</title><meta name='description' content='Growth consulting for teams.'></head><body>Growth consulting for teams.</body></html>",
			redirects: 0,
		});

		const result = await discoverBrandFromWebsite("https://brightpath.example/", {
			fetchPage,
			now: () => new Date("2026-11-25T10:00:00.000Z"),
		});

		expect(result.profile.name).toBe("Bright Path");
		expect(result.profile.category).toBe("Growth consulting");
		expect(result.page?.text).toContain("Growth consulting for teams.");
		expect(result.page?.fetchedAt).toBe("2026-11-25T10:00:00.000Z");
	});

	it("rejects a redirect to a different site", async () => {
		const fetchPage = async (): Promise<FetchResult> => ({
			ok: true,
			url: "https://brightpath.example/",
			finalUrl: "https://elsewhere.example/",
			status: 200,
			contentType: "text/html",
			body: "<html></html>",
			redirects: 1,
		});

		await expect(discoverBrandFromWebsite("https://brightpath.example/", { fetchPage })).rejects.toBeInstanceOf(
			BrandDiscoveryError,
		);
	});
});
