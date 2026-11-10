import { describe, expect, it } from "vitest";
import { Route } from "./skill";

describe("skill settings", () => {
	it("is not found for customer access", () => {
		const beforeLoad = Route.options.beforeLoad;
		expect(beforeLoad).toBeTypeOf("function");
		expect(() => beforeLoad?.({} as never)).toThrow();
	});
});
