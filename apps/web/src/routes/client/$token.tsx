import { createFileRoute } from "@tanstack/react-router";
import { CLIENT_PORTAL_HEADERS, deniedPortalLocation } from "@/lib/share/portal-headers";
import { redeemShareToken } from "@/server/share-access.server";

/**
 * Never renders a page: the secret in the URL is exchanged for a cookie and the
 * browser is sent on to the clean portal URL, so the token cannot reach the
 * dashboard, its analytics, or the history entry the client keeps.
 */
export const Route = createFileRoute("/client/$token")({
	server: {
		handlers: {
			GET: async ({ params }: { params: { token: string } }) => {
				const result = await redeemShareToken(params.token);
				const location = result.ok ? result.redirectTo : deniedPortalLocation(Boolean(result.rateLimited));
				return new Response(null, { status: 302, headers: { Location: location, ...CLIENT_PORTAL_HEADERS } });
			},
		},
	},
});
