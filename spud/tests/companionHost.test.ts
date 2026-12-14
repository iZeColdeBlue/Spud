// The Companion on a fake canvas (handoff 05): what is drawn, what moves between lists, and that no note gets lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanionCmd, CompanionState } from "../src/messages";
import { Node, fakeFigma, writes } from "./helpers/fakeFigma";

type Host = typeof import("../src/extract/companionHost");
let f: ReturnType<typeof fakeFigma>;
let host: Host;
let state: CompanionState;
let errors: unknown[];

async function open(): Promise<void> {
  vi.resetModules();
  vi.stubGlobal("figma", f.figma);
  errors = [];
  host = await import("../src/extract/companionHost");
  host.onState((s) => (state = s));
  await host.load("file");
  await host.start((e) => errors.push(e), () => {});
  await settle();
}
/** the canvas changed by hand */
async function settle() {
  f.on.documentchange({ documentChanges: [{ type: "DELETE" }] });
  await new Promise((r) => setTimeout(r));
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
  expect(errors).toEqual([]);
}
async function select(...n: Node[]) {
  f.figma.currentPage.selection = n;
  const r = await host.selectionChanged();
  await settle();
  return r;
}
const run = (c: CompanionCmd) => host.run(c);
function frame(name: string, x: number, parent: Node = f.page) {
  const n = new Node("FRAME", name);
  ((n.x = x), parent.appendChild(n));
  return n;
}
const draft = (text: string, title = "", colour = "Yellow") => ({ title, text, colour });
const drawn = (type: string) => f.page.all().filter((n) => n.data.companion && JSON.parse(n.data.companion).type === type);
const layer = (n: Node, name: string) => n.all().find((c) => c.name === name)!;

beforeEach(async () => {
  f = fakeFigma();
  await open();
});
afterEach(() => vi.unstubAllGlobals());

describe("notes", () => {
  it("save → put on canvas → deleted by hand → back in the list → undo", async () => {
    await run({ type: "saveNote", note: draft("a") });
    expect(state.notes.map((n) => n.title)).toEqual(["Note 01"]);
    await run({ type: "place", id: state.notes[0].id });
    expect([state.notes.length, state.canvas.length, state.sel.kind]).toEqual([0, 1, "note"]);
    const card = drawn("note")[0];
    expect(card.name).toBe("Note · 01");
    expect(layer(card, "Number").visible).toBe(false);
    card.parent!.children.splice(card.parent!.children.indexOf(card), 1); // deleted, undoable
    await settle();
    expect([state.notes.map((n) => n.text), state.canvas.length]).toEqual([["a"], 0]);
    f.page.children.push(card);
    await settle();
    expect([state.notes.length, state.canvas.length]).toEqual([0, 1]);
  });
  it("a card deleted while the plugin was closed comes back on the next open; the plugin's Delete is final", async () => {
    await run({ type: "place", note: draft("lost") });
    await run({ type: "place", note: draft("deleted") });
    await run({ type: "deleteNotes", ids: [state.canvas.find((n) => n.text === "deleted")!.id] });
    drawn("note")[0].remove();
    await open();
    expect(state.notes.map((n) => n.text)).toEqual(["lost"]);
  });
  it("a teammate's card deleted by hand doesn't land in my list, but in theirs", async () => {
    await run({ type: "place", note: draft("theirs") });
    const theirs = new Map(f.store);
    f.store.clear();
    await open();
    drawn("note")[0].remove();
    await settle();
    expect(state.notes).toEqual([]);
    f.store.clear();
    theirs.forEach((v, k) => f.store.set(k, v));
    await open();
    expect(state.notes.map((n) => n.text)).toEqual(["theirs"]);
  });
  it("cards of a duplicated file (same file id, other name) don't land in this one's list, nor the other way round", async () => {
    const original = f;
    original.figma.root.name = "Shop";
    await open();
    await run({ type: "place", note: draft("in the original") });
    f = fakeFigma();
    f.figma.root.name = "Shop (Copy)";
    f.figma.clientStorage = original.figma.clientStorage;
    await open();
    expect(state.notes).toEqual([]);
    await run({ type: "place", note: draft("in the copy") });
    f = original;
    await open();
    expect([state.notes, state.canvas.map((n) => n.text)]).toEqual([[], ["in the original"]]);
  });
  it("a renamed file still gives back a card deleted while the plugin was closed", async () => {
    await run({ type: "place", note: draft("lost") });
    drawn("note")[0].remove();
    f.figma.root.name = "New name";
    await open();
    expect(state.notes.map((n) => n.text)).toEqual(["lost"]);
  });
  it("opens with a card selected: nothing reads the whole file before its pages are loaded", async () => {
    await run({ type: "place", note: draft("selected") });
    const { root } = f.figma;
    const find = root.findAllWithCriteria.bind(root);
    let loaded = false;
    root.findAllWithCriteria = (c: any) => {
      if (!loaded) throw new Error("call loadAllPagesAsync first");
      return find(c);
    };
    f.figma.loadAllPagesAsync = async () => void (loaded = true);
    vi.resetModules();
    host = await import("../src/extract/companionHost");
    host.onState((s) => (state = s));
    await host.load("file");
    await host.publish();
    expect(state.sel.kind).toBe("none");
    await host.start((e) => errors.push(e), () => {});
    await settle();
    expect(state.sel.kind).toBe("note");
  });
  it("the list keeps the order it was dragged to (D7), also after reopening", async () => {
    for (const t of ["a", "b", "c"]) await run({ type: "saveNote", note: draft(t) });
    expect(state.notes.map((n) => n.text)).toEqual(["c", "b", "a"]); // newest first
    await run({ type: "reorder", ids: ["a", "c", "b"].map((t) => state.notes.find((n) => n.text === t)!.id) });
    expect(state.notes.map((n) => n.text)).toEqual(["a", "c", "b"]);
    await run({ type: "saveNote", note: draft("d") });
    await host.load("file");
    await host.publish();
    expect(state.notes.map((n) => n.text)).toEqual(["d", "a", "c", "b"]); // a new one on top
  });
  it("an empty note creates nothing", async () => {
    await expect(run({ type: "place", note: draft("  ") })).rejects.toThrow("Write a note first.");
    expect(drawn("note")).toEqual([]);
  });
  it("a copied card is a note of its own", async () => {
    await run({ type: "place", note: draft("a") });
    f.page.appendChild(drawn("note")[0].clone());
    await settle();
    expect(new Set(state.canvas.map((n) => n.id)).size).toBe(2);
  });
});

