import { findCountry } from "../../lib/countries";

export type NormalizedCountry = {
	text: string;
	code: string;
};

export function normalizeCountry(value: string): NormalizedCountry | null {
	const country = findCountry(value);
	return country ? { text: country.name, code: country.code } : null;
}
