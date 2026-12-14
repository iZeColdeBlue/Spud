// Docs on a fake canvas (handoff 05 §6, §7): New doc, Add to documentation, Edit details, and what ends up in the Markdown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDoc } from "../src/build";
import { freeSpot } from "../src/companion/geometry";
import { DEFAULT_COMPANION_PREFS, EMPTY_DETAILS, type CompanionCmd, type CompanionState, type NewDoc } from "../src/messages";
import { Node, fakeFigma } from "./helpers/fakeFigma";

let f: ReturnType<typeof fakeFigma>;
let co: typeof import("../src/extract/companionHost");
let host: (typeof import("../src/extract/figmaHost"))["host"];
let state: CompanionState;

beforeEach(async () => {
  f = fakeFigma();
  vi.resetModules();
  vi.stubGlobal("figma", f.figma);
  co = await import("../src/extract/companionHost");
  ({ host } = await import("../src/extract/figmaHost"));
  co.onState((s) => (state = s));
  await co.load("file");
  await co.start((e) => { throw e; }, () => {});
});
afterEach(() => vi.unstubAllGlobals());

const run = (c: CompanionCmd) => co.run(c);
const newDoc = (d: Partial<NewDoc> = {}) => host.newDoc({ ...EMPTY_DETAILS, title: "Doc", sections: ["table", "screen", "notes"], add: [], ...d }, []);
const docNode = (id: string) => f.figma.root.all().find((n: Node) => n.data["fds.docId"] === id)!;
const secs = (id: string) => docNode(id).children.filter((n: Node) => n.data["fds.docSection"]).map((n: Node) => JSON.parse(n.data["fds.docSection"]).type);
const markdown = async (id: string) =>
  (await buildDoc({ snapshot: await host.snapshot(docNode(id).id), docId: id, relPath: "x.md", docsFolder: "docs", exportPng: async () => new Uint8Array([1]) })).markdown.split("-->\n")[1].replace(/\(assets[^)]*\)/g, "()");
function screen(name: string, w: number, h: number, x = 0) {
  const n = new Node("FRAME", name);
  Object.assign(n, { width: w, height: h, x });
  const b = new Node("FRAME", "Button");
  n.appendChild(b);
  f.page.appendChild(n);
  return { n, b };
}
async function annotate(n: Node, text: string) {
  f.page.selection = [n];
  return run({ type: "annotate", note: { title: "T", text, colour: "Cyan" } });
}

describe("doc list", () => {
  it("is refreshed when a doc is deleted on the canvas or comes back with undo, not for other objects", async () => {
    const node = docNode(await newDoc());
    const { n: other } = screen("Payment", 375, 800);
    let docs = await host.listDocs();
    let calls = 0;
    host.onDocsChange(() => docs, () => void calls++);
    const changed = (type: string) => f.on.documentchange({ documentChanges: [{ type }] });
    other.remove();
    await changed("DELETE");
    expect(calls).toBe(0);
    node.remove();
    await changed("DELETE");
    expect(calls).toBe(1);
    docs = await host.listDocs();
    expect(docs).toEqual([]);
    node.removed = false;
    f.page.appendChild(node); // undo
    await changed("CREATE");
    expect(calls).toBe(2);
  });
});

