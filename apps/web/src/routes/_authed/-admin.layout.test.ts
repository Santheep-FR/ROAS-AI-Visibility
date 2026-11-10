import { describe, expect, it } from "vitest";
import { Route } from "./admin.tsx";

describe("admin routes", () => {
	it("returns 404 when the viewer is not an instance admin", () => {
		const beforeLoad = Route.options.beforeLoad;
		expect(beforeLoad).toBeTypeOf("function");
		expect(() => beforeLoad?.({ context: { isAdmin: false } } as never)).toThrow();
	});

	it("allows an instance admin through", () => {
		expect(Route.options.beforeLoad?.({ context: { isAdmin: true } } as never)).toBeUndefined();
	});
});
