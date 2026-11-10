import { createHash, randomBytes } from "node:crypto";

const TOKEN_BYTES = 32;

/** 32 bytes in base64url, unpadded. */
const WELL_FORMED_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The raw secret goes to the administrator once and into the client's link; only its hash is kept. */
export function generateShareToken(): string {
	return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** Lowercase hex SHA-256, the form `client.token_hash` is constrained to. */
export function hashShareToken(token: string): string {
	return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A shape check that spares the database a lookup for input that cannot be a token. */
export function isWellFormedShareToken(token: unknown): token is string {
	return typeof token === "string" && WELL_FORMED_TOKEN.test(token);
}