describe("Add to documentation", () => {
  it("copies a frame with its annotations into the empty Screen section; the original stays; a second time adds a second copy", async () => {
    const { n, b } = screen("Payment", 375, 800);
    await annotate(b, "one");
    const id = await newDoc();
    expect(await markdown(id)).toBe("\n# Doc\n");
    expect((await run({ type: "addToDoc", docId: id, ids: [n.id] })).text).toBe("Added to Doc");
    expect(secs(id)).toEqual(["table", "screen", "notes"]);
    expect(await markdown(id)).toBe("\n# Doc\n\n## Payment\n\n![Doc screen 1]()\n\n1. **T**: one\n");
    expect([n.removed, state.canvas.length]).toEqual([false, 1]); // the copy isn't a second entry in the Notes tab
    await run({ type: "addToDoc", docId: id, ids: [n.id] });
    expect(secs(id)).toEqual(["table", "screen", "screen", "notes"]);
    // deleting the original annotation leaves the docs alone
    await run({ type: "deleteNotes", ids: [state.canvas[0].id] });
    expect((await markdown(id)).match(/\*\*T\*\*: one/g)).toHaveLength(2);
    expect((await host.listDocs())[0].counts).toEqual({ sections: 4, screens: 2, notes: 2 });
  });
  it("several frames: one Screen section each, in canvas order; wide ones are scaled and get their annotations below", async () => {
    const wide = screen("Wide", 2000, 900, 1000).n;
    const tall = screen("Tall", 375, 800).n;
    const id = await newDoc({ sections: [] });
    await run({ type: "addToDoc", docId: id, ids: [wide.id, tall.id] });
    expect(await markdown(id)).toMatch(/## Tall[^]*## Wide/);
    const areas = docNode(id).all().filter((x: Node) => x.data["fds.docRole"] === "annotations");
    expect(areas.map((a: Node) => a.layoutMode)).toEqual(["VERTICAL", "HORIZONTAL"]);
    expect(Math.max(...docNode(id).all().filter((x: Node) => x.name === "Wide").map((x: Node) => x.width))).toBeCloseTo(1072);
    expect(wide.width).toBe(2000);
    // C4: the setting also lays out the screens already in docs
    await run({ type: "options", options: { numbering: "frame", routing: "around", layout: "beside" } });
    expect(areas.map((a: Node) => a.layoutMode)).toEqual(["VERTICAL", "VERTICAL"]);
    await run({ type: "options", options: { numbering: "frame", routing: "around", layout: "below" } });
    expect(areas.map((a: Node) => a.layoutMode)).toEqual(["HORIZONTAL", "HORIZONTAL"]);
  });
  it("a note goes into the Notes section as a copy, an annotation brings its frame", async () => {
    const { b } = screen("Payment", 375, 800);
    await annotate(b, "one");
    const marker = f.page.selection[0] && f.page.children.find((n: Node) => n.name.startsWith("Annotation"))!;
    await run({ type: "place", note: { title: "", text: "plain", colour: "Yellow" } });
    const card = f.page.selection[0];
    const id = await newDoc({ sections: [] });
    await run({ type: "addToDoc", docId: id, ids: [card.id, marker.id] });
    expect(await markdown(id)).toBe("\n# Doc\n\n## Payment\n\n![Doc screen 1]()\n\n1. **T**: one\n\n## Notes\n\n- **Note 01**: plain\n");
    expect([card.parent, state.canvas.length]).toEqual([f.page, 2]);
  });
  it("into a marked frame without auto layout: below its content, and the frame grows", async () => {
    const { n: doc } = screen("Marked", 600, 400);
    f.page.selection = [doc];
    const { docId } = await host.markSelection([]);
    expect(host.selection()).toMatchObject({ ids: [], markable: false });
    await run({ type: "addToDoc", docId, ids: [screen("S", 375, 800, 2000).n.id] });
    expect(doc.children[1].y).toBe(148);
    expect(doc.width).toBeGreaterThan(1072);
    await expect(run({ type: "addToDoc", docId, ids: [doc.children[0].id] })).rejects.toThrow("already in a doc");
  });
  it("a section becomes a frame; a doc or note lying in it doesn't come along", async () => {
    const s = new Node("SECTION", "Sec");
    Object.assign(s, { width: 900, height: 500 });
    f.page.appendChild(s);
    const inner = screen("Inner", 100, 100).n;
    s.appendChild(inner);
    await run({ type: "place", note: { title: "", text: "lying there", colour: "Yellow" } });
    s.appendChild(f.page.selection[0]);
    f.page.selection = [inner];
    await host.markSelection([]);
    const id = await newDoc({ sections: [] });
    await run({ type: "addToDoc", docId: id, ids: [s.id] });
    expect(docNode(id).all().filter((x: Node) => x.type === "SECTION" || x.data.companion)).toEqual([]);
    expect([(await host.listDocs()).length, state.canvas.length]).toEqual([2, 1]);
  });
});

describe("Flows in docs (round 3: E2, E3, E5, F13)", () => {
  it("a connected screen brings its whole flow, screens and arrows only; annotated screens also get a Screen section", async () => {
    const id = await newDoc({ sections: ["screen", "flow"] });
    const cart = screen("Cart", 375, 800, 2000);
    const pay = screen("Pay", 375, 800, 2600);
    const done = screen("Done", 375, 800, 3200);
    screen("Alone", 375, 800, 3800);
    f.page.selection = [cart.b]; // an object on the screen has the arrow: the screen counts as connected
    await run({ type: "pick", mode: { type: "arrow", id: cart.b.id } });
    f.page.selection = [pay.n];
    await co.selectionChanged();
    f.page.selection = [done.n];
    await run({ type: "pick", mode: { type: "arrow", id: done.n.id } });
    f.page.selection = [pay.n];
    await co.selectionChanged(); // Done → Pay: the order follows the arrows, not the canvas
    await annotate(pay.n, "pay here");
    await run({ type: "addToDoc", docId: id, ids: [done.n.id] });
    const row = docNode(id).all().find((n: Node) => n.data["fds.docRole"] === "flow")!;
    expect(row.children.filter((n: Node) => !n.name.startsWith("_")).map((n: Node) => n.name)).toEqual(["Cart", "Done", "Pay"]);
    expect(row.all().some((n: Node) => n.data.companion)).toBe(false); // no annotations in the flow
    const arrows = f.page.all().filter((n: Node) => n.data.companion && JSON.parse(n.data.companion).type === "arrow").map((n: Node) => JSON.parse(n.data.companion));
    expect(arrows.filter((a: { fromId: string }) => row.all().some((n: Node) => n.id === a.fromId)).length).toBe(2); // drawn again between the copies
    expect(secs(id)).toEqual(["screen", "flow"]); // Pay is annotated: its Screen section fills the empty one
    expect(await markdown(id)).toBe("\n# Doc\n\n## Pay\n\n![Doc screen 1]()\n\n1. **T**: pay here\n\n## Flow\n\n![Cart → Done → Pay]()\n");
  });
});

describe("Copy annotated screens into the doc", () => {
  beforeEach(() => run({ type: "prefs", prefs: { ...DEFAULT_COMPANION_PREFS, copyAnnotated: true } }));
  it("one copy per screen that collects the annotations; without a doc main is asked to make one (F1); nothing inside one", async () => {
    const { n, b } = screen("Payment", 375, 800);
    const r = await annotate(b, "before");
    expect([r.docs, r.makeDoc?.title]).toEqual([undefined, "Page 1"]);
    const id = await newDoc({ sections: [] });
    await annotate(b, "one");
    await annotate(n, "two");
    expect(secs(id)).toEqual(["screen"]);
    expect(await markdown(id)).toContain("1. **T**: before\n2. **T**: one\n3. **T**: two");
    const copied = docNode(id).all().find((x: Node) => x.name === "Button")!;
    await annotate(copied, "in the doc");
    expect(secs(id)).toEqual(["screen"]);
  });
  it("several docs on the page: asks once", async () => {
    const { b } = screen("Payment", 375, 800);
    const [a] = [await newDoc({ sections: [] }), await newDoc({ sections: [] })];
    const { pickDocFor } = await annotate(b, "one");
    await run({ type: "copyAnnotated", docId: a, id: pickDocFor!.id });
    expect((await annotate(b, "two")).pickDocFor).toBeUndefined();
    expect(await markdown(a)).toContain("2. **T**: two");
  });
});

describe("Additional information", () => {
  it("items become Text sections; Edit details changes, adds and removes them, and leaves the rest alone", async () => {
    const id = await newDoc({ sections: ["text"], info: [{ title: "Why", text: "because" }, { title: "", text: "loose" }, { title: "Later", text: "" }] });
    expect(await markdown(id)).toBe("\n# Doc\n\n## Why\n\nbecause\n\nloose\n");
    const { info } = (await host.listDocs())[0].details;
    expect(info.map((i) => [i.title, i.text])).toEqual([["Why", "because"], ["", "loose"], ["Later", ""]]);
    await host.saveDetails(id, "Doc", { ...EMPTY_DETAILS, info: [{ ...info[0], text: "new" }, { title: "More", text: "x" }] }, [info[1].id!], []);
    expect(await markdown(id)).toBe("\n# Doc\n\n## Why\n\nnew\n\n## More\n\nx\n");
    expect((await host.listDocs())[0].details.info.map((i) => i.title)).toEqual(["Why", "Later", "More"]);
  });
  it("a marked frame keeps its old What / Why answers", async () => {
    const { n } = screen("Marked", 600, 400);
    f.page.selection = [n];
    await host.markSelection([]);
    n.data["fds.docDetails"] = JSON.stringify({ description: "", issues: [], what: "w", why: "" });
    expect((await host.listDocs())[0].details.info).toMatchObject([{ title: "What are we changing?", text: "w" }]);
  });
});

it("freeSpot fills a row, then goes down", () => {
  const size = { width: 400, height: 100 };
  const one = { x: 24, y: 24, ...size };
  const two = { x: 448, y: 24, ...size };
  expect(freeSpot(size, 1072, [])).toEqual({ x: 24, y: 24 });
  expect(freeSpot(size, 1072, [one])).toEqual({ x: 448, y: 24 });
  expect(freeSpot(size, 1072, [one, two])).toEqual({ x: 24, y: 168 });
});
