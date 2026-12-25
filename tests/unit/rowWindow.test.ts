import { describe, expect, it } from "vitest";
import { rowRuns, windowAt } from "@/lib/client/rowWindow";
import { childrenMap, flatten } from "@/lib/client/tree";

describe("which rows of a long list are drawn", () => {
  it("covers the view with room to spare, and never leaves the list", () => {
    for (const row of [28, 40]) {
      for (let top = -400; top < 1000 * row + 400; top += 137) {
        const w = windowAt(top, 700, row, 1000);
        const firstSeen = Math.max(0, Math.floor(top / row));
        const lastSeen = Math.min(1000, Math.ceil((top + 700) / row));
        if (lastSeen > firstSeen) {
          expect(w.start).toBeLessThanOrEqual(firstSeen);
          expect(w.end).toBeGreaterThanOrEqual(lastSeen);
        }
        expect(w.start).toBeGreaterThanOrEqual(0);
        expect(w.end).toBeLessThanOrEqual(1000);
        expect(w.end - w.start).toBeLessThanOrEqual(Math.ceil(700 / row) + 2 * 12 + 2 * 8 + 1);
      }
    }
  });

  it("moves in steps, so a few pixels of scrolling change nothing", () => {
    expect(windowAt(5000, 700, 28, 1000)).toEqual(windowAt(5010, 700, 28, 1000));
  });

  it("keeps rows in use, wherever they are, without drawing what's between", () => {
    expect(rowRuns(1000, { start: 400, end: 460 }, [3, 430, 900])).toEqual([{ from: 3, to: 4 }, { from: 400, to: 460 }, { from: 900, to: 901 }]);
    // Touching runs join; rows that are gone are skipped.
    expect(rowRuns(1000, { start: 400, end: 460 }, [399, 460, -1, 5000])).toEqual([{ from: 399, to: 461 }]);
    expect(rowRuns(10, { start: 400, end: 460 }, [])).toEqual([]);
  });

  it("knows each page's place among its siblings", () => {
    const page = (id: string, parentId: string | null, rank: string) => ({ _id: id, parentId, rank, title: id, kind: "page" }) as never;
    const flat = flatten(childrenMap([page("a", null, "a"), page("b", null, "b"), page("a1", "a", "a"), page("a2", "a", "b"), page("a3", "a", "c")]), new Set(["a"]));
    expect(flat.map((i) => [i.id, i.position, i.siblings])).toEqual([["a", 1, 2], ["a1", 1, 3], ["a2", 2, 3], ["a3", 3, 3], ["b", 2, 2]]);
  });
});