describe("annotations", () => {
  it("number per frame, link a second object, unlink both → plain note", async () => {
    const a = frame("A", 0);
    const b = frame("B", 1000);
    await select(a);
    await run({ type: "annotate", note: draft("one") });
    await run({ type: "annotate", note: draft("two") });
    await select(b);
    await run({ type: "annotate", note: draft("b") });
    expect(Object.fromEntries(state.canvas.map((n) => [n.text, n.number]))).toEqual({ one: 1, two: 2, b: 1 });
    // two outlines on one object: nested, tabs on different sides
    const rings = drawn("marker").filter((m) => JSON.parse(m.data.companion).targetId === a.id);
    expect(rings.map((m) => [m.width, m.main!.variantProperties.Tab])).toEqual([[140, "Right"], [120, "Top"]]);

    const id = state.canvas.find((n) => n.text === "one")!.id;
    await run({ type: "pick", mode: { type: "link", id } });
    await select(b);
    await select(f.figma.currentPage.selection[0]);
    expect(state.sel).toMatchObject({ kind: "annotation", number: 1, links: [{}, {}] });
    const links = (state.sel as any).links;
    await run({ type: "unlink", markerId: links[0].id });
    expect((state.sel as any).links.length).toBe(1);
    await run({ type: "unlink", markerId: (state.sel as any).links[0].id });
    expect(state.sel.kind).toBe("note");
  });
  it("a changed numbering setting renumbers existing annotations, on canvas too (C1)", async () => {
    const [a, b] = [frame("A", 0), frame("B", 1000)];
    await select(b);
    await run({ type: "annotate", note: draft("b") });
    await select(a);
    await run({ type: "annotate", note: draft("a1") });
    await run({ type: "annotate", note: draft("a2", "", "Cyan") });
    const nums = () => Object.fromEntries(state.canvas.map((n) => [n.text, n.number]));
    expect(nums()).toEqual({ b: 1, a1: 1, a2: 2 });
    const r = await run({ type: "options", options: { numbering: "page", routing: "around", layout: "auto" } });
    expect([nums(), r.text]).toEqual([{ a1: 1, a2: 2, b: 3 }, "1 annotation renumbered"]); // A comes first in reading order
    const markOf = (text: string) => drawn("marker").find((m) => JSON.parse(m.data.companion).annotationId === state.canvas.find((n) => n.text === text)!.id)!;
    expect(layer(markOf("b"), "Number").characters).toBe("03");
    await run({ type: "options", options: { numbering: "colour", routing: "around", layout: "auto" } });
    expect(nums()).toEqual({ a1: 1, a2: 1, b: 2 });
  });
  it("edits go both ways, to every part", async () => {
    await select(frame("A", 0));
    await run({ type: "annotate", note: draft("one") });
    const [card] = drawn("annotation");
    const [mark] = drawn("marker");
    await run({ type: "edit", id: state.canvas[0].id, patch: { colour: "Cyan", number: 7, text: "new" } });
    expect([layer(card, "Text").characters, layer(mark, "Number").characters, mark.main!.variantProperties.Color]).toEqual(["new", "07", "Cyan"]);
    await run({ type: "edit", id: state.canvas[0].id, patch: { text: " " } }); // empty is not saved
    expect(state.canvas[0].text).toBe("new");
    const key = (n: string) => Object.keys(mark.componentProperties).find((k) => k.startsWith(n))!;
    mark.setProperties({ Color: "Green", [key("Number")]: "09" }); // by hand, on the marker
    await settle();
    expect(state.canvas[0]).toMatchObject({ colour: "Green", number: 9 });
    expect([card.main!.variantProperties.Color, layer(card, "Number").characters, card.name]).toEqual(["Green", "09", "Annotation · 9"]);
  });
  it("a number typed on the canvas isn't reset half-way (C12); notes are muted, annotations full colour (D6)", async () => {
    await run({ type: "place", note: draft("plain") });
    expect(drawn("note")[0].main!.variantProperties).toMatchObject({ Kind: "Note", Color: "Yellow" });
    await select(frame("A", 0));
    await run({ type: "annotate", note: draft("one") });
    const [card] = drawn("annotation");
    const [mark] = drawn("marker");
    expect(card.main!.variantProperties.Kind).toBe("Annotation");
    const key = Object.keys(mark.componentProperties).find((k) => k.startsWith("Number"))!;
    mark.setProperties({ [key]: "" }); // deleted, about to type the new one
    await settle();
    expect([layer(mark, "Number").characters, state.canvas.find((n) => n.text === "one")!.number]).toEqual(["", 1]);
    mark.setProperties({ [key]: "5" });
    await settle();
    expect([layer(mark, "Number").characters, layer(card, "Number").characters, state.canvas.find((n) => n.text === "one")!.number]).toEqual(["5", "05", 5]);
  });
  it("deleting the card by hand removes its markers and keeps the note; a pass over an unchanged canvas writes nothing", async () => {
    await select(frame("A", 0.1));
    await run({ type: "annotate", note: draft("one") });
    await settle();
    const before = writes();
    await settle();
    expect(writes()).toBe(before);
    drawn("annotation")[0].remove();
    await settle();
    expect([drawn("marker").length, state.notes.map((n) => n.text)]).toEqual([0, ["one"]]);
  });
  it("a frame becomes an annotation once it has a note", async () => {
    await select(frame("A", 0));
    await run({ type: "frame", colour: "Orange" });
    const [o] = drawn("frame");
    await select(o);
    expect(state.sel).toMatchObject({ kind: "frame", colour: "Orange", around: { name: "A" } });
    await run({ type: "frameNote", frameId: o.id, title: "", text: "why" });
    expect(state.sel).toMatchObject({ kind: "annotation", number: 1, note: { colour: "Orange", text: "why" } });
    expect(o.main!.variantProperties.Tab).toBe("Top");
  });
});

