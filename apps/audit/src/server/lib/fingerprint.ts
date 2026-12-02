import { sha256Hex } from "./crypto";

export function buildSubmissionFingerprint(input: {
	contactEmailNormalized: string;
	brandName: string;
	websiteHost: string;
	competitors: { name: string; websiteHost: string }[];
	prompts: string[];
}): string {
	const canonical = {
		contactEmail: input.contactEmailNormalized,
		brandName: input.brandName.trim().toLowerCase(),
		websiteHost: input.websiteHost,
		competitors: input.competitors
			.map((competitor) => ({ name: competitor.name.trim().toLowerCase(), host: competitor.websiteHost }))
			.sort((a, b) => `${a.name}|${a.host}`.localeCompare(`${b.name}|${b.host}`)),
		prompts: input.prompts.map((prompt) => prompt.trim().toLowerCase()).sort(),
	};

	return sha256Hex(JSON.stringify(canonical));
}

export function utcDateBucket(date: Date): string {
	return date.toISOString().slice(0, 10);
}
