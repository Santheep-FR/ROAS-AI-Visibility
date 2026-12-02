import { lookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";

export type IpClassification = "public" | "unsafe";
export type HostClassification = "public" | "unsafe";

export type FetchErrorCode =
	| "unsafe_url"
	| "unsafe_dns"
	| "unsupported_content_type"
	| "response_too_large"
	| "timeout"
	| "redirect_limit"
	| "network"
	| "http_error";

export type FetchError = {
	code: FetchErrorCode;
	message: string;
	status?: number;
	contentType?: string;
	redirects?: number;
};

export type FetchResult =
	| {
			ok: true;
			url: string;
			finalUrl: string;
			status: number;
			contentType: string;
			body: string;
			redirects: number;
	  }
	| {
			ok: false;
			finalUrl: string;
			error: FetchError;
	  };

export type ResolvedAddress = {
	address: string;
	family?: number;
};

export type DnsResolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export type ResponseHeaders = Record<string, string | string[] | undefined>;
export type ResponseBody = Iterable<Buffer | string> | AsyncIterable<Buffer | string>;

export type RawFetchResponse = {
	statusCode: number;
	headers: ResponseHeaders;
	body: ResponseBody;
};

export type PinnedRequestOptions = {
	url: string;
	hostname: string;
	hostHeader: string;
	address: string;
	port: number;
	protocol: "http:" | "https:";
	path: string;
	timeoutMs: number;
	maxBytes: number;
};

export type RequestImplementation = (options: PinnedRequestOptions) => Promise<RawFetchResponse>;

export type SafeFetchOptions = {
	resolver?: DnsResolver;
	request?: RequestImplementation;
	maxRedirects?: number;
	maxBytes?: number;
	timeoutMs?: number;
	allowedContentTypes?: readonly string[];
};

export type ValidatedFetchUrl = {
	url: URL;
	hostname: string;
	port: number;
	protocol: "http:" | "https:";
};

export const DEFAULT_MAX_REDIRECTS = 3;
export const DEFAULT_MAX_BYTES = 512_000;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_ALLOWED_CONTENT_TYPES = [
	"text/html",
	"text/plain",
	"application/xhtml+xml",
	"application/json",
] as const;

export class FetchTimeoutError extends Error {
	constructor(message = "Fetch timed out") {
		super(message);
		this.name = "FetchTimeoutError";
	}
}

export class ResponseTooLargeError extends Error {
	constructor(message = "Response exceeded the byte limit") {
		super(message);
		this.name = "ResponseTooLargeError";
	}
}

const BLOCKED_IPV4_CIDRS = [
	[0, 0, 0, 0, 8],
	[10, 0, 0, 0, 8],
	[100, 64, 0, 0, 10],
	[127, 0, 0, 0, 8],
	[169, 254, 0, 0, 16],
	[172, 16, 0, 0, 12],
	[192, 0, 0, 0, 24],
	[192, 0, 2, 0, 24],
	[192, 88, 99, 0, 24],
	[192, 168, 0, 0, 16],
	[198, 18, 0, 0, 15],
	[198, 51, 100, 0, 24],
	[203, 0, 113, 0, 24],
	[224, 0, 0, 0, 4],
	[240, 0, 0, 0, 4],
] as const;

const BLOCKED_HOSTNAMES = new Set([
	"localhost",
	"localhost.localdomain",
	"metadata",
	"metadata.google",
	"metadata.google.internal",
	"metadata.goog",
	"instance-data",
	"instance-data.ec2.internal",
	"kubernetes",
	"kubernetes.default",
	"kubernetes.default.svc",
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];

const BLOCKED_IPV6_PREFIXES: readonly { prefix: readonly number[]; bits: number }[] = [
	{ prefix: [0xfe80], bits: 10 },
	{ prefix: [0xfec0], bits: 10 },
	{ prefix: [0xfc00], bits: 7 },
	{ prefix: [0xff00], bits: 8 },
	{ prefix: [0x2001, 0x0000], bits: 23 },
	{ prefix: [0x2001, 0x0db8], bits: 32 },
	{ prefix: [0x0100, 0, 0, 0], bits: 64 },
	{ prefix: [0x3fff], bits: 20 },
	{ prefix: [0x0064, 0xff9b, 0x0001], bits: 48 },
];

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function normalizeHostname(value: string): string {
	const trimmed = value.trim().toLowerCase().replace(/\.$/, "");
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) return trimmed.slice(1, -1);
	return trimmed;
}

function parseIpv4Octets(value: string): readonly number[] | undefined {
	const parts = value.split(".");
	if (parts.length !== 4) return undefined;

	const octets: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return undefined;
		if (part.length > 1 && part.startsWith("0")) return undefined;
		const octet = Number(part);
		if (octet > 255) return undefined;
		octets.push(octet);
	}
	return octets;
}

