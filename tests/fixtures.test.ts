import { describe, expect, it } from "vitest";
import { canonicalJson, delayFor, fixtureKey, parseDelays } from "@/lib/fixtures";

describe("fixture keys", () => {
  it("ignores query order and JSON key order", () => {
    const a = fixtureKey("post", "/rental/cars?b=2&a=1", JSON.stringify({ x: 1, y: { q: 1, p: 2 } }));
    const b = fixtureKey("POST", "/rental/cars?a=1&b=2", JSON.stringify({ y: { p: 2, q: 1 }, x: 1 }));
    expect(a).toEqual(b);
    expect(a.file).toMatch(/^post-rental-cars-[0-9a-f]{12}\.json$/);
  });

  it("separates different requests and drops ignored params", () => {
    const base = fixtureKey("GET", "/rental/cars?station=TLV");
    expect(fixtureKey("GET", "/rental/cars?station=HFA").file).not.toBe(base.file);
    expect(fixtureKey("POST", "/rental/cars?station=TLV").file).not.toBe(base.file);
    expect(fixtureKey("GET", "/rental/cars?station=TLV&ts=123", undefined, ["ts"]).file).toBe(base.file);
    const withId = fixtureKey("POST", "/q", JSON.stringify({ a: 1, requestId: "r1" }), ["requestId"]);
    expect(withId).toEqual(fixtureKey("POST", "/q", JSON.stringify({ a: 1, requestId: "r2" }), ["requestId"]));
    expect(fixtureKey("POST", "/q", "not json").key).toBe("POST /q not json");
  });

  it("canonicalises nested values and parses delay rules", () => {
    expect(canonicalJson({ b: [1, { d: 1, c: null }], a: "x" })).toBe('{"a":"x","b":[1,{"c":null,"d":1}]}');
    const rules = parseDelays(["/rental/cars=8000"]);
    expect(delayFor("/rental/cars/123", rules)).toBe(8000);
    expect(delayFor("/stations", rules)).toBe(0);
    expect(() => parseDelays(["oops"])).toThrow();
  });
});
