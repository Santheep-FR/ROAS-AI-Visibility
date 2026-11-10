/**
 * The rules of a client share link: who a token admits, and how a link is
 * issued, extended, revoked and replaced. Storage is behind `ShareStore` so the
 * rules read the same whatever holds the rows; the database-backed store lives
 * in `@/server/share-store.server`.
 *
 * Nothing here knows who is asking. Callers resolve and authorize the
 * administrator first and pass the organization they proved; the organization is
 * never taken from the request.
 */
import { randomUUID } from "node:crypto";
import { CLIENT_NAME_MAX_LENGTH } from "./client-form";
import { ShareInputError, ShareNotFoundError } from "./errors";
import { DEFAULT_EXPIRY, type ExpiryOption, resolveExpiry } from "./expiry";
import { linkStatus, type ShareLinkStatus } from "./status";
import { generateShareToken, hashShareToken, isWellFormedShareToken } from "./token";

export interface ClientRecord {
	id: string;
	organizationId: string;
	name: string;
	tokenHash: string;
	createdAt: Date;
	expiresAt: Date | null;
	revokedAt: Date | null;
	lastUsedAt: Date | null;
}

export interface ShareStore {
	findClientByTokenHash(tokenHash: string): Promise<ClientRecord | null>;
	findClientInOrganization(clientId: string, organizationId: string): Promise<ClientRecord | null>;
	/** The owning organization of each brand that exists; absent ids are simply missing from the map. */
	brandOrganizations(brandIds: string[]): Promise<Map<string, string>>;
	/** Only brands that belong to `organizationId`, so a stray cross-organization row grants nothing. */
	assignedBrandIds(clientId: string, organizationId: string): Promise<string[]>;
	insertClient(client: ClientRecord, brandIds: string[]): Promise<void>;
	updateClient(
		clientId: string,
		patch: Partial<Pick<ClientRecord, "tokenHash" | "expiresAt" | "revokedAt" | "lastUsedAt">>,
	): Promise<void>;
	replaceBrands(clientId: string, brandIds: string[]): Promise<void>;
	/** Each client of the organization with the brands assigned to it, only counting brands of that organization. */
	listClientsInOrganization(organizationId: string): Promise<{ client: ClientRecord; brandIds: string[] }[]>;
	brandsInOrganization(organizationId: string): Promise<{ id: string; name: string }[]>;
	/** Stamps `lastUsedAt` only when it is unset or older than `staleBefore`. */
	touchLastUsed(clientId: string, at: Date, staleBefore: Date): Promise<void>;
}

/** What a valid token admits its holder to. */
export interface ShareAccess {
	clientId: string;
	clientName: string;
	organizationId: string;
	expiresAt: Date | null;
	brandIds: string[];
}

export interface IssuedLink {
	clientId: string;
	/** The only time the raw secret exists outside the client's own link. */
	token: string;
	expiresAt: Date | null;
}

/** A client as an administrator may see it: nothing here can be used to reach the dashboard. */
export interface ClientLink {
	id: string;
	name: string;
	brandIds: string[];
	status: ShareLinkStatus;
	createdAt: Date;
	expiresAt: Date | null;
	revokedAt: Date | null;
	lastUsedAt: Date | null;
}

const LAST_USED_GRANULARITY_MS = 5 * 60 * 1000;

const BRANDS_UNAVAILABLE = "One or more of the selected brands cannot be shared";