function ipv4Value(octets: readonly number[]): number {
	return (((octets[0] ?? 0) << 24) | ((octets[1] ?? 0) << 16) | ((octets[2] ?? 0) << 8) | (octets[3] ?? 0)) >>> 0;
}

function isBlockedIpv4Value(value: number): boolean {
	for (const [a, b, c, d, prefix] of BLOCKED_IPV4_CIDRS) {
		const mask = (0xffffffff << (32 - prefix)) >>> 0;
		if ((value & mask) >>> 0 === (ipv4Value([a, b, c, d]) & mask) >>> 0) return true;
	}
	return false;
}

function classifyIpv4(address: string): IpClassification {
	const octets = parseIpv4Octets(address);
	if (!octets) return "unsafe";
	return isBlockedIpv4Value(ipv4Value(octets)) ? "unsafe" : "public";
}

type Ipv6Part = {
	groups: number[];
	hasIpv4: boolean;
};

function parseIpv6Part(part: string, allowIpv4: boolean, hasIpv4: boolean): Ipv6Part | undefined {
	if (!part) return undefined;

	if (part.includes(".")) {
		if (!allowIpv4 || hasIpv4) return undefined;
		const octets = parseIpv4Octets(part);
		if (!octets) return undefined;
		return {
			groups: [((octets[0] ?? 0) << 8) | (octets[1] ?? 0), ((octets[2] ?? 0) << 8) | (octets[3] ?? 0)],
			hasIpv4: true,
		};
	}

	if (!/^[0-9a-f]{1,4}$/i.test(part)) return undefined;
	return { groups: [Number.parseInt(part, 16)], hasIpv4 };
}

function parseIpv6Side(parts: readonly string[]): Ipv6Part | undefined {
	const groups: number[] = [];
	let hasIpv4 = false;

	for (let index = 0; index < parts.length; index += 1) {
		const parsed = parseIpv6Part(parts[index] ?? "", index === parts.length - 1, hasIpv4);
		if (!parsed) return undefined;
		groups.push(...parsed.groups);
		hasIpv4 = parsed.hasIpv4;
	}

	return { groups, hasIpv4 };
}

function parseIpv6Groups(value: string): readonly number[] | undefined {
	if (!value || value.includes("%")) return undefined;
	if (value.split("::").length > 2) return undefined;

	const [leftText = "", rightText = ""] = value.split("::");
	const left = parseIpv6Side(leftText ? leftText.split(":") : []);
	const right = parseIpv6Side(rightText ? rightText.split(":") : []);
	if (!left || !right) return undefined;
	if (left.hasIpv4 && (value.includes("::") || right.hasIpv4)) return undefined;

	if (!value.includes("::")) {
		return left.groups.length === 8 ? left.groups : undefined;
	}

	const missing = 8 - left.groups.length - right.groups.length;
	if (missing < 1) return undefined;
	return [...left.groups, ...Array.from({ length: missing }, () => 0), ...right.groups];
}

function matchesIpv6Prefix(groups: readonly number[], prefix: readonly number[], bits: number): boolean {
	let remaining = bits;
	for (let index = 0; index < prefix.length; index += 1) {
		const bitsInWord = Math.min(16, remaining);
		if (bitsInWord <= 0) return true;
		const mask = (0xffff << (16 - bitsInWord)) & 0xffff;
		if (((groups[index] ?? 0) & mask) !== ((prefix[index] ?? 0) & mask)) return false;
		remaining -= bitsInWord;
	}
	return true;
}

