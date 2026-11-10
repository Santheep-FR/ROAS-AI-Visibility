import { db } from "@workspace/lib/db/db";
import { brands, clientBrands, clients } from "@workspace/lib/db/schema";
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { createShareService, type ShareStore } from "@/lib/share/service";

const drizzleShareStore: ShareStore = {
	async findClientByTokenHash(tokenHash) {
		const [row] = await db.select().from(clients).where(eq(clients.tokenHash, tokenHash)).limit(1);
		return row ?? null;
	},

	async findClientInOrganization(clientId, organizationId) {
		const [row] = await db
			.select()
			.from(clients)
			.where(and(eq(clients.id, clientId), eq(clients.organizationId, organizationId)))
			.limit(1);
		return row ?? null;
	},

	async brandOrganizations(brandIds) {
		if (brandIds.length === 0) return new Map();
		const rows = await db
			.select({ id: brands.id, organizationId: brands.organizationId })
			.from(brands)
			.where(inArray(brands.id, brandIds));
		return new Map(rows.map((row) => [row.id, row.organizationId]));
	},

	async assignedBrandIds(clientId, organizationId) {
		const rows = await db
			.select({ id: clientBrands.brandId })
			.from(clientBrands)
			.innerJoin(brands, eq(brands.id, clientBrands.brandId))
			.where(and(eq(clientBrands.clientId, clientId), eq(brands.organizationId, organizationId)));
		return rows.map((row) => row.id);
	},

	async insertClient(client, brandIds) {
		await db.transaction(async (tx) => {
			await tx.insert(clients).values(client);
			await tx.insert(clientBrands).values(brandIds.map((brandId) => ({ clientId: client.id, brandId })));
		});
	},

	async updateClient(clientId, patch) {
		await db.update(clients).set(patch).where(eq(clients.id, clientId));
	},

	async replaceBrands(clientId, brandIds) {
		await db.transaction(async (tx) => {
			await tx.delete(clientBrands).where(eq(clientBrands.clientId, clientId));
			await tx.insert(clientBrands).values(brandIds.map((brandId) => ({ clientId, brandId })));
		});
	},

	async listClientsInOrganization(organizationId) {
		const rows = await db.select().from(clients).where(eq(clients.organizationId, organizationId));
		if (rows.length === 0) return [];

		const assignments = await db
			.select({ clientId: clientBrands.clientId, brandId: clientBrands.brandId })
			.from(clientBrands)
			.innerJoin(brands, eq(brands.id, clientBrands.brandId))
			.where(
				and(
					inArray(
						clientBrands.clientId,
						rows.map((row) => row.id),
					),
					eq(brands.organizationId, organizationId),
				),
			);

		const byClient = new Map<string, string[]>();
		for (const { clientId, brandId } of assignments)
			byClient.set(clientId, [...(byClient.get(clientId) ?? []), brandId]);
		return rows.map((client) => ({ client, brandIds: byClient.get(client.id) ?? [] }));
	},

	async brandsInOrganization(organizationId) {
		return db
			.select({ id: brands.id, name: brands.name })
			.from(brands)
			.where(eq(brands.organizationId, organizationId));
	},

	async touchLastUsed(clientId, at, staleBefore) {
		await db
			.update(clients)
			.set({ lastUsedAt: at })
			.where(and(eq(clients.id, clientId), or(isNull(clients.lastUsedAt), lt(clients.lastUsedAt, staleBefore))));
	},
};

export const shareService = createShareService(drizzleShareStore);
