import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getAccessTokenPepper } from "../config/env";

export function sha256Hex(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sha256Key(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export function generatePublicId(): string {
	return randomBytes(16).toString("base64url");
}

export function generateAccessToken(): string {
	return randomBytes(32).toString("base64url");
}

export function generateWorkerToken(): string {
	return randomBytes(16).toString("base64url");
}

export function hashAccessToken(token: string): string {
	return createHash("sha256").update(getAccessTokenPepper()).update(":", "utf8").update(token, "utf8").digest("hex");
}

export function safeEqualSecrets(a: string, b: string): boolean {
	const aDigest = createHash("sha256").update(a, "utf8").digest();
	const bDigest = createHash("sha256").update(b, "utf8").digest();
	return timingSafeEqual(aDigest, bDigest);
}