function isIpv6LoopbackOrUnspecified(groups: readonly number[]): boolean {
	if (groups.every((group) => group === 0)) return true;
	return groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
}

function classifyEmbeddedIpv4(groups: readonly number[], highIndex: number): IpClassification {
	const high = groups[highIndex] ?? 0;
	const low = groups[highIndex + 1] ?? 0;
	const octets = [(high >>> 8) & 0xff, high & 0xff, (low >>> 8) & 0xff, low & 0xff];
	return classifyIpv4(octets.join("."));
}

function classifyEmbeddedIpv6Ranges(groups: readonly number[]): IpClassification {
	const mappedPrefixes: readonly (readonly number[])[] = [
		[0, 0, 0, 0, 0, 0xffff],
		[0, 0, 0, 0, 0xffff, 0],
		[0, 0, 0, 0, 0, 0],
		[0x0064, 0xff9b, 0, 0, 0, 0],
	];
	for (const prefix of mappedPrefixes) {
		if (matchesIpv6Prefix(groups, prefix, 96)) return classifyEmbeddedIpv4(groups, 6);
	}
	if (matchesIpv6Prefix(groups, [0x2002], 16)) return classifyEmbeddedIpv4(groups, 1);
	return "public";
}

function classifyIpv6(address: string): IpClassification {
	const groups = parseIpv6Groups(address);
	if (!groups) return "unsafe";
	if (isIpv6LoopbackOrUnspecified(groups)) return "unsafe";
	if (BLOCKED_IPV6_PREFIXES.some(({ prefix, bits }) => matchesIpv6Prefix(groups, prefix, bits))) return "unsafe";
	return classifyEmbeddedIpv6Ranges(groups);
}

