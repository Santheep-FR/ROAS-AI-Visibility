/**
 * The client side of a share link: redeeming the URL secret into a cookie, and
 * reading that cookie back on later requests. Deliberately apart from the
 * administrator's Better Auth session: a share cookie creates no user and no
 * session, and nothing in this module can satisfy `requireAuthSession`.
 *
 * Whatever reads a client's data must go through `readShareAccess` (or the
 * `require*` forms) on every request, because that is what consults the
 * database for revocation and expiry.
 */
import {
	deleteCookie,
	getCookie,
	getRequestHeader,
	getRequestIP,
	setCookie,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { isSecureOrigin, SHARE_COOKIE_NAME, CLIENT_PORTAL_PATH, shareCookieOptions } from "@/lib/share/cookie";
import { ShareNotFoundError } from "@/lib/share/errors";
import { requireAssignedBrand, type ShareAccess } from "@/lib/share/service";
import { isWellFormedShareToken } from "@/lib/share/token";
import { SHARE_KEY_PREFIX, shareAttemptLimiter } from "@/server/share-rate-limit.server";
import { shareService } from "@/server/share-service.server";

/** Keeps the URL secret out of referrers, caches and search indexes. */
function withholdFromReferrersAndCaches(): void {
	setResponseHeader("Referrer-Policy", "no-referrer");
	setResponseHeader("Cache-Control", "no-store");
	setResponseHeader("X-Robots-Tag", "noindex, nofollow");
}

/**
 * Who is asking, for the attempt limit. A proxy appends the address it saw to
 * the end of X-Forwarded-For, while anything before that is whatever the sender
 * wrote, so the last entry is the one that cannot be chosen by the caller.
 */
function callerKey(): string {
	const lastForwarded = getRequestHeader("x-forwarded-for")?.split(",").at(-1)?.trim();
	const caller = lastForwarded || getRequestIP() || "unknown";
	return `${SHARE_KEY_PREFIX}${caller.slice(0, 64)}`;
}

export type RedeemResult =
	| { ok: true; redirectTo: string }
	| { ok: false; rateLimited?: true; retryAfterSeconds?: number };

/**
 * Turns the secret from `/client/<token>` into a cookie. The caller redirects to
 * `redirectTo`, so the secret never reaches a later URL. An unknown, revoked,
 * expired or unassigned link all answer `{ ok: false }`, and so does a caller
 * who has missed too often, before its token is even looked at.
 */
export async function redeemShareToken(token: string): Promise<RedeemResult> {
	withholdFromReferrersAndCaches();

	if (!isWellFormedShareToken(token)) return { ok: false };

	const caller = callerKey();
	const attempt = await shareAttemptLimiter.attempt(caller);
	if (!attempt.allowed) {
		setResponseHeader("Retry-After", String(attempt.retryAfterSeconds));
		return { ok: false, rateLimited: true, retryAfterSeconds: attempt.retryAfterSeconds };
	}

	const access = await shareService.resolveAccess(token);
	if (!access) return { ok: false };

	await shareAttemptLimiter.release(caller);
	setCookie(
		SHARE_COOKIE_NAME,
		token,
		shareCookieOptions({
			expiresAt: access.expiresAt,
			now: new Date(),
			secure: isSecureOrigin(process.env.APP_URL || process.env.VITE_APP_URL),
		}),
	);
	return { ok: true, redirectTo: CLIENT_PORTAL_PATH };
}

/**
 * A cookie that no longer admits anyone is dropped, so a browser holding a dead
 * link costs one lookup rather than one per page. This path is not rate limited:
 * callers behind one proxy address can share a limit, and a client with a working
 * cookie must not lose the dashboard because someone else sent bad tokens.
 */
export async function readShareAccess(): Promise<ShareAccess | null> {
	const token = getCookie(SHARE_COOKIE_NAME);
	if (!token) return null;

	const access = await shareService.resolveAccess(token);
	if (!access) clearShareCookie();
	return access;
}

/** The same not-found a missing page gives, whatever the reason. */
export async function requireShareAccess(): Promise<ShareAccess> {
	const access = await readShareAccess();
	if (!access) throw new ShareNotFoundError();
	return access;
}

/** For a request that names a brand: it must be one of the client's own. */
export async function requireShareBrand(brandId: string): Promise<ShareAccess> {
	const access = await requireShareAccess();
	requireAssignedBrand(access, brandId);
	return access;
}

export function clearShareCookie(): void {
	deleteCookie(SHARE_COOKIE_NAME, { path: "/" });
}
