import { describe, expect, it } from "vitest";
import { InvalidTransitionError } from "../services/errors";
import { assertAllowedTransition, findTransition } from "./rules";

const frozenAudit = {
	hasFrozenConfig: true,
	hasVerifiedPayment: false,
};

describe("free audit lifecycle", () => {
	it("allows a frozen free audit to move directly from draft to queued", () => {
		expect(findTransition("draft", "queued")?.requiresFreeAuthorization).toBe(true);
		expect(() =>
			assertAllowedTransition({
				from: "draft",
				to: "queued",
				actorType: "system",
				...frozenAudit,
				freeAuthorized: true,
			}),
		).not.toThrow();
	});

	it("does not allow the direct queue transition without free authorization", () => {
		expect(() =>
			assertAllowedTransition({
				from: "draft",
				to: "queued",
				actorType: "system",
				...frozenAudit,
			}),
		).toThrow(InvalidTransitionError);
	});
});
