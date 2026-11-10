import { z } from "zod";
import { ShareInputError } from "./errors";

export const EXPIRY_PRESET_DAYS = [7, 15, 30, 60, 90] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export const expirySchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("days"),
		days: z.union([z.literal(7), z.literal(15), z.literal(30), z.literal(60), z.literal(90)]),
	}),
	z.object({ kind: z.literal("date"), date: z.string().max(40) }),
	z.object({ kind: z.literal("never") }),
]);

export type ExpiryOption = z.infer<typeof expirySchema>;

export const DEFAULT_EXPIRY: ExpiryOption = { kind: "days", days: 30 };

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Everything is UTC. A preset is that many 24-hour days from `now`. A bare
 * `YYYY-MM-DD` runs to the last millisecond of that UTC day, so "expires on the
 * 5th" means the link still works all through the 5th. A full timestamp must
 * carry an offset, so it names one instant whatever the server's zone.
 */
function parseCustomDate(value: string): Date {
	const invalid = new ShareInputError("Enter a valid expiry date");

	const dateOnly = DATE_ONLY.exec(value);
	if (dateOnly) {
		const date = new Date(`${value}T23:59:59.999Z`);
		const [, year, month, day] = dateOnly;
		// Date rolls 2026-02-31 over to March; a date that moved was never real.
		const roundTrips =
			date.getUTCFullYear() === Number(year) &&
			date.getUTCMonth() + 1 === Number(month) &&
			date.getUTCDate() === Number(day);
		if (Number.isNaN(date.getTime()) || !roundTrips) throw invalid;
		return date;
	}

	if (INSTANT.test(value)) {
		const date = new Date(value);
		if (!Number.isNaN(date.getTime())) return date;
	}
	throw invalid;
}

/** Null is a link that never expires. */
export function resolveExpiry(option: ExpiryOption | undefined, now: Date): Date | null {
	const chosen = option ?? DEFAULT_EXPIRY;

	if (chosen.kind === "never") return null;

	if (chosen.kind === "days") {
		if (!EXPIRY_PRESET_DAYS.includes(chosen.days)) throw new ShareInputError("Choose a supported expiry");
		return new Date(now.getTime() + chosen.days * DAY_MS);
	}

	const date = parseCustomDate(chosen.date);
	if (date.getTime() <= now.getTime()) throw new ShareInputError("The expiry date must be in the future");
	return date;
}
