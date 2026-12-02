export type UrlValidationResult = {
	original: string;
	normalized: string;
	host: string;
	isHttps: boolean;
};

export class InvalidAuditUrlError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = "InvalidAuditUrlError";
	}
}

const BLOCKED_HOSTNAMES = new Set([
	"localhost",
	"localhost.localdomain",
	"metadata",
	"metadata.google.internal",
	"instance-data",
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".localdomain"];

const BLOCKED_IPV4_CIDRS = [
	[0, 0, 0, 0, 8],
	[10, 0, 0, 0, 8],
	[100, 64, 0, 0, 10],
	[127, 0, 0, 0, 8],
	[169, 254, 0, 0, 16],
	[172, 16, 0, 0, 12],
	[192, 0, 0, 0, 24],
	[192, 0, 2, 0, 24],
	[192, 168, 0, 0, 16],
	[198, 18, 0, 0, 15],
	[198, 51, 100, 0, 24],
	[203, 0, 113, 0, 24],
	[224, 0, 0, 0, 4],
	[240, 0, 0, 0, 4],
] as const;

function reject(reason: string): never {
	throw new InvalidAuditUrlError(reason);
}

function hasControlCharacters(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code < 32 || code === 127) return true;
	}
	return false;
}

function ipv4ToInt(octets: readonly number[]): number {
	let value = 0;
	for (const octet of octets) value = value * 256 + octet;
	return value;
}

function isInBlockedCidr(value: number, cidr: (typeof BLOCKED_IPV4_CIDRS)[number]): boolean {
	const [a, b, c, d, prefix] = cidr;
	const mask = (0xffffffff << (32 - prefix)) >>> 0;
	return (value & mask) >>> 0 === (ipv4ToInt([a, b, c, d]) & mask) >>> 0;
}

function isBlockedIpv4(host: string): boolean {
	const parts = host.split(".");
	if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;

	const octets = parts.map(Number);
	if (octets.some((octet) => octet > 255)) return true;

	const value = ipv4ToInt(octets);
	return BLOCKED_IPV4_CIDRS.some((cidr) => isInBlockedCidr(value, cidr));
}

function parseUrl(value: string): URL {
	try {
		return new URL(value);
	} catch {
		reject("Enter a full URL, such as https://example.com.");
	}
}

function validateParsedUrl(url: URL, options: { requireHttps?: boolean }): void {
	if (url.protocol !== "http:" && url.protocol !== "https:") reject("Only http and https URLs are accepted.");
	if (options.requireHttps && url.protocol !== "https:") reject("This URL requires HTTPS.");
	if (url.username || url.password) reject("URLs with credentials are not accepted.");

	const port = url.port || (url.protocol === "https:" ? "443" : "80");
	if (port !== "443" && port !== "80") reject("Only ports 80 and 443 are accepted.");
}

function validateHost(host: string): void {
	if (!host) reject("Website URL must include a hostname.");
	if (BLOCKED_HOSTNAMES.has(host)) reject("Local or internal hostnames are not accepted.");
	if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
		reject("Local or internal hostnames are not accepted.");
	}
	if (host.includes(":")) reject("IPv6 literals are not accepted.");
	if (isBlockedIpv4(host)) reject("Private, loopback, or reserved addresses are not accepted.");
}

export function normalizeAuditUrl(value: string, options: { requireHttps?: boolean } = {}): UrlValidationResult {
	const original = value.trim();
	if (!original) reject("Website URL is required.");
	if (hasControlCharacters(original)) reject("Website URL contains control characters.");
	if (original.length > 2048) reject("Website URL is too long.");

	const url = parseUrl(original);
	validateParsedUrl(url, options);

	const host = url.hostname.toLowerCase().replace(/\.$/, "");
	validateHost(host);

	const pathname = url.pathname.replace(/\/+$/, "");
	const normalized = `${url.protocol}//${host}${pathname}`;

	return { original, normalized, host, isHttps: url.protocol === "https:" };
}

/**
 * Submission only validates syntax and static network shape. A future crawler
 * must resolve DNS, reject private answers, pin the validated address, and
 * repeat this check on every redirect before making a request.
 */
export function assertFetchableUrl(value: string): UrlValidationResult {
	return normalizeAuditUrl(value, { requireHttps: true });
}
