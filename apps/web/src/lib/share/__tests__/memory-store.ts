import type { ClientRecord, ShareStore } from "../service";

/** Holds rows the way the tables do: brands know their organization, and a client's brands are a separate list. */
export function createMemoryStore(brandOrganizations: Record<string, string>, brandNames: Record<string, string> = {}) {
	const clients = new Map<string, ClientRecord>();
	const assignments = new Map<string, Set<string>>();
	let failTouch = false;

	const store: ShareStore = {
		async findClientByTokenHash(tokenHash) {
			return [...clients.values()].find((client) => client.tokenHash === tokenHash) ?? null;
		},
		async findClientInOrganization(clientId, organizationId) {
			const client = clients.get(clientId);
			return client && client.organizationId === organizationId ? client : null;
		},
		async brandOrganizations(brandIds) {
			return new Map(
				brandIds.flatMap((id) => (id in brandOrganizations ? [[id, brandOrganizations[id]] as const] : [])),
			);
		},
		async assignedBrandIds(clientId, organizationId) {
			return [...(assignments.get(clientId) ?? [])].filter((id) => brandOrganizations[id] === organizationId);
		},
		async insertClient(client, brandIds) {
			clients.set(client.id, { ...client });
			assignments.set(client.id, new Set(brandIds));
		},
		async updateClient(clientId, patch) {
			const client = clients.get(clientId);
			if (client) clients.set(clientId, { ...client, ...patch });
		},
		async replaceBrands(clientId, brandIds) {
			assignments.set(clientId, new Set(brandIds));
		},
		async listClientsInOrganization(organizationId) {
			return [...clients.values()]
				.filter((client) => client.organizationId === organizationId)
				.map((client) => ({
					client: { ...client },
					brandIds: [...(assignments.get(client.id) ?? [])].filter((id) => brandOrganizations[id] === organizationId),
				}));
		},
		async brandsInOrganization(organizationId) {
			return Object.entries(brandOrganizations)
				.filter(([, owner]) => owner === organizationId)
				.map(([id]) => ({ id, name: brandNames[id] ?? id }));
		},
		async touchLastUsed(clientId, at, staleBefore) {
			if (failTouch) throw new Error("bookkeeping unavailable");
			const client = clients.get(clientId);
			if (client && (client.lastUsedAt === null || client.lastUsedAt < staleBefore)) {
				clients.set(clientId, { ...client, lastUsedAt: at });
			}
		},
	};

	return {
		store,
		client: (id: string) => clients.get(id),
		/** Writes an assignment the service itself would refuse, as a stray row would. */
		forceAssignment: (clientId: string, brandId: string) => {
			assignments.set(clientId, new Set([...(assignments.get(clientId) ?? []), brandId]));
		},
		failLastUsedWrites: () => {
			failTouch = true;
		},
		rowCount: () => clients.size,
	};
}
