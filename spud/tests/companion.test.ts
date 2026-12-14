import { describe, expect, it } from "vitest";
import { around, pad2, readingOrder, route, placeCard, follow, CARD_GAP_Y, type Rect } from "../src/companion/geometry";
import { ANNOTATION_COLORS, colorByName, muted } from "../src/companion/colors";
import { nextNumber, nextTitle } from "../src/companion/notes";
import { noteTime } from "../src/ui/logic";

const R = (x: number, y: number, width = 100, height = 100) => ({ x, y, width, height });

describe("Flow route (closest sides)", () => {
  it("B to the right, same row: right side of A to left side of B, straight", () => {
    expect(route(R(0, 0), R(300, 0))).toEqual([{ x: 100, y: 50 }, { x: 300, y: 50 }]);
  });
  it("B to the left: left side of A to right side of B", () => {
    expect(route(R(300, 0), R(0, 0))).toEqual([{ x: 300, y: 50 }, { x: 100, y: 50 }]);
  });
  it("B right and lower: elbow through the middle of the gap", () => {
    expect(route(R(0, 0), R(300, 50))).toEqual([{ x: 100, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 100 }, { x: 300, y: 100 }]);
  });
  it("B below with the larger vertical gap: bottom of A to top of B", () => {
    expect(route(R(0, 0), R(20, 400))).toEqual([{ x: 50, y: 100 }, { x: 50, y: 250 }, { x: 70, y: 250 }, { x: 70, y: 400 }]);
  });
  it("B above: top of A to bottom of B", () => {
    expect(route(R(0, 400), R(0, 0))).toEqual([{ x: 50, y: 400 }, { x: 50, y: 100 }]);
  });
  it("overlapping frames: centre to centre", () => {
    expect(route(R(0, 0), R(50, 50))).toEqual([{ x: 50, y: 50 }, { x: 100, y: 100 }]);
  });
});

describe("annotation cards stack beside the top-level frame", () => {
  it("a new card starts level with its object", () => {
    expect(placeCard(300, 50, [])).toBe(300);
    expect(placeCard(300, 50, [{ y: 0, height: 80 }])).toBe(300); // far enough below
  });
  it("is pushed below every card it would overlap, in order", () => {
    const column = [
      { y: 280, height: 60 },
      { y: 100, height: 80 },
      { y: 360, height: 40 },
    ];
    expect(placeCard(120, 50, column)).toBe(100 + 80 + CARD_GAP_Y); // fits in the gap before 280
    expect(placeCard(120, 100, column)).toBe(360 + 40 + CARD_GAP_Y); // too tall for the gaps
  });
  it("numbers are two digits", () => {
    expect([pad2(1), pad2(12)]).toEqual(["01", "12"]);
  });
});

describe("annotation card follows its object", () => {
  const o = { x: 0, y: 0 };
  it("moves with the object", () => expect(follow(o, { x: 10, y: 5 }, o, o)).toEqual({ x: 10, y: 5 }));
  it("stays when the object did not move", () => expect(follow(o, o, o, { x: 30, y: 0 })).toBeNull());
  it("is not moved twice when it shares a moved parent (section)", () =>
    expect(follow(o, { x: 10, y: 5 }, o, { x: 10, y: 5 })).toBeNull());
});

describe("annotation colours", () => {
  it("seven named colours, dark Grey first (default), unknown names fall back to Grey", () => {
    expect(ANNOTATION_COLORS.map((c) => c.name)).toEqual(["Grey", "Yellow", "Magenta", "Cyan", "Green", "Purple", "Orange"]);
    expect(colorByName("Nope").name).toBe("Grey");
    expect(muted("#2B2F36")).toBe("#BFC1C3");
    expect(colorByName("Purple").on).toBe("#FFFFFF");
  });
});

describe("note time", () => {
  it("formats like the note card: 29.11.2026 - 10:37", () => {
    expect(noteTime(new Date(2026, 10, 29, 10, 37).toISOString(), new Date(2026, 11, 7))).toBe("29.11.2026 - 10:37");
    expect(noteTime(new Date(2026, 11, 7, 9, 5).toISOString(), new Date(2026, 11, 7))).toBe("Today, 09:05");
  });
});

describe("Around frames routing (handoff 05 §5.3)", () => {
  const inside = (p: { x: number; y: number }[], r: ReturnType<typeof R>) =>
    p.slice(1).some((q, i) => Math.max(p[i].x, q.x) > r.x && Math.min(p[i].x, q.x) < r.x + r.width && Math.max(p[i].y, q.y) > r.y && Math.min(p[i].y, q.y) < r.y + r.height);
  it("is the plain elbow when nothing is in the way", () => expect(around(R(0, 0), R(300, 50), [R(0, 500)])).toEqual(route(R(0, 0), R(300, 50))));
  it("goes round a frame in between, at right angles, starting and ending on the two objects", () => {
    const wall = R(200, -200, 100, 500);
    const p = around(R(0, 0), R(400, 0), [wall, R(150, -300, 400, 60)]);
    expect([wall, R(0, 0), R(400, 0)].map((r) => inside(p, r))).toEqual([false, false, false]);
    expect(p.slice(1).every((q, i) => q.x === p[i].x || q.y === p[i].y)).toBe(true);
  });
  it("falls back to the elbow when there is no way round, and copes with a busy page", () => {
    expect(around(R(0, 0), R(400, 0), [R(-500, -500, 2000, 2000)])).toEqual(route(R(0, 0), R(400, 0)));
    const grid = (n: number) => Array.from({ length: n * n }, (_, i) => R((i % n) * 150, Math.floor(i / n) * 150));
    const corners = (g: Rect[]) => around(g[0], g[g.length - 1], g.slice(1, -1));
    expect(grid(8).some((r) => inside(corners(grid(8)), r))).toBe(false);
    expect(corners(grid(20))).toEqual(route(grid(20)[0], grid(20)[399])); // over the limit
  });
});

describe("numbers and default titles (handoff 05 §5.2)", () => {
  it("counts per frame, page or colour", () => {
    const used = [{ number: 1, frame: "a", colour: "Yellow" }, { number: 4, frame: "b", colour: "Cyan" }];
    const at = { frame: "a", colour: "Cyan" };
    expect((["frame", "page", "colour"] as const).map((by) => nextNumber(by, used, at))).toEqual([2, 5, 5]);
    expect(nextNumber("colour", used, { frame: "b", colour: "Green" })).toBe(1);
  });
  it("Note 01, then one above the highest", () => expect([nextTitle([]), nextTitle(["Note 04", "Error copy"])]).toEqual(["Note 01", "Note 05"]));
});

it("readingOrder: rows top to bottom, each left to right, also when tops are slightly off", () => {
  const box = (name: string, x: number, y: number) => ({ name, x, y, width: 100, height: 200 });
  const boxes = [box("D", 300, 400), box("B", 300, 0), box("C", 0, 410), box("A", 0, 20)];
  expect(readingOrder(boxes, (b) => b).map((b) => b.name)).toEqual(["A", "B", "C", "D"]);
});
