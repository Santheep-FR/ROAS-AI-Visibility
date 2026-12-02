import type { BrandProfile, DiscoveredPage } from "../../lib/audit-types";
import { AUDIT_LIMITS } from "../config/limits";
import {
	DEFAULT_ALLOWED_CONTENT_TYPES,
	DEFAULT_MAX_REDIRECTS,
	DEFAULT_TIMEOUT_MS,
	type FetchResult,
	safeFetch,
} from "../security/ssrf";
import { normalizeAuditUrl, type UrlValidationResult } from "../validation/url";
import type { FetchPage } from "./crawler";
import { ValidationFailedError } from "./errors";

export type DiscoveryMissingField = "name" | "category" | "description";

export type BrandDiscoveryResult = {
	profile: BrandProfile;
	page: DiscoveredPage | null;
	missingFields: DiscoveryMissingField[];
	warnings: string[];
};

export type BrandDiscoveryDependencies = {
	fetchPage?: FetchPage;
	now?: () => Date;
};

export class BrandDiscoveryError extends Error {
	constructor(message = "The website could not be read.") {
		super(message);
		this.name = "BrandDiscoveryError";
	}
}

const HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
	amp: "&",
	apos: "'",
	quot: '"',
	lt: "<",
	gt: ">",
	nbsp: " ",
	ndash: "-",
	mdash: "-",
	hellip: "...",
	rsquo: "'",
	lsquo: "'",
	rdquo: '"',
	ldquo: '"',
});

const GENERIC_NAME_PARTS = new Set([
	"home",
	"homepage",
	"home page",
	"welcome",
	"official site",
	"official website",
	"about us",
	"contact us",
	"our services",
	"services",
	"products",
	"solutions",
]);

const GENERIC_ORGANIZATION_TYPES = new Set([
	"organization",
	"corporation",
	"company",
	"legalentity",
	"localbusiness",
	"store",
	"website",
	"webpage",
	"webapplication",
	"thing",
	"creativework",
	"itemlist",
]);

const BUSINESS_SCHEMA_TYPES = new Set([
	"organization",
	"corporation",
	"company",
	"localbusiness",
	"store",
	"automotivebusiness",
	"childcarebusiness",
	"drycleaningorlaundry",
	"employmentagency",
	"entertainmentbusiness",
	"financialservice",
	"foodestablishment",
	"healthandbeautybusiness",
	"homeandconstructionbusiness",
	"legalbusiness",
	"locksmith",
	"medicalbusiness",
	"professionalservice",
	"realestateagentbusiness",
	"restaurant",
	"travelagency",
	"veterinarybusiness",
]);

const CATEGORY_PATTERNS = [
	/\b(?:we are|is|are)\s+(?:a|an|the)\s+([^.,;!?]{3,90})/iu,
	/\b(?:specialis(?:e|es|ed)|focus(?:es)?)\s+in\s+([^.,;!?]{3,90})/iu,
	/^\s*([^.,;!?]{3,60}?)\s+for\s+/iu,
] as const;

function decodeEntities(value: string): string {
	return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
		if (code.startsWith("#")) {
			const numeric = code.startsWith("#x") ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
			return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : entity;
		}
		return HTML_ENTITIES[code.toLowerCase()] ?? entity;
	});
}

function collapseWhitespace(value: string): string {
	return value.replace(/\s+/gu, " ").trim();
}

function cleanText(value: unknown, maxLength = 240): string {
	if (typeof value !== "string") return "";
	return collapseWhitespace(decodeEntities(value.replace(/<[^>]*>/g, " "))).slice(0, maxLength);
}

function cleanStringList(value: unknown, maxItems: number, maxLength: number): string[] {
	const values = Array.isArray(value) ? value : [];
	const output: string[] = [];
	const seen = new Set<string>();
	for (const entry of values) {
		const text = typeof entry === "string" ? cleanText(entry, maxLength) : "";
		const key = text.toLowerCase();
		if (!text || !key || seen.has(key)) continue;
		seen.add(key);
		output.push(text);
		if (output.length >= maxItems) break;
	}
	return output;
}

