/** Production HTTP examples for instance admins. This deployment's own origin stays on the customer API page. */
export const PRODUCTION_API_BASE_URL = "https://visibility.roas.in/api/v1";

export const PRODUCTION_API_EXAMPLES = [
	{
		title: "Read the Calling Key",
		description: "Returns the key summary. It does not start a collection run.",
		code: `curl "${PRODUCTION_API_BASE_URL}/me" \\\n  -H "Authorization: Bearer elmo_YOUR_API_KEY"`,
	},
	{
		title: "List Brands",
		description: "Returns the brands this organization key can reach.",
		code: `curl "${PRODUCTION_API_BASE_URL}/brands" \\\n  -H "Authorization: Bearer elmo_YOUR_API_KEY"`,
	},
] as const;