export function classifyIpAddress(address: string): IpClassification {
	if (typeof address !== "string") return "unsafe";
	const value = normalizeHostname(address);
	if (!value || value.includes("%") || /[\s/?#@]/.test(value)) return "unsafe";
	return value.includes(":") ? classifyIpv6(value) : classifyIpv4(value);
}

export function isUnsafeIpAddress(address: string): boolean {
	return classifyIpAddress(address) === "unsafe";
}

export function classifyHostname(hostname: string): HostClassification {
	if (typeof hostname !== "string") return "unsafe";
	const host = normalizeHostname(hostname);
	if (!host || host.length > 253 || /[\s%/?#@]/.test(host)) return "unsafe";
	if (host.includes(":") || net.isIP(host) !== 0) return classifyIpAddress(host);
	if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith(".") || host.includes("..")) return "unsafe";
	if (BLOCKED_HOSTNAMES.has(host)) return "unsafe";
	return BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ? "unsafe" : "public";
}

function hasControlCharacters(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code < 32 || code === 127) return true;
	}
	return false;
}

export function assertSafeFetchUrl(value: string): ValidatedFetchUrl {
	if (typeof value !== "string" || !value.trim() || value.length > 2048 || hasControlCharacters(value)) {
		throw new Error("Invalid URL");
	}

	let url: URL;
	try {
		url = new URL(value.trim());
	} catch {
		throw new Error("Invalid URL");
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Unsupported URL scheme");
	if (url.username || url.password) throw new Error("URL credentials are not allowed");
	if (url.port !== "" && url.port !== "80" && url.port !== "443") throw new Error("Unsupported URL port");

	const hostname = normalizeHostname(url.hostname);
	if (!hostname || classifyHostname(hostname) !== "public") throw new Error("Unsafe hostname");

	const port = Number(url.port || (url.protocol === "https:" ? "443" : "80"));
	return { url, hostname, port, protocol: url.protocol };
}

export function isSafeFetchUrl(value: string): boolean {
	try {
		assertSafeFetchUrl(value);
		return true;
	} catch {
		return false;
	}
}

export const defaultResolver: DnsResolver = async (hostname) => {
	const normalized = normalizeHostname(hostname);
	if (net.isIP(normalized) !== 0) return [{ address: normalized }];
	const records = await lookup(normalized, { all: true, verbatim: true });
	return records.map(({ address, family }) => ({ address, family }));
};

function readHeader(headers: ResponseHeaders, name: string): string | undefined {
	const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
	if (!key) return undefined;
	const value = headers[key];
	return Array.isArray(value) ? value.join(", ") : value;
}

function normalizeContentType(value: string | undefined): string {
	if (!value) return "";
	const [base = ""] = value.split(";");
	return base.trim().toLowerCase();
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function failure(
	code: FetchErrorCode,
	message: string,
	finalUrl: string,
	details: Pick<FetchError, "status" | "contentType" | "redirects"> = {},
): FetchResult {
	return { ok: false, finalUrl, error: { code, message, ...details } };
}

async function resolveAddress(
	hostname: string,
	resolver: DnsResolver,
): Promise<{ ok: true; address: string } | { ok: false; message: string }> {
	let records: readonly ResolvedAddress[];
	try {
		records = await resolver(hostname);
	} catch (error) {
		return { ok: false, message: `DNS lookup failed: ${errorMessage(error)}` };
	}

	if (!records || records.length === 0) return { ok: false, message: "DNS lookup returned no addresses" };
	for (const record of records) {
		if (!record || isUnsafeIpAddress(record.address)) {
			return { ok: false, message: "DNS lookup returned an unsafe address" };
		}
	}
	return { ok: true, address: records[0].address };
}

function buildPinnedOptions(
	validated: ValidatedFetchUrl,
	address: string,
	limits: Pick<SafeFetchOptions, "timeoutMs" | "maxBytes">,
): PinnedRequestOptions {
	return {
		url: validated.url.toString(),
		hostname: validated.hostname,
		hostHeader: validated.url.host,
		address: normalizeHostname(address),
		port: validated.port,
		protocol: validated.protocol,
		path: `${validated.url.pathname}${validated.url.search}`,
		timeoutMs: limits.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		maxBytes: limits.maxBytes ?? DEFAULT_MAX_BYTES,
	};
}

function mapRequestError(error: unknown): FetchErrorCode {
	if (error instanceof FetchTimeoutError) return "timeout";
	if (error instanceof ResponseTooLargeError) return "response_too_large";
	return "network";
}

async function readResponseBody(body: ResponseBody, maxBytes: number): Promise<string> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of body) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buffer.length;
		if (total > maxBytes) throw new ResponseTooLargeError();
		chunks.push(buffer);
	}
	return Buffer.concat(chunks, total).toString("utf8");
}

function resolveRedirect(location: string, base: URL): string | undefined {
	try {
		return new URL(location, base).toString();
	} catch {
		return undefined;
	}
}

type FetchConfig = {
	resolver: DnsResolver;
	request: RequestImplementation;
	maxRedirects: number;
	maxBytes: number;
	timeoutMs: number;
	allowedContentTypes: ReadonlySet<string>;
};

type FetchAttempt =
	| { kind: "redirect"; location: string; status: number }
	| { kind: "failure"; result: FetchResult }
	| { kind: "response"; response: RawFetchResponse; contentType: string; status: number };

function createFetchConfig(options: SafeFetchOptions): FetchConfig {
	return {
		resolver: options.resolver ?? defaultResolver,
		request: options.request ?? nodeRequest,
		maxRedirects: options.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
		maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
		timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		allowedContentTypes: new Set(
			(options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES).map(normalizeContentType).filter(Boolean),
		),
	};
}