function parseAttributes(tag: string): Record<string, string> {
	const attributes: Record<string, string> = {};
	const pattern = /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
	let match: RegExpExecArray | null = pattern.exec(tag);
	while (match) {
		attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
		match = pattern.exec(tag);
	}
	return attributes;
}

function readMetaTags(html: string): Map<string, string> {
	const meta = new Map<string, string>();
	const pattern = /<meta\b[^>]*>/gi;
	let match: RegExpExecArray | null = pattern.exec(html);
	while (match) {
		const attributes = parseAttributes(match[0]);
		const key = (attributes.name || attributes.property || "").toLowerCase();
		const content = cleanText(attributes.content, 2000);
		if (key && content && !meta.has(key)) meta.set(key, content);
		match = pattern.exec(html);
	}
	return meta;
}

function parseJsonLd(html: string): Record<string, unknown>[] {
	const objects: Record<string, unknown>[] = [];
	const pattern =
		/<script\b[^>]*\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi;
	let match: RegExpExecArray | null = pattern.exec(html);
	while (match) {
		try {
			const parsed: unknown = JSON.parse(match[1]);
			collectObjects(parsed, objects);
		} catch {
			// Malformed structured data is ignored; visible and meta content may still be usable.
		}
		match = pattern.exec(html);
	}
	return objects;
}

function collectObjects(value: unknown, output: Record<string, unknown>[]): void {
	if (Array.isArray(value)) {
		for (const entry of value) collectObjects(entry, output);
		return;
	}
	if (typeof value !== "object" || value === null) return;
	const record = value as Record<string, unknown>;
	output.push(record);
	if (Array.isArray(record["@graph"])) collectObjects(record["@graph"], output);
}

function typesOf(value: Record<string, unknown>): string[] {
	const raw = value["@type"];
	const values = Array.isArray(raw) ? raw : [raw];
	return values
		.filter((entry): entry is string => typeof entry === "string")
		.map((entry) => entry.trim().toLowerCase())
		.filter(Boolean);
}

function hostCore(host: string): string {
	const withoutWww = host.toLowerCase().replace(/^www\./, "");
	return withoutWww.split(".")[0] ?? "";
}

export function isSameSiteHost(candidateHost: string, expectedHost: string): boolean {
	const candidate = candidateHost.toLowerCase().replace(/\.$/, "");
	const expected = expectedHost.toLowerCase().replace(/\.$/, "");
	if (!candidate || !expected) return false;
	const candidateBase = candidate.replace(/^www\./, "");
	const expectedBase = expected.replace(/^www\./, "");
	return candidateBase === expectedBase || candidateBase.endsWith(`.${expectedBase}`);
}

function isDomainCandidate(value: string, host: string): boolean {
	const hostname = host.toLowerCase().replace(/^www\./, "");
	const core = hostCore(host);
	if (!core) return false;
	const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
	return (
		value.toLowerCase() === hostname ||
		normalized === hostname.replace(/[^a-z0-9]/g, "") ||
		(normalized === core && !/\s/u.test(value))
	);
}

function looksGenericName(value: string): boolean {
	const lower = value.toLowerCase();
	if (GENERIC_NAME_PARTS.has(lower)) return true;
	if (value.length > 60) return true;
	if (/[.!?]$/u.test(value)) return true;
	if (
		value.split(/\s+/u).length > 3 &&
		/\b(agency|business|company|consulting|marketing|products|services|software|solutions|tools)\b/iu.test(value)
	) {
		return true;
	}
	return false;
}

function titleCandidates(title: string, host: string): string[] {
	const segments = title
		.split(/\s+(?:[-–—|:·])\s+|\s*[|·]\s*/u)
		.map((segment) => cleanText(segment, 120).replace(/^(?:welcome to|official|the)\s+/iu, ""))
		.filter(Boolean);
	return segments.filter((segment) => !looksGenericName(segment) && !isDomainCandidate(segment, host));
}

function organizationNameKeys(types: readonly string[]): string[] {
	if (
		types.some(
			(type) => type === "organization" || type === "corporation" || type.endsWith("business") || type === "store",
		)
	) {
		return ["name", "legalName", "alternateName"];
	}
	if (types.some((type) => type === "website" || type === "webapplication")) return ["name"];
	return [];
}

