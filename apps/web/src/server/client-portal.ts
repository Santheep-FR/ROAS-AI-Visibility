import { createServerFn } from "@tanstack/react-start";

export type { ClientPortalData } from "@/lib/share/types";

/** Authority comes from the share cookie alone, revalidated against the database on every call. */
export const getClientPortalFn = createServerFn({ method: "GET" }).handler(async () => {
	const { loadClientPortal } = await import("@/server/client-portal.server");
	return loadClientPortal();
});
