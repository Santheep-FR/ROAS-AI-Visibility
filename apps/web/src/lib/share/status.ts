export type ShareLinkStatus = "active" | "expired" | "revoked";

/** The one definition of whether a link still admits anyone, for both the access check and what an administrator is shown. */
export function linkStatus(link: { revokedAt: Date | null; expiresAt: Date | null }, now: Date): ShareLinkStatus {
	if (link.revokedAt) return "revoked";
	if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return "expired";
	return "active";
}