function organizationNames(objects: readonly Record<string, unknown>[], host: string): string[] {
	const names: string[] = [];
	for (const object of objects) {
		for (const key of organizationNameKeys(typesOf(object))) {
			const value = cleanText(object[key], 120);
			if (!value || looksGenericName(value) || isDomainCandidate(value, host)) continue;
			if (!names.some((name) => name.toLowerCase() === value.toLowerCase())) names.push(value);
		}
	}
	return names;
}

type AddCandidate = (value: unknown) => void;

function hasBusinessType(object: Record<string, unknown>): boolean {
	return typesOf(object).some((type) => BUSINESS_SCHEMA_TYPES.has(type));
}

function addCategoryFromObject(object: Record<string, unknown>, add: AddCandidate): void {
	if (!hasBusinessType(object)) return;
	add(object["category"]);
	add(object["industry"]);
	const additionalType = object["additionalType"];
	if (typeof additionalType === "string") {
		const segment = additionalType.split(/[/#]/u).pop() ?? "";
		add(segment.replace(/([a-z])([A-Z])/gu, "$1 $2"));
	}
}

function addCategoryFromText(sources: readonly string[], add: AddCandidate): void {
	for (const source of sources) {
		for (const pattern of CATEGORY_PATTERNS) {
			const match = pattern.exec(source);
			if (!match) continue;
			add(
				match[1].replace(/^(?:leading|trusted|full-service|fast-growing)\s+/iu, "").replace(/^(?:a|an|the)\s+/iu, ""),
			);
		}
	}
}

function addCategoryFromTitle(title: string, add: AddCandidate): void {
	const segments = title
		.split(/\s+(?:[-–—|:·])\s+|\s*[|·]\s*/u)
		.map((segment) => cleanText(segment, 120))
		.filter(Boolean);
	for (const segment of segments) {
		if (/\b(agency|business|coffee|consulting|growth|marketing|services|software|solutions|tools)\b/iu.test(segment)) {
			add(segment);
		}
	}
}

function categoryCandidates(
	objects: readonly Record<string, unknown>[],
	meta: ReadonlyMap<string, string>,
	title: string,
	headings: readonly string[],
	visibleText: string,
): string[] {
	const candidates: string[] = [];
	const add: AddCandidate = (value) => {
		const text = cleanText(value, 120);
		if (!text || GENERIC_NAME_PARTS.has(text.toLowerCase())) return;
		if (!candidates.some((candidate) => candidate.toLowerCase() === text.toLowerCase())) candidates.push(text);
	};

	for (const object of objects) addCategoryFromObject(object, add);
	const description = meta.get("description") ?? meta.get("og:description") ?? "";
	addCategoryFromText([description, ...headings, title, visibleText.slice(0, 4_000)], add);
	addCategoryFromTitle(title, add);

	return candidates;
}

function descriptionCandidates(
	objects: readonly Record<string, unknown>[],
	meta: ReadonlyMap<string, string>,
	visibleText: string,
): string[] {
	const candidates = [
		meta.get("description"),
		meta.get("og:description"),
		...objects.map((object) => object["description"]),
	]
		.map((value) => cleanText(value, 600))
		.filter(Boolean);
	const text = collapseWhitespace(visibleText);
	if (text) candidates.push(text.slice(0, 400));
	return candidates;
}

type AddOffer = (value: unknown) => void;

function visitOffer(value: unknown, addProduct: AddOffer, addService: AddOffer, seen: WeakSet<object>): void {
	if (Array.isArray(value)) {
		for (const entry of value) visitOffer(entry, addProduct, addService, seen);
		return;
	}
	if (typeof value !== "object" || value === null) return;
	if (seen.has(value)) return;
	seen.add(value);
	const types = typesOf(value as Record<string, unknown>);
	if (types.includes("product")) addProduct((value as Record<string, unknown>)["name"]);
	if (types.includes("service")) addService((value as Record<string, unknown>)["name"]);
	for (const key of ["itemOffered", "hasOfferCatalog", "itemListElement", "offers", "makesOffer"]) {
		if (key in value) visitOffer((value as Record<string, unknown>)[key], addProduct, addService, seen);
	}
}

function offerNames(objects: readonly Record<string, unknown>[]): { products: string[]; services: string[] } {
	const products: string[] = [];
	const services: string[] = [];
	const addProduct: AddOffer = (value) => {
		const name = cleanText(value, 120);
		if (!name || GENERIC_NAME_PARTS.has(name.toLowerCase())) return;
		if (!products.includes(name)) products.push(name);
	};
	const addService: AddOffer = (value) => {
		const name = cleanText(value, 120);
		if (!name || GENERIC_NAME_PARTS.has(name.toLowerCase())) return;
		if (!services.includes(name)) services.push(name);
	};
	const seen = new WeakSet<object>();

	for (const object of objects) visitOffer(object, addProduct, addService, seen);
	return {
		products: products.slice(0, 12),
		services: services.slice(0, 12),
	};
}

export function discoverBrandFromHtml(input: {
	html: string;
	host: string;
	visibleText?: string;
}): Omit<BrandDiscoveryResult, "page"> {
	const html = input.html;
	const meta = readMetaTags(html);
	const objects = parseJsonLd(html);
	const title = cleanText(/<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? "", 240);
	const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/giu)]
		.map((match) => cleanText(match[1], 160))
		.filter(Boolean);
	const visibleText = input.visibleText ?? "";

	const name =
		organizationNames(objects, input.host)[0] ||
		cleanText(meta.get("og:site_name"), 120) ||
		cleanText(meta.get("application-name"), 120) ||
		titleCandidates(title, input.host)[0] ||
		headings.find((heading) => !looksGenericName(heading) && !isDomainCandidate(heading, input.host)) ||
		"";
	const category = categoryCandidates(objects, meta, title, headings, visibleText)[0] || "";
	const description = descriptionCandidates(objects, meta, visibleText)[0] || "";
	const offers = offerNames(objects);

	const profile: BrandProfile = {
		name,
		category,
		description,
		products: offers.products,
		services: offers.services,
	};
	const missingFields: DiscoveryMissingField[] = [];
	const warnings: string[] = [];
	if (!name) {
		missingFields.push("name");
		warnings.push("We could not reliably identify the brand name from the website.");
	}
	if (!category) {
		missingFields.push("category");
		warnings.push("We could not reliably identify the business category from the website.");
	}
	if (!description) {
		missingFields.push("description");
		warnings.push("We could not find a usable business description on the website.");
	}

	return { profile, missingFields, warnings };
}

