import { CLIENT_PORTAL_PATH } from "./cookie";

/** Applied to everything under the portal, including the redemption redirect that carries the secret. */
export const CLIENT_PORTAL_HEADERS = {
	"Referrer-Policy": "no-referrer",
	"Cache-Control": "no-store",
	"X-Robots-Tag": "noindex, nofollow",
} as const;

export function isClientPortalPath(pathname: string): boolean {
	return pathname === CLIENT_PORTAL_PATH || pathname.startsWith(`${CLIENT_PORTAL_PATH}/`);
}

/** Where a link that did not open anything lands; the portal explains it without saying why. */
export function deniedPortalLocation(rateLimited: boolean): string {
	return rateLimited ? `${CLIENT_PORTAL_PATH}?limited=1` : CLIENT_PORTAL_PATH;
}
