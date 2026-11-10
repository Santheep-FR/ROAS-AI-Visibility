import { describe, expect, it } from "vitest";
import { generateShareToken, hashShareToken, isWellFormedShareToken } from "../token";

describe("share tokens", () => {
	it("are 256 bits of base64url, and never repeat", () => {
		const tokens = new Set(Array.from({ length: 2000 }, () => generateShareToken()));

		expect(tokens.size).toBe(2000);
		for (const token of tokens) {
			expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
			expect(Buffer.from(token, "base64url")).toHaveLength(32);
		}
	});

	it("are kept as a lowercase hex SHA-256 digest, never as themselves", () => {
		// The published SHA-256 test vector for "abc".
		expect(hashShareToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

		const token = generateShareToken();
		const hash = hashShareToken(token);
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(hash).not.toContain(token);
		expect(hashShareToken(token)).toBe(hash);
		expect(hashShareToken(generateShareToken())).not.toBe(hash);
	});

	it("tells a plausible token from input that cannot be one", () => {
		expect(isWellFormedShareToken(generateShareToken())).toBe(true);
		for (const input of [
			"",
			"short",
			`${generateShareToken()}x`,
			`${"a".repeat(43)}=`,
			"!".repeat(43),
			null,
			undefined,
			42,
		]) {
			expect(isWellFormedShareToken(input)).toBe(false);
		}
	});
});