export async function discoverBrandFromWebsite(
	websiteUrl: string,
	dependencies: BrandDiscoveryDependencies = {},
): Promise<BrandDiscoveryResult> {
	let normalized: UrlValidationResult;
	try {
		normalized = normalizeAuditUrl(websiteUrl);
	} catch {
		throw new ValidationFailedError("Enter a valid public website URL.");
	}

	const fetchPage = dependencies.fetchPage ?? safeFetch;
	const now = dependencies.now ?? (() => new Date());
	let result: FetchResult;
	try {
		result = await fetchPage(normalized.normalized, {
			maxRedirects: DEFAULT_MAX_REDIRECTS,
			maxBytes: AUDIT_LIMITS.crawlMaxResponseBytes,
			timeoutMs: DEFAULT_TIMEOUT_MS,
			allowedContentTypes: DEFAULT_ALLOWED_CONTENT_TYPES,
		});
	} catch {
		throw new BrandDiscoveryError();
	}
	if (!result.ok) throw new BrandDiscoveryError();
	if (!isSameSiteHost(new URL(result.finalUrl).hostname, normalized.host)) {
		throw new BrandDiscoveryError("The website redirected to a different domain.");
	}

	const html = result.body;
	const fetchedAt = now().toISOString();
	const title = cleanText(/<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? "", 240);
	const visibleText = html
		.replace(/<(head|title|script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, " ")
		.replace(/<[^>]*>/gu, " ");
	const discovered = discoverBrandFromHtml({ html, host: normalized.host, visibleText });
	const page: DiscoveredPage = {
		url: normalized.normalized,
		finalUrl: result.finalUrl,
		title,
		text: collapseWhitespace(decodeEntities(visibleText)).slice(0, 20_000),
		fetchedAt,
	};

	return { ...discovered, page };
}
