import { describe, expect, it } from "vitest";
import { getAccessTokenPepper } from "../config/env";
import { generateAccessToken, generatePublicId, hashAccessToken, sha256Hex } from "./crypto";

describe("audit identifiers and hashes", () => {
	it("generates opaque reference IDs and access tokens", () => {
		const firstReference = generatePublicId();
		const secondReference = generatePublicId();
		const token = generateAccessToken();

		expect(firstReference).not.toBe(secondReference);
		expect(firstReference).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(token).toHaveLength(43);
		expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
	});

	it("hashes access tokens deterministically without returning the raw token", () => {
		const token = generateAccessToken();
		const hash = hashAccessToken(token);

		expect(hash).toHaveLength(64);
		expect(hash).toBe(hashAccessToken(token));
		expect(hash).not.toBe(token);
		expect(hash).toBe(sha256Hex(`${getAccessTokenPepper()}:${token}`));
	});
});