describe("flow arrows", () => {
  it("pick a second frame, and Auto connect; a changed routing leaves drawn arrows alone until a frame moves", async () => {
    const [a, b, c] = [frame("A", 0), frame("B", 300), frame("C", 600)];
    await select(a);
    await run({ type: "pick", mode: { type: "arrow", id: a.id } });
    expect((await select(c))?.text).toBe("Arrow added: A → C");
    const net = () => drawn("arrow")[0].network;
    expect(net().vertices.length).toBeGreaterThan(2); // around B
    const was = net();
    await run({ type: "options", options: { numbering: "frame", routing: "direct", layout: "auto" } });
    expect(net()).toBe(was);
    c.x = 700;
    await settle();
    expect(net().vertices.length).toBe(2);
    await select();
    await run({ type: "prefs", prefs: { ...state.prefs, autoConnect: true } });
    await select(b);
    await select(b, c);
    expect(drawn("arrow").length).toBe(2);
    expect((await select(a), await select(a, b))?.text).toBe("Arrow added: A → B");
    await host.load("file"); // the plugin is opened again
    await host.publish();
    expect(state.prefs.autoConnect).toBe(true);
  });
  it("Create flow: click order, or reading order when selected together; existing arrows stay single", async () => {
    const [a, b, c] = [frame("A", 0), frame("B", 300), frame("C", 600)];
    const pairs = () => drawn("arrow").map((n) => JSON.parse(n.data.companion)).map((d) => [d.fromId, d.toId]);
    await select(c, a, b); // a marquee, in any order
    expect(state.sel).toEqual({ kind: "many", count: 3 });
    expect((await run({ type: "flow" })).text).toBe("Flow created: 2 arrows added");
    expect(pairs()).toEqual([[a.id, b.id], [b.id, c.id]]);
    expect((await run({ type: "flow" })).note).toBe("Nothing added");
    await select(c);
    await select(a, c);
    await run({ type: "flow" });
    expect(pairs()[2]).toEqual([c.id, a.id]);
  });
  it("switching pages during a layout pass deletes nothing on the page left behind", async () => {
    const [a, b] = [frame("A", 0), frame("B", 300)];
    await select(a);
    await run({ type: "pick", mode: { type: "arrow", id: a.id } });
    await select(b);
    await run({ type: "annotate", note: draft("x") });
    await settle();
    const byId = f.figma.getNodeByIdAsync;
    const other = f.figma.createPage();
    other.selection = [];
    f.figma.getNodeByIdAsync = async (id: string) => {
      f.figma.currentPage = other;
      return byId(id);
    };
    await settle();
    expect(["arrow", "marker", "annotation"].map((t) => drawn(t).length)).toEqual([1, 1, 1]);
  });
  it("clearing the selection (Escape) cancels a pick", async () => {
    const [a, b] = [frame("A", 0), frame("B", 300)];
    await select(a);
    await run({ type: "pick", mode: { type: "arrow", id: a.id } });
    await select();
    expect(state.picking).toBeNull();
    await select(b);
    expect(drawn("arrow")).toEqual([]);
  });
});

