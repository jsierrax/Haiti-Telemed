import { describe, expect, it } from "vitest";
import { hrefOf, routeOf } from "./router";

describe("routes", () => {
  it("reads each party's page from the hash", () => {
    expect(routeOf("")).toBe("home");
    expect(routeOf("#/")).toBe("home");
    expect(routeOf("#/clinic")).toBe("clinic");
    expect(routeOf("#/researcher/")).toBe("researcher");
    expect(routeOf("#public")).toBe("public");
  });

  it("gives 'not found' for an unknown page, and doesn't treat #/home as a page", () => {
    expect(routeOf("#/nope")).toBe("notfound");
    expect(routeOf("#/home")).toBe("notfound");
    expect(routeOf("#/clinic/extra")).toBe("notfound");
  });

  it("builds links that read back to the same page", () => {
    for (const route of [
      "home",
      "demo",
      "admin",
      "clinic",
      "patient",
      "researcher",
      "public",
    ] as const) {
      expect(routeOf(hrefOf(route))).toBe(route);
    }
  });
});
