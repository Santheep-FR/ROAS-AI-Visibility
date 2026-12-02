const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

const PUBLIC_SUFFIXES = [
	"ac.uk",
	"asn.au",
	"com.au",
	"com.br",
	"com.cn",
	"com.hk",
	"com.mx",
	"com.pl",
	"com.sg",
	"com.tr",
	"com.tw",
	"com.ua",
	"co.jp",
	"co.nz",
	"co.uk",
	"edu.au",
	"gov.au",
	"gov.uk",
	"id.au",
	"net.au",
	"net.nz",
	"net.uk",
	"org.au",
	"org.nz",
	"org.uk",
] as const;

const TRACKING_QUERY_KEYS = new Set([
	"fbclid",
	"gclid",
	"gbraid",
	"wbraid",
	"igshid",
	"mc_cid",
	"mc_eid",
	"msclkid",
	"ref",
	"ref_src",
	"source",
]);

export type CitationUrlFacts = {
	canonicalUrl: string;
	hostname: string;
	domain: string;
};

export type CitationHostFacts = {
	hostname: string;
	domain: string;
};

export function normalizeHostname(value: string): string {
	const trimmed = value.trim().toLowerCase().replace(/\.$/u, "");
	if (!trimmed) return "";
	try {
		const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
		return new URL(candidate).hostname
			.toLowerCase()
			.replace(/\.$/u, "")
			.replace(/^www\./u, "");
	} catch {
		return trimmed.replace(/^www\./u, "");
	}
}

export function registrableDomain(host: string, publicSuffixes: readonly string[] = []): string {
	const hostname = normalizeHostname(host);
	if (!hostname || IPV4_HOST.test(hostname)) return hostname;
	const labels = hostname.split(".");
	const suffixes = [...PUBLIC_SUFFIXES, ...publicSuffixes]
		.map(normalizeHostname)
		.filter(Boolean)
		.sort((left, right) => right.length - left.length || left.localeCompare(right));
	for (const suffix of suffixes) {
		if (hostname !== suffix && !hostname.endsWith(`.${suffix}`)) continue;
		const suffixLabels = suffix.split(".").length;
		return labels.slice(-(suffixLabels + 1)).join(".");
	}
	return labels.slice(-2).join(".");
}

function isTrackingQueryKey(key: string): boolean {
	const normalized = key.trim().toLowerCase();
	return normalized.startsWith("utm_") || TRACKING_QUERY_KEYS.has(normalized);
}

export function canonicalCitationUrl(
	value: string,
	publicSuffixes: readonly string[] = [],
): CitationUrlFacts | undefined {
	const trimmed = value.trim();
	if (!trimmed) return undefined;
	try {
		const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
		const url = new URL(candidate);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		const hostname = normalizeHostname(url.hostname);
		if (!hostname) return undefined;
		const port =
			url.port &&
			!((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80"))
				? `:${url.port}`
				: "";
		const pathname = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
		const search = [...url.searchParams.entries()]
			.filter(([key]) => !isTrackingQueryKey(key))
			.sort(([leftKey, leftValue], [rightKey, rightValue]) => {
				if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
				if (leftValue !== rightValue) return leftValue < rightValue ? -1 : 1;
				return 0;
			})
			.map(([key, itemValue]) => `${encodeURIComponent(key)}=${encodeURIComponent(itemValue)}`)
			.join("&");
		return {
			canonicalUrl: `${url.protocol}//${hostname}${port}${pathname}${search ? `?${search}` : ""}`,
			hostname,
			domain: registrableDomain(hostname, publicSuffixes),
		};
	} catch {
		return undefined;
	}
}

export function citationHostFacts(value: string, publicSuffixes: readonly string[] = []): CitationHostFacts {
	const canonical = canonicalCitationUrl(value, publicSuffixes);
	if (canonical) return { hostname: canonical.hostname, domain: canonical.domain };
	const hostname = normalizeHostname(value);
	return { hostname, domain: registrableDomain(hostname, publicSuffixes) };
}

export function matchesExactDomain(
	candidate: CitationHostFacts,
	configuredHost: string,
	publicSuffixes: readonly string[] = [],
): boolean {
	const host = normalizeHostname(configuredHost);
	const domain = registrableDomain(host, publicSuffixes);
	if (!candidate.domain || !domain || !host) return false;
	return candidate.domain === domain || candidate.hostname === host || candidate.hostname.endsWith(`.${host}`);
}

export function matchesDomainFamily(
	candidate: CitationHostFacts,
	configuredHost: string,
	publicSuffixes: readonly string[] = [],
): boolean {
	if (matchesExactDomain(candidate, configuredHost, publicSuffixes)) return true;
	const configuredLabel = registrableDomain(normalizeHostname(configuredHost), publicSuffixes).split(".")[0] ?? "";
	const candidateLabel = candidate.domain.split(".")[0] ?? "";
	return configuredLabel.length >= 4 && candidateLabel.length >= 4 && configuredLabel === candidateLabel;
}