describe("docs and older files", () => {
  it("exports annotations only, two-digit numbers, and leaves no trace of the image export", async () => {
    const doc = frame("Doc", 0);
    const btn = frame("Button", 10, doc);
    await select(btn);
    await run({ type: "annotate", note: draft("text", "Title") });
    await run({ type: "frame", colour: "Cyan" });
    await run({ type: "place", note: draft("plain") });
    expect(await host.annotationsIn(doc as any)).toEqual([{ n: "01", title: "Title", text: "text", path: [btn.id] }]);
    const before = f.page.all().length;
    expect([...(await host.exportWithOutlines(doc as any, { format: "PNG" }))]).toEqual([3]); // the doc, the marker and the frame
    await settle();
    expect(f.page.all().filter((n) => n.type !== "GROUP").length).toBe(before);
    expect([state.canvas.length, state.notes.length]).toEqual([2, 0]);
  });
  it("handoff 03 annotations keep number, text and colour; private quick notes get titles", async () => {
    f = fakeFigma();
    const t = frame("A", 0);
    const old = (kind: string, extra: Record<string, string>) => {
      const n = frame(kind, 500);
      n.data = { "fds.kind": kind, "fds.ann": "x@1", "fds.target": t.id, "fds.created": "1000", "fds.n": "03", ...extra };
      return n;
    };
    old("card", { "fds.title": "", "fds.text": "old text", "fds.color": "Green" });
    old("outline", {});
    f.store.set("fds.notes:file", [
      { id: "n2", text: "second", createdAt: "2026-12-02T00:00:00Z" },
      { id: "n1", text: "first", createdAt: "2026-12-01T00:00:00Z" },
      { id: "n0", text: "old text", createdAt: "2026-11-01T00:00:00Z", annotated: true },
    ]);
    // a doc build can ask for annotations before the Companion has started
    vi.resetModules();
    vi.stubGlobal("figma", f.figma);
    const early = await import("../src/extract/companionHost");
    expect(await early.annotationsIn(t as any)).toEqual([{ n: "03", title: "", text: "old text", path: [] }]);
    await open();
    expect(state.canvas).toMatchObject([{ number: 3, title: "", text: "old text", colour: "Green" }]);
    expect(drawn("annotation")[0].type).toBe("INSTANCE");
    expect(state.notes.map((n) => [n.title, n.text])).toEqual([["Note 03", "second"], ["Note 02", "first"]]);
  });
});
