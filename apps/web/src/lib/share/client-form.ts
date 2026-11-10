/**
 * What the Clients form accepts, checked with the same rules the server applies,
 * so a mistake is shown beside the field instead of arriving as a failed request.
 * The server still checks everything again; this is only the earlier message.
 */
import { ShareInputError } from "./errors";
import { EXPIRY_PRESET_DAYS, type ExpiryOption, resolveExpiry } from "./expiry";

export const CLIENT_NAME_MAX_LENGTH = 100;

export type ExpiryChoice = `${(typeof EXPIRY_PRESET_DAYS)[number]}` | "custom" | "never";

export const DEFAULT_EXPIRY_CHOICE: ExpiryChoice = "30";

export const EXPIRY_CHOICES: readonly { value: ExpiryChoice; label: string }[] = [
	...EXPIRY_PRESET_DAYS.map((days) => ({ value: `${days}` as ExpiryChoice, label: `${days} days` })),
	{ value: "custom", label: "Custom date" },
	{ value: "never", label: "Never expires" },
];

export function expiryFromChoice(choice: ExpiryChoice, customDate: string): ExpiryOption {
	if (choice === "never") return { kind: "never" };
	if (choice === "custom") return { kind: "date", date: customDate.trim() };
	return { kind: "days", days: Number(choice) as (typeof EXPIRY_PRESET_DAYS)[number] };
}

export type ExpiryCheck = { ok: true; expiry: ExpiryOption } | { ok: false; error: string };

export function checkExpiry(choice: ExpiryChoice, customDate: string, now: Date = new Date()): ExpiryCheck {
	const expiry = expiryFromChoice(choice, customDate);
	try {
		resolveExpiry(expiry, now);
		return { ok: true, expiry };
	} catch (error) {
		if (error instanceof ShareInputError) return { ok: false, error: error.message };
		throw error;
	}
}

export interface ClientFormValues {
	name: string;
	brandIds: string[];
	expiryChoice: ExpiryChoice;
	customDate: string;
}

export interface ClientFormErrors {
	name?: string;
	brands?: string;
	expiry?: string;
}

export type ClientFormCheck =
	| { ok: true; data: { name: string; brandIds: string[]; expiry: ExpiryOption } }
	| { ok: false; errors: ClientFormErrors };

export function validateClientForm(values: ClientFormValues, now: Date = new Date()): ClientFormCheck {
	const errors: ClientFormErrors = {};

	const name = values.name.trim();
	if (name.length === 0) errors.name = "Enter a client name";
	else if (name.length > CLIENT_NAME_MAX_LENGTH) {
		errors.name = `Keep the client name under ${CLIENT_NAME_MAX_LENGTH} characters`;
	}

	if (values.brandIds.length === 0) errors.brands = "Choose at least one brand";

	const expiry = checkExpiry(values.expiryChoice, values.customDate, now);
	if (!expiry.ok) errors.expiry = expiry.error;

	if (Object.keys(errors).length > 0 || !expiry.ok) return { ok: false, errors };
	return { ok: true, data: { name, brandIds: [...new Set(values.brandIds)], expiry: expiry.expiry } };
}
