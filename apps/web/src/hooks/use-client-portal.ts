import { useMatch } from "@tanstack/react-router";
import { CLIENT_PORTAL_ROUTE_ID } from "@/lib/route-subject";

/** True on the read-only client dashboard, where the shared pages drop their links into settings and their edit controls. */
export function useIsClientPortal(): boolean {
	return useMatch({ from: CLIENT_PORTAL_ROUTE_ID, shouldThrow: false, select: () => true }) ?? false;
}