export function createShareService(store: ShareStore, now: () => Date = () => new Date()) {
	function cleanName(name: string): string {
		const trimmed = name.trim();
		if (trimmed.length === 0) throw new ShareInputError("Enter a client name");
		if (trimmed.length > CLIENT_NAME_MAX_LENGTH)
			throw new ShareInputError(`Keep the client name under ${CLIENT_NAME_MAX_LENGTH} characters`);
		return trimmed;
	}

	/** A brand in another organization and a brand that does not exist fail identically. */
	async function cleanBrandIds(brandIds: string[], organizationId: string): Promise<string[]> {
		const unique = [...new Set(brandIds)];
		if (unique.length === 0) throw new ShareInputError("Choose at least one brand");
		const owners = await store.brandOrganizations(unique);
		if (unique.some((id) => owners.get(id) !== organizationId)) throw new ShareInputError(BRANDS_UNAVAILABLE);
		return unique;
	}

	async function requireClient(clientId: string, organizationId: string): Promise<ClientRecord> {
		const client = await store.findClientInOrganization(clientId, organizationId);
		if (!client) throw new ShareNotFoundError();
		return client;
	}

	return {
		/**
		 * Null for every way a token can fail, so a caller cannot tell a wrong token
		 * from a revoked, expired or empty one. Run on every protected request:
		 * expiry and revocation are read from the row each time, never remembered.
		 */
		async resolveAccess(token: unknown, options?: { organizationId?: string }): Promise<ShareAccess | null> {
			if (!isWellFormedShareToken(token)) return null;

			const client = await store.findClientByTokenHash(hashShareToken(token));
			if (!client) return null;

			const at = now();
			if (linkStatus(client, at) !== "active") return null;
			if (options?.organizationId && client.organizationId !== options.organizationId) return null;

			const brandIds = await store.assignedBrandIds(client.id, client.organizationId);
			if (brandIds.length === 0) return null;

			// Bookkeeping must never be the reason a valid link is refused.
			await store.touchLastUsed(client.id, at, new Date(at.getTime() - LAST_USED_GRANULARITY_MS)).catch(() => {});

			return {
				clientId: client.id,
				clientName: client.name,
				organizationId: client.organizationId,
				expiresAt: client.expiresAt,
				brandIds,
			};
		},

		/** Newest first. Carries no token and no hash: a stored hash cannot be turned back into a link. */
		async listLinks(organizationId: string): Promise<ClientLink[]> {
			const at = now();
			const rows = await store.listClientsInOrganization(organizationId);
			return rows
				.map(({ client, brandIds }) => ({
					id: client.id,
					name: client.name,
					brandIds,
					status: linkStatus(client, at),
					createdAt: client.createdAt,
					expiresAt: client.expiresAt,
					revokedAt: client.revokedAt,
					lastUsedAt: client.lastUsedAt,
				}))
				.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.name.localeCompare(b.name));
		},

		async listShareableBrands(organizationId: string): Promise<{ id: string; name: string }[]> {
			const rows = await store.brandsInOrganization(organizationId);
			return rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
		},

		async createLink(input: {
			organizationId: string;
			name: string;
			brandIds: string[];
			expiry?: ExpiryOption;
		}): Promise<IssuedLink> {
			const name = cleanName(input.name);
			const brandIds = await cleanBrandIds(input.brandIds, input.organizationId);
			const createdAt = now();
			const expiresAt = resolveExpiry(input.expiry ?? DEFAULT_EXPIRY, createdAt);

			const token = generateShareToken();
			const clientId = randomUUID();
			await store.insertClient(
				{
					id: clientId,
					organizationId: input.organizationId,
					name,
					tokenHash: hashShareToken(token),
					createdAt,
					expiresAt,
					revokedAt: null,
					lastUsedAt: null,
				},
				brandIds,
			);
			return { clientId, token, expiresAt };
		},

		/** A new secret replaces the old one in the same write, so the old link stops working at once. Also the way to revive a revoked or expired link. */
		async regenerateLink(input: {
			organizationId: string;
			clientId: string;
			expiry?: ExpiryOption;
		}): Promise<IssuedLink> {
			const client = await requireClient(input.clientId, input.organizationId);
			const brandIds = await store.assignedBrandIds(client.id, client.organizationId);
			if (brandIds.length === 0) throw new ShareInputError("Choose at least one brand before sharing");

			const expiresAt = resolveExpiry(input.expiry ?? DEFAULT_EXPIRY, now());
			const token = generateShareToken();
			await store.updateClient(client.id, {
				tokenHash: hashShareToken(token),
				expiresAt,
				revokedAt: null,
				lastUsedAt: null,
			});
			return { clientId: client.id, token, expiresAt };
		},

		/** Repeating it keeps the original revocation time. */
		async revokeLink(input: { organizationId: string; clientId: string }): Promise<void> {
			const client = await requireClient(input.clientId, input.organizationId);
			if (client.revokedAt) return;
			await store.updateClient(client.id, { revokedAt: now() });
		},

		/**
		 * Only a link that still works can be extended. A revoked or expired link has
		 * to be regenerated, so a secret that may already have been shared around is
		 * never quietly brought back to life.
		 */
		async updateExpiry(input: {
			organizationId: string;
			clientId: string;
			expiry: ExpiryOption;
		}): Promise<{ expiresAt: Date | null }> {
			const client = await requireClient(input.clientId, input.organizationId);
			const at = now();
			if (linkStatus(client, at) !== "active") {
				throw new ShareInputError("This link is no longer active. Regenerate it to share it again.");
			}

			const expiresAt = resolveExpiry(input.expiry, at);
			await store.updateClient(client.id, { expiresAt });
			return { expiresAt };
		},

		/** Replaces the client's brands. */
		async setBrands(input: { organizationId: string; clientId: string; brandIds: string[] }): Promise<void> {
			const client = await requireClient(input.clientId, input.organizationId);
			const brandIds = await cleanBrandIds(input.brandIds, client.organizationId);
			await store.replaceBrands(client.id, brandIds);
		},
	};
}

export type ShareService = ReturnType<typeof createShareService>;

/** A brand outside the client's assignment reads exactly as one that does not exist. */
export function requireAssignedBrand(access: ShareAccess, brandId: string): void {
	if (!access.brandIds.includes(brandId)) throw new ShareNotFoundError();
}
