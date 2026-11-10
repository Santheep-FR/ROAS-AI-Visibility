export const SHARE_COOKIE_NAME = "share_access";

/** Where a client lands once the link has been redeemed, with the secret left behind. Links are `${CLIENT_PORTAL_PATH}/<token>`. */
export const CLIENT_PORTAL_PATH = "/client";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Browsers cap a cookie's life near this regardless of what is asked for. */
const MAX_COOKIE_LIFETIME_MS = 400 * DAY_MS;

/** A link that never expires still gets a bounded cookie; opening the link again renews it. */
const OPEN_ENDED_COOKIE_LIFETIME_MS = 30 * DAY_MS;

export interface ShareCookieOptions {
	httpOnly: true;
	secure: boolean;
	sameSite: "lax";
	path: "/";
	expires: Date;
}

/** Follows the address the app is served on, as the auth library's own cookies do, so a plain-HTTP install is not handed a cookie its browser will drop. */
export function isSecureOrigin(appUrl: string | undefined): boolean {
	if (!appUrl) return false;
	try {
		return new URL(appUrl).protocol === "https:";
	} catch {
		return false;
	}
}

/**
 * The cookie outlives neither the link nor the browser's cap. It is only a
 * carrier: the database decides on every request whether the link still stands.
 */
export function shareCookieOptions(input: { expiresAt: Date | null; now: Date; secure: boolean }): ShareCookieOptions {
	const { expiresAt, now, secure } = input;
	const limit = now.getTime() + MAX_COOKIE_LIFETIME_MS;
	const wanted = expiresAt ? expiresAt.getTime() : now.getTime() + OPEN_ENDED_COOKIE_LIFETIME_MS;
	return { httpOnly: true, secure, sameSite: "lax", path: "/", expires: new Date(Math.min(wanted, limit)) };
}
