import { isAdmin, requireAuthSession } from "@/lib/auth/helpers";

export async function requireAdmin() {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return session;
}
