import { describe, expect, it } from "vitest";
import { hubsOf, labelText, namedHubs } from "@/lib/client/graphLabels";

const dot = (id: string, degree: number, x: number, y: number, title = id) => ({ id, title, degree, x, y, r: 5 });
const measure = (text: string) => text.length * 7;
const size = { w: 1000, h: 600 };
const all = { x: 0, y: 0, k: 1 };

describe("names on a zoomed-out graph", () => {
  it("go to well-connected pages, most connected first", () => {
    const hubs = hubsOf([dot("leaf", 1, 0, 0), dot("mid", 5, 0, 0), dot("big", 40, 0, 0), dot("pair", 2, 0, 0)]);
    expect(hubs.map((n) => n.id)).toEqual(["big", "mid"]);
    expect(hubsOf(Array.from({ length: 500 }, (_, i) => dot(`n${i}`, 3 + i, 0, 0)))).toHaveLength(40);
  });

  it("never touch each other: the better connected page keeps its name", () => {
    const hubs = hubsOf([dot("Close neighbour", 8, 20, 4), dot("The main one", 30, 0, 0), dot("Far away", 4, 300, 200)]);
    expect([...namedHubs(hubs, all, size, measure)]).toEqual(["The main one", "Far away"]);
    // Zoomed in, there's room for both.
    expect(namedHubs(hubs, { ...all, k: 8 }, { w: 9000, h: 9000 }, measure).size).toBe(3);
  });

  it("skip pages outside the view or without a place yet", () => {
    const hubs = [dot("Off screen", 9, 5000, 0), { ...dot("Unplaced", 9, 0, 0), x: undefined }, dot("Seen", 9, 0, 0)];
    expect([...namedHubs(hubs, all, size, measure)]).toEqual(["Seen"]);
  });

  it("shorten long titles and name untitled ones", () => {
    expect(labelText("x".repeat(60))).toBe(`${"x".repeat(38)}…`);
    expect(labelText("")).toBe("Untitled");
  });
});