async function fetchOnce(
	validated: ValidatedFetchUrl,
	finalUrl: string,
	redirects: number,
	config: FetchConfig,
): Promise<FetchAttempt> {
	const resolved = await resolveAddress(validated.hostname, config.resolver);
	if (!resolved.ok) {
		return { kind: "failure", result: failure("unsafe_dns", resolved.message, finalUrl, { redirects }) };
	}

	let response: RawFetchResponse;
	try {
		response = await config.request(buildPinnedOptions(validated, resolved.address, config));
	} catch (error) {
		return {
			kind: "failure",
			result: failure(mapRequestError(error), errorMessage(error), finalUrl, { redirects }),
		};
	}

	const status = response.statusCode;
	const contentType = normalizeContentType(readHeader(response.headers, "content-type"));
	const location = readHeader(response.headers, "location");

	if (REDIRECT_STATUSES.has(status) && location) return { kind: "redirect", location, status };
	if (status < 200 || status >= 300) {
		return {
			kind: "failure",
			result: failure("http_error", `Request failed with status ${status}`, finalUrl, {
				status,
				contentType,
				redirects,
			}),
		};
	}
	if (!contentType || !config.allowedContentTypes.has(contentType)) {
		return {
			kind: "failure",
			result: failure("unsupported_content_type", "Unsupported content type", finalUrl, {
				status,
				contentType,
				redirects,
			}),
		};
	}
	return { kind: "response", response, contentType, status };
}

export async function safeFetch(url: string, options: SafeFetchOptions = {}): Promise<FetchResult> {
	const config = createFetchConfig(options);
	let currentUrl = url;
	let redirects = 0;

	while (true) {
		let validated: ValidatedFetchUrl;
		try {
			validated = assertSafeFetchUrl(currentUrl);
		} catch (error) {
			return failure("unsafe_url", errorMessage(error), currentUrl, { redirects });
		}

		const attempt = await fetchOnce(validated, currentUrl, redirects, config);
		if (attempt.kind === "failure") return attempt.result;

		if (attempt.kind === "redirect") {
			if (redirects >= config.maxRedirects) {
				return failure("redirect_limit", "Redirect limit reached", currentUrl, {
					status: attempt.status,
					redirects,
				});
			}
			const nextUrl = resolveRedirect(attempt.location, validated.url);
			if (!nextUrl) {
				return failure("unsafe_url", "Invalid redirect URL", currentUrl, {
					status: attempt.status,
					redirects,
				});
			}
			currentUrl = nextUrl;
			redirects += 1;
			continue;
		}

		let body: string;
		try {
			body = await readResponseBody(attempt.response.body, config.maxBytes);
		} catch (error) {
			return failure(mapRequestError(error), errorMessage(error), currentUrl, {
				status: attempt.status,
				contentType: attempt.contentType,
				redirects,
			});
		}

		return {
			ok: true,
			url,
			finalUrl: currentUrl,
			status: attempt.status,
			contentType: attempt.contentType,
			body,
			redirects,
		};
	}
}

async function bufferResponse(response: IncomingMessage, maxBytes: number): Promise<Buffer[]> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of response) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		total += buffer.length;
		if (total > maxBytes) throw new ResponseTooLargeError();
		chunks.push(buffer);
	}
	return chunks;
}

// global fetch cannot pin a DNS result to a socket, so production uses node:http/https with servername.
export async function nodeRequest(options: PinnedRequestOptions): Promise<RawFetchResponse> {
	const baseOptions: http.RequestOptions = {
		protocol: options.protocol,
		hostname: normalizeHostname(options.address),
		port: options.port,
		method: "GET",
		path: options.path,
		headers: {
			Host: options.hostHeader,
			Accept: DEFAULT_ALLOWED_CONTENT_TYPES.join(", "),
			"User-Agent": "ElmoAuditCrawler/1.0",
		},
	};

	return new Promise((resolve, reject) => {
		let timer: NodeJS.Timeout | undefined;
		let settled = false;
		const settle = (action: () => void): void => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			action();
		};

		const handleResponse = (response: IncomingMessage): void => {
			void bufferResponse(response, options.maxBytes).then(
				(chunks) =>
					settle(() =>
						resolve({
							statusCode: response.statusCode ?? 0,
							headers: response.headers,
							body: chunks,
						}),
					),
				(error: unknown) => {
					response.destroy();
					settle(() => reject(error));
				},
			);
		};

		const request =
			options.protocol === "https:"
				? https.request({ ...baseOptions, servername: options.hostname, rejectUnauthorized: true }, handleResponse)
				: http.request(baseOptions, handleResponse);

		timer = setTimeout(() => {
			request.destroy(new FetchTimeoutError());
		}, options.timeoutMs);
		request.on("error", (error) => {
			settle(() => reject(error));
		});
		request.end();
	});
}
