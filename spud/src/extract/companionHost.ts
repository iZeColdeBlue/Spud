// Companion on the canvas (design handoff 05): notes, annotations, frames (borders) and flow arrows, kept in sync
// with the plugin both ways, plus each person's private notes. Touches the `figma` global, like figmaHost.ts; the pure
// parts are in companion/. figma.createConnector() is FigJam-only, so arrows are the plugin's own vectors.
import { ANNOTATION_COLORS, CARD_BODY, colorByName, muted } from "../companion/colors";
import { CARD_GAP_X, OUTLINE_GAP, around, direct, flowOrder, follow, freeSpot, pad2, placeCard, readingOrder, route, type Point, type Rect } from "../companion/geometry";
import { nextNumber, nextTitle, reconcile, renumber, settle, type ArrowData, type CardData, type CompanionData, type FrameData, type MarkerData, type Note } from "../companion/notes";
import type { Annotation } from "../types";
import { uuid } from "../uuid";
import { PD, addScreenSection, addToFlow, annotationColumnFor, arrangeScreens, flowRowOf, canvasOptions as options, docNodes, findDoc, fitCard, growTo, insideDoc, notesAreaOf, readDetails, roleOf } from "./docHost";
import { orderChildren } from "./extract";
import type { NodeLike } from "./nodeLike";
import { DEFAULT_COMPANION_PREFS, type CompanionCmd, type CompanionPrefs, type CompanionSel, type CompanionState, type LinkedObject, type NoteDraft, type ReplyExtras } from "../messages";

/** Everything drawn for the person carries its data as JSON here (§6). */
const DATA = "companion";
const K = {
  /** the plugin's components and their parts, and temporary export groups */
  kind: "fds.kind",
  /** card position bookkeeping, so it follows its object: "<target id>|x,y" and "x,y" */
  objPos: "fds.objPos",
  cardPos: "fds.cardPos",
  outlineSet: "fds.outlineSet",
  cardComp: "fds.cardComp",
  compVersion: "fds.compVersion",
  /** root, per note id: deleted with the plugin, so it doesn't return to its author's list */
  gone: "fds.gone:",
  /** root, per person: random value of their last open (see forgetOtherCopy) */
  seen: "fds.seen:",
  /** Screen section: id of the frame it was copied from */
  source: "fds.source",
} as const;
/** Before handoff 05; read once by migrateData. */
const OLD = { ann: "fds.ann", target: "fds.target", created: "fds.created", n: "fds.n", title: "fds.title", text: "fds.text", color: "fds.color", from: "fds.from", to: "fds.to", route: "fds.route" } as const;
const STORE = {
  prefs: "fds.companion",
  me: "fds.userId",
  notes: (fileId: string) => `fds.notes:${fileId}`,
  known: (fileId: string) => `fds.known:${fileId}`,
  seen: (fileId: string) => `fds.seen:${fileId}`,
  order: (fileId: string) => `fds.order:${fileId}`,
} as const;
/** drag from the Notes tab (figma.on("drop")) */
const DROP_TYPE = "application/x-spud-note";
const FRAME_LIKE = ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"];
const GEOMETRY: string[] = ["x", "y", "width", "height", "relativeTransform", "parent"];
const CARD_W = 400;
const RING_GAP = 10;
/** Thick enough to follow a flow from far out (E1); arrows from before were 2. */
const ARROW_W = 8;
const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

type Drawable = InstanceNode | FrameNode;
type Item<D extends CompanionData = CompanionData> = { node: SceneNode; d: D };
export type Reply = { text?: string } & ReplyExtras;
const NOTHING = "Nothing added";

let fileId = "";
/** random, this person on this computer; says whose list a hand-deleted card returns to */
let me = "";
let prefs: CompanionPrefs = { ...DEFAULT_COMPANION_PREFS };
let notes: Note[] = [];
/** my cards as last seen on the canvas */
let known: Note[] = [];
/** Notes list order dragged by this person (D7); notes not in it come first, newest first */
let listOrder: string[] = [];
const byListOrder = (a: Note, b: Note) => listOrder.indexOf(a.id) - listOrder.indexOf(b.id) || b.createdAt.localeCompare(a.createdAt);
let started = false;
let starting: Promise<void> = Promise.resolve();
/** waiting for a click on the canvas: the target of an arrow, or the next object of an annotation */
let pickMode: { type: "arrow" | "link"; id: string } | null = null;
/** selected node ids in the order they were selected; selected together: in reading order (figma.currentPage.selection has no reliable order) */
let order: string[] = [];
/** Copy annotated screens: the doc picked for a page with several docs, until the plugin closes */
const docFor = new Map<string, string>();

// ---------- data on nodes ----------
function read(n: BaseNode): CompanionData | null {
  const raw = "getPluginData" in n ? n.getPluginData(DATA) : "";
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CompanionData;
  } catch {
    return null;
  }
}
const write = (n: SceneNode, d: CompanionData) => setData(n, DATA, JSON.stringify(d));
const isCard = (i: Item): i is Item<CardData> => i.d.type === "note" || i.d.type === "annotation";
const isMarker = (i: Item): i is Item<MarkerData> => i.d.type === "marker";
const isFrame = (i: Item): i is Item<FrameData> => i.d.type === "frame";
const isArrow = (i: Item): i is Item<ArrowData> => i.d.type === "arrow";
const toNote = ({ id, title, text, colour, createdAt }: Note): Note => ({ id, title, text, colour, createdAt });

/** The plugin object `n` is or sits in. */
function owner(n: BaseNode): Item | null {
  for (let p: BaseNode | null = n; p && p.type !== "PAGE"; p = p.parent) {
    const d = read(p);
    if (d) return { node: p as SceneNode, d };
  }
  return null;
}
function isOurs(n: BaseNode): boolean {
  for (let p: BaseNode | null = n; p && p.type !== "PAGE"; p = p.parent) if ("getPluginData" in p && (p.getPluginData(DATA) || p.getPluginData(K.kind))) return true;
  return false;
}
const picked = (): SceneNode[] => figma.currentPage.selection.filter((n) => !isOurs(n));

/**
 * Every plugin object in the file (or on one page). Layers inside instances and temporary export copies don't count.
 * A copy made by hand: a card becomes a note of its own, anything else becomes an ordinary layer.
 */
function scan(page?: PageNode): Item[] {
  const out: Item[] = [];
  const ids = new Set<string>();
  const all = figma.root.findAllWithCriteria({ pluginData: { keys: [DATA] } }) as SceneNode[];
  const alive = new Set(all.map((n) => n.id));
  for (const node of all) {
    const d = read(node);
    if (!d || node.id.startsWith("I") || inExport(node)) continue;
    const i: Item = { node, d };
    const copy = (d.nodeId !== node.id && alive.has(d.nodeId)) || (isCard(i) && ids.has(i.d.id));
    if (copy && isCard(i)) {
      const { number: _n, markerIds: _m, ...rest } = i.d;
      i.d = { ...rest, type: "note", id: uuid(), by: "", nodeId: node.id };
      write(node, i.d);
    } else if (copy) {
      node.setPluginData(DATA, "");
      continue;
    } else if (d.nodeId !== node.id) write(node, (i.d = { ...d, nodeId: node.id })); // cut and pasted
    if (isCard(i)) ids.add(i.d.id);
    if (!page || pageOf(node) === page) out.push(i);
  }
  return out;
}
function inExport(n: BaseNode): boolean {
  for (let p: BaseNode | null = n; p && p.type !== "PAGE"; p = p.parent) if ("getPluginData" in p && p.getPluginData(K.kind) === "export") return true;
  return false;
}
function cardOf(id: string): Item<CardData> {
  const c = scan().filter(isCard).find((i) => i.d.id === id);
  if (!c) throw new Told("That note is no longer on the canvas.");
  return c;
}
const markersOf = (all: Item[], id: string) => all.filter(isMarker).filter((m) => m.d.annotationId === id);

// ---------- storage: private notes and preferences per person, options per file ----------
export async function load(id: string): Promise<void> {
  fileId = id;
  const get = (k: string) => figma.clientStorage.getAsync(k);
  await identify();
  const p = ((await get(STORE.prefs)) ?? {}) as Partial<CompanionPrefs>;
  prefs = { flowColor: p.flowColor ?? DEFAULT_COMPANION_PREFS.flowColor, removePlaced: !!p.removePlaced, copyAnnotated: !!p.copyAnnotated, hintSeen: !!p.hintSeen, autoConnect: !!p.autoConnect };
  const stored = ((await get(STORE.notes(id))) ?? []) as (Partial<Note> & { id: string; text: string; createdAt: string; annotated?: boolean })[];
  // Notes from before handoff 05 have no title or colour; number them oldest first.
  notes = [];
  for (const n of [...(Array.isArray(stored) ? stored : [])].reverse())
    notes.unshift({ ...n, title: n.title || nextTitle([...stored, ...notes].map((x) => x.title ?? "")), colour: colorByName(n.colour || "Yellow").name }); // before round 3 the default was Yellow
  known = ((await get(STORE.known(id))) ?? []) as Note[];
  listOrder = ((await get(STORE.order(id))) ?? []) as string[];
}
async function identify(): Promise<void> {
  const id = (await figma.clientStorage.getAsync(STORE.me)) as string | undefined;
  if (!me) me = id || uuid();
  if (!id) await figma.clientStorage.setAsync(STORE.me, me);
}
/**
 * A duplicated file keeps the same file id, so `known` may hold the other copy's cards; they would all look deleted by
 * hand here. The name must differ too: undo can bring back an old value, and then a deleted card must still return.
 * shortcut: misses a copy made while the plugin stays open in the original, or one with the same name; nothing gets lost then, foreign notes just show up
 */
async function forgetOtherCopy(): Promise<void> {
  const last = (await figma.clientStorage.getAsync(STORE.seen(fileId))) as { value: string; name: string } | undefined;
  if (last && last.value !== figma.root.getPluginData(K.seen + me) && last.name !== figma.root.name) known = [];
  const value = uuid();
  await figma.clientStorage.setAsync(STORE.seen(fileId), { value, name: figma.root.name });
  figma.root.setPluginData(K.seen + me, value);
}
const saveNotes = () => figma.clientStorage.setAsync(STORE.notes(fileId), notes);

// ---------- what the plugin shows ----------
async function describe(n: SceneNode): Promise<CompanionSel> {
  const o = owner(n);
  if (!o) return isOurs(n) ? { kind: "none" } : { kind: "object", id: n.id, name: n.name };
  const linked = async (i: Item<MarkerData | FrameData>): Promise<LinkedObject> => {
    const t = await nodeById(i.d.targetId);
    return { id: i.node.id, name: t?.name ?? "Deleted object" };
  };
  if (isArrow(o)) return { kind: "arrow", id: o.node.id, colour: o.d.colour };
  if (isFrame(o)) return { kind: "frame", id: o.node.id, colour: o.d.colour, around: await linked(o) };
  const all = scan();
  const id = isMarker(o) ? o.d.annotationId : (o.d as CardData).id;
  const card = all.filter(isCard).find((i) => i.d.id === id);
  if (!card) return { kind: "none" };
  if (card.d.type === "note") return { kind: "note", note: toNote(card.d) };
  return { kind: "annotation", note: toNote(card.d), number: card.d.number ?? 1, links: await Promise.all(markersOf(all, id).map(linked)) };
}

let post: (s: CompanionState) => void = () => {};
let last = "";
let seq = 0;
/** Send the UI the current state, if it changed. */
export async function publish(): Promise<void> {
  const mine = ++seq;
  let sel: CompanionSel = { kind: "none" };
  const from = pickMode && (pickMode.type === "arrow" ? await nodeById(pickMode.id) : started ? scan().filter(isCard).find((i) => i.d.id === pickMode?.id)?.node : null);
  if (pickMode && !from) pickMode = null;
  const cur = figma.currentPage.selection;
  if (from) sel = await describe(from);
  else if (cur.length === 1 && started) sel = await describe(cur[0]); // reads the whole file, which Figma refuses until every page is loaded
  else if (cur.length > 1) sel = { kind: "many", count: picked().length };
  if (mine !== seq) return; // a newer selection is on its way
  const canvas = started
    ? scan()
        .filter(isCard)
        .filter(({ d }) => !d.copy)
        .map(({ d }) => ({ ...toNote(d), number: d.type === "annotation" ? (d.number ?? 1) : undefined }))
        .sort(byListOrder)
    : [];
  const state: CompanionState = { prefs, options: options(), notes: [...notes].sort(byListOrder), canvas, sel, picking: pickMode?.type ?? null };
  const key = JSON.stringify(state);
  if (key === last) return;
  last = key;
  post(state);
}

// ---------- queue: commands, canvas clicks and re-layouts never overlap ----------
let queue: Promise<unknown> = Promise.resolve();
let layoutQueued = false;
let reportError: (e: unknown) => void = () => {};
function enqueue<T>(f: () => Promise<T>): Promise<T> {
  const p = queue.then(f);
  queue = p.catch(() => {});
  return p;
}
/** Joins a pass that is still waiting instead of queueing another. */
function relayout(): void {
  if (layoutQueued) return;
  layoutQueued = true;
  enqueue(async () => {
    layoutQueued = false;
    await step("Couldn't update the notes and arrows", layout);
    await publish();
  }).catch(reportError);
}

/** Already says what went wrong, in words for the person. */
class Told extends Error {}

/** Runs f and names the step in its error: Figma's own messages (e.g. "cannot convert to object") don't say what failed. */
async function step<T>(what: string, f: () => T | Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof Told) throw e;
    const where = e instanceof Error && e.stack ? [...e.stack.matchAll(/at ([\w.<>]+)/g)].slice(0, 3).map((m) => m[1]) : [];
    throw new Told(`${what}. Figma said: ${e instanceof Error ? e.message : String(e)}${where.length ? ` (in ${where.join(" ← ")})` : ""}`);
  }
}

/** Call once, after figma.loadAllPagesAsync() (required for documentchange with dynamic-page access). */
export const start = (onError: (e: unknown) => void, onReply: (r: Reply) => void): Promise<void> => (starting = begin(onError, onReply));
async function begin(onError: (e: unknown) => void, onReply: (r: Reply) => void): Promise<void> {
  reportError = onError;
  await ready();
  // "Annotated" notes from handoff 03 already live on the canvas as an annotation with the same text.
  const texts = new Set(scan().filter(isCard).map((i) => i.d.text));
  notes = notes.filter((n) => !((n as { annotated?: boolean }).annotated && texts.has(n.text))).map(toNote);
  await forgetOtherCopy();
  started = true;
  order = readingOrder(picked(), abs).map((n) => n.id);
  figma.on("documentchange", (e) => {
    const relevant = e.documentChanges.some((c) => {
      if (c.type === "DELETE") return true;
      if ((c.type !== "PROPERTY_CHANGE" && c.type !== "CREATE") || ("removed" in c.node && c.node.removed)) return false;
      return isOurs(c.node) || (c.type === "PROPERTY_CHANGE" && c.properties.some((p) => GEOMETRY.includes(p)));
    });
    if (relevant) relayout();
  });
  figma.on("currentpagechange", () => {
    order = readingOrder(picked(), abs).map((n) => n.id);
    pickMode = null;
    relayout();
  });
  figma.on("drop", (e) => {
    const id = e.items.find((i) => i.type === DROP_TYPE)?.data;
    if (!id) return true;
    run({ type: "place", id, at: { x: e.absoluteX, y: e.absoluteY } }).then(onReply, onError);
    return false;
  });
  relayout();
}
export const onState = (f: (s: CompanionState) => void) => void (post = f);

/** The canvas selection changed: finish a pick, or draw the next Auto connect arrow. */
export async function selectionChanged(): Promise<Reply | null> {
  const cur = figma.currentPage.selection;
  const sel = picked();
  const ids = readingOrder(sel, abs).map((n) => n.id);
  const kept = order.filter((id) => ids.includes(id));
  const added = ids.filter((id) => !kept.includes(id));
  const pureAdd = kept.length === order.length && kept.length > 0 && added.length === 1;
  const prev = sel.find((n) => n.id === kept[kept.length - 1]);
  order = [...kept, ...added];
  const mode = pickMode;
  let act: (() => Promise<Reply>) | null = null;
  if (mode) {
    if (!cur.length) pickMode = null; // Escape on the canvas deselects
    else if (cur.length === 1 && sel.length === 1 && sel[0].id !== mode.id) {
      pickMode = null;
      act = async () => {
        if (mode.type === "link") {
          const r = await link(mode.id, sel[0]);
          figma.currentPage.selection = [cardOf(mode.id).node];
          return autoCopy(r, mode.id);
        }
        const from = await live(mode.id);
        if (!from) throw new Told("The first object is gone.");
        return connect(from, sel[0]);
      };
    }
  } else if (started && prefs.autoConnect && pureAdd && prev) act = () => connect(prev, sel.find((n) => n.id === added[0])!);
  const reply = act ? await command(act) : null;
  await publish();
  return reply;
}

/** One undo step per command, with the canvas tidied up before it ends. */
const command = (f: () => Promise<Reply>): Promise<Reply> =>
  enqueue(async () => {
    figma.commitUndo();
    const r = await f();
    await layout();
    figma.commitUndo();
    return r;
  });

export async function run(m: CompanionCmd): Promise<Reply> {
  await starting;
  if (!started) throw new Told("Still reading this file. Try again in a moment.");
  try {
    return await command(() => step("That didn't work", () => exec(m)));
  } finally {
    await publish();
  }
}

async function exec(m: CompanionCmd): Promise<Reply> {
  switch (m.type) {
    case "prefs":
      prefs = m.prefs;
      await figma.clientStorage.setAsync(STORE.prefs, prefs);
      return {};
    case "options": {
      const was = options();
      figma.root.setPluginData(PD.options, JSON.stringify(m.options));
      if (m.options.layout !== was.layout) arrangeScreens(figma.root);
      if (m.options.numbering === was.numbering) return {};
      const n = await renumberAll();
      return n ? { text: `${n} ${n === 1 ? "annotation" : "annotations"} renumbered` } : {};
    }
    case "flow": {
      const sel = picked();
      const steps = order.flatMap((id) => sel.find((n) => n.id === id) ?? []);
      if (steps.length < 2) throw new Told("Select at least two objects on the canvas first.");
      let added = 0;
      for (let i = 1; i < steps.length; i++) if (!(await connect(steps[i - 1], steps[i])).note) added++;
      return added ? { text: `Flow created: ${added} ${added === 1 ? "arrow" : "arrows"} added` } : { text: "These are already connected.", note: NOTHING };
    }
    case "pick":
      pickMode = m.mode;
      return {};
    case "saveNote": {
      notes = [fresh(m.note), ...notes];
      await saveNotes();
      return { text: "Note saved", clear: true };
    }
    case "restoreNotes":
      notes = [...m.notes, ...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      await saveNotes();
      return { text: "Note restored" };
    case "place": {
      const i = scan().filter(isCard).find((x) => x.d.id === m.id);
      if (i && pageOf(i.node) !== figma.currentPage) return { text: "That note is on another page. Use Show to go to it.", note: NOTHING };
      const card = i?.node ?? (await makeCard(m.id ? privateNote(m.id) : fresh(m.note!)));
      const c = m.at ?? { x: figma.viewport.center.x - card.width / 2, y: figma.viewport.center.y - card.height / 2 };
      const taken = scan(figma.currentPage).filter(isCard).map((x) => absPos(x.node));
      while (!m.at && taken.some((p) => Math.abs(p.x - c.x) < 1 && Math.abs(p.y - c.y) < 1)) ((c.x += 40), (c.y += 40));
      // dropped on a doc's Notes section: it goes in there, else it wouldn't be exported
      const area = m.at && (figma.currentPage.findAllWithCriteria({ types: ["FRAME"], pluginData: { keys: [PD.role] } }).find((n) => roleOf(n) === "notes" && holds(abs(n), m.at!)) as FrameNode | undefined);
      if (area) area.appendChild(card);
      else if (i && (inColumn(card) || inNotes(card))) figma.currentPage.appendChild(card);
      moveAbs(card, c.x, c.y);
      if (area) growTo(area, card);
      figma.currentPage.selection = [card];
      return { text: i ? "Note moved" : "Note added to canvas", clear: !m.id };
    }
    case "annotate": {
      const [target, ...more] = picked();
      if (!target || more.length) throw new Told("Select one object on the canvas first.");
      const onCanvas = scan().filter(isCard).find((x) => x.d.id === m.id)?.node;
      const card = onCanvas ?? (await makeCard(m.id ? privateNote(m.id) : fresh(m.note!)));
      const r = await link((read(card) as CardData).id, target);
      return { ...(await autoCopy(r, (read(card) as CardData).id)), clear: !m.id };
    }
    case "frame": {
      const target = picked()[0];
      if (!target) throw new Told("Select an object on the canvas first.");
      const f = await drawOutline(target, m.colour, (ring) => ({ type: "frame", targetId: target.id, colour: m.colour, ring, nodeId: "" }));
      figma.currentPage.selection = [f];
      return { text: "Frame added" };
    }
    case "frameNote": {
      const f = await live(m.frameId);
      const d = f && read(f);
      if (!f || d?.type !== "frame") throw new Told("That frame is no longer on the canvas.");
      const target = await live(d.targetId);
      if (!target) throw new Told("The framed object is gone.");
      const card = await makeCard(fresh({ title: m.title, text: m.text, colour: d.colour }));
      const { id } = read(card) as CardData;
      write(f, { type: "marker", annotationId: id, targetId: d.targetId, ring: d.ring, nodeId: f.id });
      setProps(f as Drawable, { Tab: SIDES[d.ring % 4] });
      return autoCopy(await number(card, target), id);
    }
    case "edit": {
      const { node, d } = cardOf(m.id);
      const { title, text, colour, number: n } = m.patch;
      const next: CardData = { ...d };
      if (title !== undefined) next.title = title.trim() || defaultTitle(d.id);
      if (text?.trim()) next.text = text.trim();
      if (colour) next.colour = colour;
      if (n && d.type === "annotation") next.number = n;
      await fonts();
      write(node, next);
      showCard(node as Drawable, next);
      for (const k of markersOf(scan(), d.id)) setProps(k.node as Drawable, { Color: next.colour, Number: pad2(next.number ?? 1) });
      return {};
    }
    case "colour": {
      const n = await nodeById(m.id);
      const d = n && read(n);
      if (!n || (d?.type !== "frame" && d?.type !== "arrow")) throw new Told("That object is no longer on the canvas.");
      write(n, { ...d, colour: m.colour });
      if (d.type === "frame") setProps(n as Drawable, { Color: m.colour });
      else {
        (n as VectorNode).strokes = solid(colorByName(m.colour).hex);
        prefs = { ...prefs, flowColor: m.colour };
        await figma.clientStorage.setAsync(STORE.prefs, prefs);
      }
      return {};
    }
    case "unlink": {
      const n = await nodeById(m.markerId);
      if (n && read(n)?.type === "marker") n.remove(); // layout() turns an annotation without markers into a note
      return { text: "Object unlinked" };
    }
    case "deleteNotes": {
      const all = scan();
      for (const i of all.filter(isCard).filter((x) => m.ids.includes(x.d.id))) {
        for (const k of markersOf(all, i.d.id)) k.node.remove();
        if (i.d.by) figma.root.setPluginData(K.gone + i.d.id, "1");
        i.node.remove();
      }
      notes = notes.filter((n) => !m.ids.includes(n.id));
      await saveNotes();
      return { text: m.ids.length === 1 ? "Note deleted" : `${m.ids.length} notes deleted` };
    }
    case "deleteObject": {
      const n = await nodeById(m.id);
      const d = n && read(n);
      if (n && (d?.type === "frame" || d?.type === "arrow")) n.remove();
      return { text: d?.type === "arrow" ? "Flow arrow deleted" : "Frame deleted" };
    }
    case "addToDoc":
      return addToDoc(findDoc(m.docId), m.ids);
    case "copyAnnotated": {
      const doc = findDoc(m.docId);
      docFor.set(pageOf(doc)!.id, m.docId);
      return copyAnnotated(doc, m.id);
    }
    case "reorder":
      listOrder = [...m.ids, ...listOrder.filter((id) => !m.ids.includes(id))];
      await figma.clientStorage.setAsync(STORE.order(fileId), listOrder);
      return {};
    case "show": {
      const { node } = cardOf(m.id);
      await figma.setCurrentPageAsync(pageOf(node)!);
      figma.currentPage.selection = [node];
      figma.viewport.scrollAndZoomIntoView([node]);
      return {};
    }
  }
}

// ---------- notes and annotations ----------
/** Default title, unused by any note this person can see. */
const defaultTitle = (except = "") => nextTitle([...notes, ...scan().filter(isCard).map((i) => i.d)].filter((n) => n.id !== except).map((n) => n.title));
function fresh(d: NoteDraft): Note {
  if (!d.text.trim()) throw new Told("Write a note first.");
  return { id: uuid(), title: d.title.trim() || defaultTitle(), text: d.text.trim(), colour: colorByName(d.colour).name, createdAt: new Date().toISOString() };
}
/** layout() takes it off the private list once its card exists. */
function privateNote(id: string): Note {
  const n = notes.find((x) => x.id === id);
  if (!n) throw new Told("That note no longer exists.");
  return n;
}

/** Plain note card on the current page. */
async function makeCard(n: Note, extra: Partial<CardData> = {}): Promise<InstanceNode> {
  const comps = await components();
  const d: CardData = { type: "note", ...toNote(n), by: me, ...extra, nodeId: "" };
  const card = variant(comps.card, { Color: n.colour, Kind: kindOf(d) }).createInstance();
  figma.currentPage.appendChild(card);
  d.nodeId = card.id;
  write(card, d);
  showCard(card, d);
  return card;
}

/** Outline with a numbered tab around one more object; a plain note becomes an annotation beside it. */
async function link(id: string, target: SceneNode): Promise<Reply> {
  const { node: card, d } = cardOf(id);
  const marks = markersOf(scan(), id);
  if (marks.some((m) => m.d.targetId === target.id)) return { text: `${target.name} is already linked.`, note: NOTHING };
  await drawOutline(target, d.colour, (ring) => ({ type: "marker", annotationId: id, targetId: target.id, ring, nodeId: "" }), d.number);
  if (marks.length) return { text: `${target.name} linked` };
  return number(card, target);
}

/** A plain card got its first object: give it a number (§5.2) and put it beside the object (§3.9). */
async function number(card: SceneNode, target: SceneNode): Promise<Reply> {
  const d = read(card) as CardData;
  const here = scan(figma.currentPage);
  const used: { number: number; frame: string; colour: string }[] = [];
  for (const c of here.filter(isCard)) {
    if (c.d.type !== "annotation" || c.d.id === d.id) continue;
    const t = await nodeById(markersOf(here, c.d.id)[0]?.d.targetId ?? "");
    used.push({ number: c.d.number ?? 0, frame: t ? topLevel(t).id : "", colour: c.d.colour });
  }
  const n = nextNumber(options().numbering, used, { frame: topLevel(target).id, colour: d.colour });
  const next: CardData = { ...d, type: "annotation", number: n };
  write(card, next);
  showCard(card as Drawable, next);
  for (const m of markersOf(here, d.id)) setProps(m.node as Drawable, { Number: pad2(n) });
  putBeside(card as Drawable, target);
  return { text: `Annotation ${n} added` };
}

/** The numbering setting changed: every annotation gets its number under the new rule (C1). Copies in docs are snapshots and keep theirs. */
async function renumberAll(): Promise<number> {
  const by = options().numbering;
  const all = scan();
  const cards = all.filter(isCard).filter((c) => c.d.type === "annotation" && !c.d.copy);
  const tops = new Map<string, SceneNode>();
  for (const c of cards) {
    const t = await nodeById(markersOf(all, c.d.id)[0]?.d.targetId ?? "");
    tops.set(c.d.id, t ? topLevel(t) : c.node);
  }
  const frames = figma.root.children.flatMap((p) => readingOrder([...new Set(tops.values())].filter((t) => pageOf(t) === p), abs));
  const next = renumber(
    cards.map(({ d }) => {
      const top = tops.get(d.id)!;
      const page = pageOf(top)?.id ?? "";
      return { id: d.id, group: by === "frame" ? top.id : by === "page" ? page : `${page}|${d.colour}`, frame: frames.indexOf(top), number: d.number ?? 1, createdAt: d.createdAt };
    }),
  );
  await fonts();
  let changed = 0;
  for (const c of cards) {
    const n = next.get(c.d.id)!;
    if (n === c.d.number) continue;
    changed++;
    write(c.node, (c.d = { ...c.d, number: n }));
    for (const x of [c.node, ...markersOf(all, c.d.id).map((m) => m.node)]) setProps(x as Drawable, { Number: pad2(n) });
  }
  return changed;
}

function putBeside(card: Drawable, target: SceneNode): void {
  // Inside a Screen section's slot: the card goes into that section's annotation column (HANDOFF-04 §6.4).
  const col = annotationColumnFor(target);
  if (col) {
    col.appendChild(card);
    return fitCard(card as InstanceNode);
  }
  if (card.parent !== figma.currentPage) figma.currentPage.appendChild(card);
  // Right of the top-level frame, level with the object, below cards already there.
  const t = abs(topLevel(target));
  const x = t.x + t.width + CARD_GAP_X;
  const column = scan(figma.currentPage).filter((i) => isCard(i) && i.node !== card && absPos(i.node).x === x);
  moveAbs(card, x, placeCard(abs(target).y, card.height, column.map(({ node }) => ({ y: absPos(node).y, height: node.height }))));
}

/** Write a card's content to its layers. Canvas numbers stay two digits, as in the docs. */
function showCard(card: Drawable, d: CardData): void {
  setProps(card, { Color: d.colour, Kind: kindOf(d), Title: d.title || " ", "Show title": !!d.title, Text: d.text, "Show number": d.type === "annotation", Number: pad2(d.number ?? 1) });
  const body = card.findOne((n) => n.name === "Body");
  if (body && !body.visible) body.visible = true;
}

/** Outline around `target`, outside the ones already there and below them, so every tab stays readable. */
async function drawOutline(target: SceneNode, colour: string, data: (ring: number) => MarkerData | FrameData, n?: number): Promise<SceneNode> {
  const comps = await components();
  const others = scan(figma.currentPage).filter((i): i is Item<MarkerData | FrameData> => (isMarker(i) || isFrame(i)) && i.d.targetId === target.id);
  let ring = 0;
  while (others.some((i) => i.d.ring === ring)) ring++;
  const d = data(ring);
  const o = variant(comps.outline, { Tab: d.type === "frame" ? "None" : SIDES[ring % 4], Color: colour }).createInstance();
  const page = figma.currentPage;
  const below = others.map((i) => page.children.indexOf(i.node)).filter((i) => i >= 0);
  if (below.length) page.insertChild(Math.min(...below), o);
  else page.appendChild(o);
  write(o, { ...d, nodeId: o.id });
  if (n) setProps(o, { Number: pad2(n) });
  glueOutline(o, abs(target), ring);
  return o;
}

/** The outline hugs the object: position and size follow it. */
function glueOutline(o: Drawable, r: Rect, ring: number): void {
  const gap = OUTLINE_GAP + ring * RING_GAP;
  const w = Math.max(1, r.width + 2 * gap);
  const h = Math.max(1, r.height + 2 * gap);
  if (!near(o.width, w) || !near(o.height, h)) o.resize(w, h);
  moveAbs(o, r.x - gap, r.y - gap);
}

// ---------- Add to documentation (§6.4): snapshots, so copy and original are independent afterwards (Q-J12, Q-J15) ----------
/** Can it go into a doc? Not arrows, docs, or anything already in a doc. */
export function canAdd(n: SceneNode): boolean {
  const o = owner(n);
  return (o ? !isArrow(o) : !isOurs(n)) && !n.getPluginData(PD.docId) && !insideDoc(n);
}

async function addToDoc(doc: FrameNode, ids: string[]): Promise<Reply> {
  const all = scan();
  const cards: Item<CardData>[] = [];
  const screens = new Set<SceneNode>();
  for (const id of ids) {
    const n = await nodeById(id);
    if (!n || !canAdd(n)) continue;
    const o = owner(n);
    if (!o) {
      screens.add(n);
      continue;
    }
    const card = isFrame(o) ? null : all.filter(isCard).find((c) => c.d.id === (isMarker(o) ? o.d.annotationId : (o.d as CardData).id));
    if (card?.d.type === "note") cards.push(card);
    // an annotation or a border: the frame it sits on
    for (const m of isFrame(o) ? [o] : card ? markersOf(all, card.d.id) : []) {
      const t = await nodeById(m.d.targetId);
      if (t && canAdd(topLevel(t)) && !insideDoc(t)) screens.add(topLevel(t));
    }
  }
  if (!cards.length && !screens.size) throw new Told("There is nothing to add: it was deleted, or it is already in a doc.");
  if ([...screens].some((n) => within(doc, n))) throw new Told("The doc is inside that selection. Select the frame you want to add.");

  // E2/E3: a screen with a flow arrow brings its whole flow, as screens and arrows only. Annotated screens also get a Screen section.
  const edges = await flowEdges(all);
  const flows: SceneNode[][] = [];
  const single = new Set<SceneNode>();
  for (const n of screens) {
    const flow = flowOf(topLevel(n), edges);
    if (flow.length < 2) single.add(n);
    else if (!flows.some((f) => f.includes(flow[0]))) {
      flows.push(flow);
      for (const s of flow) if (await annotated(s, all)) single.add(s);
    }
  }
  for (const n of [...single]) if (n !== topLevel(n) && single.has(topLevel(n))) single.delete(n); // its screen is added whole

  await figma.setCurrentPageAsync(pageOf(doc)!); // everything is drawn on the current page
  const added: SceneNode[] = [];
  for (const flow of flows) added.push(await addFlow(doc, flow, edges));
  const rects = [...single].map((n) => ({ ...abs(n), id: n.id }));
  for (const { id } of orderChildren({ children: rects } as unknown as NodeLike)) added.push(await addScreen(doc, [...single].find((n) => n.id === id)!));
  for (const c of cards) {
    const area = await notesAreaOf(doc);
    const copy = await makeCard({ ...c.d, id: uuid() }, { copy: c.d.id, by: "" });
    const spot = freeSpot(copy, area.width, area.children.filter((n) => !n.name.startsWith("_")));
    area.appendChild(copy);
    ((copy.x = spot.x), (copy.y = spot.y));
    growTo(area, copy);
    added.push(copy);
  }
  figma.currentPage.selection = added;
  figma.viewport.scrollAndZoomIntoView(added);
  return { text: `Added to ${readDetails(doc).title}`, docs: true };
}

/** A copy of `n` without the plugin's cards and outlines lying in it, nor doc tags; `map`: original id → its copy. */
function bareCopy(n: SceneNode): { copy: SceneNode; map: Map<string, SceneNode> } {
  const copy = copyNode(n);
  const map = pairs(n, copy);
  if ("findAllWithCriteria" in copy)
    for (const x of copy.findAllWithCriteria({ pluginData: { keys: [DATA, PD.docId, PD.section, PD.role] } })) {
      if (x.removed || x.id.startsWith("I")) continue;
      if (x.getPluginData(DATA)) x.remove();
      else for (const k of [PD.docId, PD.section, PD.role]) x.setPluginData(k, "");
    }
  copy.visible = true;
  if ("layoutGrow" in copy) ((copy.layoutGrow = 0), (copy.layoutAlign = "INHERIT"));
  return { copy, map };
}

/** New Screen section with a copy of `n`, its outlines and its annotations. */
async function addScreen(doc: FrameNode, n: SceneNode): Promise<FrameNode> {
  const { copy, map } = bareCopy(n); // its own outlines and cards are drawn again below
  try {
    const marks = scan().filter((i): i is Item<MarkerData | FrameData> => (isMarker(i) || isFrame(i)) && map.has(i.d.targetId) && !map.get(i.d.targetId)!.removed);
    const { sec, area } = await addScreenSection(doc, copy, n.name, marks.some((m) => m.d.targetId === n.id));
    sec.setPluginData(K.source, n.id);
    await addMarks(area, map, marks);
    return sec;
  } catch (e) {
    if (!copy.removed) copy.remove();
    throw e;
  }
}

/** Draw `marks` again on the copied objects; their cards go into the section's annotation area, once each. */
async function addMarks(area: FrameNode, map: Map<string, SceneNode>, marks: Item<MarkerData | FrameData>[]): Promise<void> {
  const all = scan().filter(isCard);
  // inner outlines first, so they nest as on the original
  for (const { d } of [...marks].sort((a, b) => a.d.ring - b.d.ring)) {
    const targetId = map.get(d.targetId)!.id;
    const target = map.get(d.targetId)!;
    if (d.type === "frame") {
      await drawOutline(target, d.colour, (ring) => ({ ...d, targetId, ring }));
      continue;
    }
    const from = all.find((c) => c.d.id === d.annotationId)?.d;
    if (!from) continue;
    let card = area.children.find((c) => (read(c) as CardData | null)?.copy === from.id) as InstanceNode | undefined;
    if (!card) {
      card = await makeCard({ ...from, id: uuid() }, { type: "annotation", number: from.number, copy: from.id, by: "" });
      area.appendChild(card);
      fitCard(card);
    }
    const annotationId = (read(card) as CardData).id;
    if (!markersOf(scan(), annotationId).some((m) => m.d.targetId === targetId)) await drawOutline(target, from.colour, (ring) => ({ ...d, annotationId, targetId, ring }), from.number);
  }
}

/** A copy that may sit in a frame and adds no components: sections and component sets become frames, components instances. */
function copyNode(n: SceneNode): SceneNode {
  if (n.type === "COMPONENT") return n.createInstance();
  if (n.type !== "SECTION" && n.type !== "COMPONENT_SET") return n.clone();
  const f = figma.createFrame();
  f.name = n.name;
  f.resize(n.width, n.height);
  f.fills = n.fills;
  for (const c of n.children) {
    const k = copyNode(c);
    f.appendChild(k);
    ((k.x = c.x), (k.y = c.y));
  }
  return f;
}
/** Original id → its counterpart in the copy: same place in the tree, same name. */
function pairs(a: SceneNode, b: SceneNode, map = new Map<string, SceneNode>()): Map<string, SceneNode> {
  map.set(a.id, b);
  if ("children" in a && "children" in b) a.children.forEach((c, i) => b.children[i]?.name === c.name && pairs(c, b.children[i], map));
  return map;
}

/** Settings › Copy annotated screens into the doc. The annotation stays whatever happens here. */
async function autoCopy(r: Reply, id: string): Promise<Reply> {
  const page = figma.currentPage;
  if (!prefs.copyAnnotated || r.note) return r;
  const docs = docNodes(page);
  const doc = docs.length === 1 ? docs[0] : docs.find((d) => d.getPluginData(PD.docId) === docFor.get(page.id));
  if (!docs.length) return { ...r, makeDoc: { id, title: page.name } }; // main makes one, then copies (F1)
  if (!doc) return { ...r, pickDocFor: { id, pageId: page.id } };
  try {
    const { docs: changed } = await copyAnnotated(doc as FrameNode, id);
    return { ...r, docs: changed };
  } catch (e) {
    return { ...r, text: `The annotation was added, but its screen wasn't copied into the doc. ${e instanceof Error ? e.message : String(e)}`, note: "Screen not copied" };
  }
}
/** The annotation's newest object: its screen goes into the doc. A copy made earlier only gets the new annotation. */
async function copyAnnotated(doc: FrameNode, id: string): Promise<Reply> {
  const marks = markersOf(scan(), id);
  const targets = (await Promise.all(marks.map((m) => nodeById(m.d.targetId)))).filter((t): t is SceneNode => !!t && !insideDoc(t) && canAdd(topLevel(t)));
  for (const top of new Set(targets.map(topLevel))) {
    const here = marks.filter((m) => targets.some((t) => t.id === m.d.targetId && topLevel(t) === top));
    const sec = doc.findAllWithCriteria({ types: ["FRAME"], pluginData: { keys: [K.source] } }).filter((s) => s.getPluginData(K.source) === top.id).pop();
    const parts = sec?.findAllWithCriteria({ types: ["FRAME"], pluginData: { keys: [PD.role] } }) ?? [];
    const copy = parts.find((n) => roleOf(n) === "slot")?.children.find((n) => !n.name.startsWith("_"));
    const area = parts.find((n) => roleOf(n) === "annotations");
    const map = copy && pairs(top, copy);
    if (map && area && here.every((m) => map.has(m.d.targetId))) await addMarks(area, map, here);
    else await addScreen(doc, top); // none yet, or the screen changed since
  }
  return { text: `Screen copied into ${readDetails(doc).title}`, docs: targets.length > 0 };
}

// ---------- flows in docs (E2, E3, F13) ----------
type Edge = { a: SceneNode; b: SceneNode; d: ArrowData };
/**
 * Arrows between screens: a screen counts as connected when any object on it has an arrow. Arrows inside docs
 * don't count, they join copies.
 */
async function flowEdges(all: Item[]): Promise<Edge[]> {
  const out: Edge[] = [];
  for (const i of all.filter(isArrow)) {
    const [x, y] = [await nodeById(i.d.fromId), await nodeById(i.d.toId)];
    if (!x || !y || insideDoc(x) || insideDoc(y)) continue;
    const [a, b] = [topLevel(x), topLevel(y)];
    if (a !== b && pageOf(a) === pageOf(b)) out.push({ a, b, d: i.d });
  }
  return out;
}
/** Every screen joined to `start` by arrows, either way, in the order the arrows go. */
function flowOf(start: SceneNode, edges: Edge[]): SceneNode[] {
  const seen = new Set([start]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { a, b } of edges)
      if (seen.has(a) !== seen.has(b)) {
        seen.add(a).add(b);
        grew = true;
      }
  }
  const screens = readingOrder([...seen], abs);
  return flowOrder(screens, edges.filter((e) => seen.has(e.a)).map((e) => [e.a, e.b] as [SceneNode, SceneNode]));
}
async function annotated(top: SceneNode, all: Item[]): Promise<boolean> {
  for (const m of all.filter(isMarker)) {
    const t = await nodeById(m.d.targetId);
    if (t && within(t, top)) return true;
  }
  return false;
}
/** The flow in the doc's Flow section: copies of its screens, without annotations, and its arrows drawn again between them. */
async function addFlow(doc: FrameNode, screens: SceneNode[], edges: Edge[]): Promise<SceneNode> {
  const row = await flowRowOf(doc, `Flow: ${screens[0].name} → ${screens[screens.length - 1].name}`);
  const maps = new Map<SceneNode, Map<string, SceneNode>>();
  try {
    for (const s of screens) {
      const { copy, map } = bareCopy(s);
      addToFlow(row, copy);
      maps.set(s, map);
    }
    for (const { a, b, d } of edges.filter((e) => maps.has(e.a) && maps.has(e.b))) {
      const end = (top: SceneNode, id: string) => (maps.get(top)!.get(id) ?? maps.get(top)!.get(top.id)!) as SceneNode;
      await newArrow(end(a, d.fromId), end(b, d.toId), d.colour);
    }
  } catch (e) {
    for (const m of maps.values()) for (const c of m.values()) if (!c.removed && c.parent === row) c.remove();
    throw e;
  }
  return row.parent as FrameNode;
}

// ---------- flow arrows ----------
async function connect(a: SceneNode, b: SceneNode): Promise<Reply> {
  const pair = [a.id, b.id].sort().join();
  // either way round (handoff 03, Q-F2)
  if (scan(figma.currentPage).some((i) => isArrow(i) && [i.d.fromId, i.d.toId].sort().join() === pair)) return { text: `${a.name} → ${b.name} already has an arrow.`, note: NOTHING };
  await newArrow(a, b, prefs.flowColor);
  return { text: `Arrow added: ${a.name} → ${b.name}` };
}
async function newArrow(a: SceneNode, b: SceneNode, colour: string): Promise<VectorNode> {
  const v = figma.createVector();
  v.name = "Flow arrow";
  v.strokes = solid(colorByName(colour).hex);
  v.strokeWeight = ARROW_W;
  v.strokeJoin = "ROUND";
  figma.currentPage.appendChild(v);
  const d: ArrowData = { type: "arrow", fromId: a.id, toId: b.id, colour, ends: "", nodeId: v.id };
  write(v, d);
  await drawArrow(v, d, a, b);
  return v;
}

const endsKey = (a: SceneNode, b: SceneNode) => [abs(a), abs(b)].map((r) => [r.x, r.y, r.width, r.height].join()).join(" ");

/** Redrawn only when one of its two objects moved, so a changed routing setting leaves existing arrows alone (§5.3). */
async function drawArrow(v: VectorNode, d: ArrowData, a: SceneNode, b: SceneNode): Promise<void> {
  const ends = endsKey(a, b);
  if (d.ends === ends) return;
  const pts = options().routing === "direct" ? direct(abs(a), abs(b)) : around(abs(a), abs(b), topFrames(pageOf(v)!).filter((f) => !within(a, f) && !within(b, f)).map(abs));
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  await v.setVectorNetworkAsync({
    vertices: pts.map((p, i) => ({ x: p.x - minX, y: p.y - minY, strokeCap: i === pts.length - 1 ? "ARROW_LINES" : "NONE" })),
    segments: pts.slice(1).map((_, i) => ({ start: i, end: i + 1 })),
  });
  moveAbs(v, minX, minY);
  write(v, { ...d, ends });
}

/** Frames directly on the page or in its sections. */
function topFrames(parent: PageNode | SectionNode): SceneNode[] {
  return parent.children.flatMap((n) => (n.type === "SECTION" ? topFrames(n) : FRAME_LIKE.includes(n.type) && n.visible && !isOurs(n) ? [n] : []));
}

// ---------- layout: canvas and plugin agree again, objects and their notes stay together ----------
async function layout(): Promise<void> {
  if (!started) return;
  const page = figma.currentPage;
  let all = scan();
  const here = all.filter((i) => pageOf(i.node) === page);
  const cards = new Map(all.filter(isCard).map((i) => [i.d.id, i]));
  if (all.some((i) => !isArrow(i))) await fonts(); // texts are rewritten when values change

  for (const i of here.filter(isArrow)) {
    const a = await live(i.d.fromId, page);
    const b = await live(i.d.toId, page);
    if (i.node.removed) continue;
    if (!a || !b) {
      i.node.remove(); // a connected object was deleted
      continue;
    }
    const hex = hexOf(i.node as VectorNode);
    const colour = ANNOTATION_COLORS.find((c) => c.hex === hex)?.name ?? i.d.colour;
    if (colour !== i.d.colour) write(i.node, (i.d = { ...i.d, colour }));
    await drawArrow(i.node as VectorNode, i.d, a, b);
    setName(i.node, "Flow arrow");
    if ((i.node as VectorNode).strokeWeight === 2) (i.node as VectorNode).strokeWeight = ARROW_W; // drawn before E1; a weight set by hand stays
  }

  for (const i of here) {
    if (!isMarker(i) && !isFrame(i)) continue;
    const target = await live(i.d.targetId, page);
    if (i.node.removed) continue;
    if (!target || (isMarker(i) && !cards.has(i.d.annotationId))) {
      i.node.remove(); // its object or its note card was deleted
      continue;
    }
    glueOutline(i.node as Drawable, abs(target), i.d.ring);
    if (isFrame(i)) {
      setName(i.node, "Frame");
      const colour = colourOf(i.node) ?? i.d.colour;
      if (colour !== i.d.colour) write(i.node, (i.d = { ...i.d, colour }));
    }
  }

  all = all.filter((i) => !i.node.removed);
  for (const [id, i] of cards) if (i.node.removed) cards.delete(id);
  for (const { node, d } of cards.values()) {
    const marks = markersOf(all, d.id);
    const next: CardData = { ...d, title: layerText(node, "Title") ?? d.title, text: layerText(node, "Text") ?? d.text, colour: settle(d.colour, [node, ...marks.map((m) => m.node)].map(colourOf)) };
    if (marks.length) {
      const n = settle(d.number ?? 1, [node, ...marks.map((m) => m.node)].map(numberOf));
      Object.assign(next, { type: "annotation", number: n, markerIds: marks.map((m) => m.node.id) });
      for (const m of marks) {
        // a tab whose number is being typed (empty, "0") is left alone, else the half-typed value snaps back (C12)
        const shown = numberOf(m.node);
        setProps(m.node as Drawable, { Color: next.colour, ...(shown !== undefined && shown !== n ? { Number: pad2(n) } : {}) });
        setName(m.node, `Marker · ${n}`);
      }
      setName(node, `Annotation · ${n}`);
    } else {
      next.type = "note";
      delete next.number;
      delete next.markerIds;
      setName(node, `Note · ${/^Note (\d+)$/.exec(next.title)?.[1] ?? next.title}`);
    }
    if (JSON.stringify(next) !== JSON.stringify(d)) {
      write(node, next);
      // only what the plugin decides; hand-typed text stays exactly as typed
      setProps(node as Drawable, { Color: next.colour, Kind: kindOf(next), "Show number": next.type === "annotation", ...(next.number && !(d.type === "annotation" && numberOf(node) === undefined) && numberOf(node) !== next.number ? { Number: pad2(next.number) } : {}) });
      Object.assign(d, next);
      if (next.type === "note") (delete d.number, delete d.markerIds);
    }
    if (pageOf(node) === page && marks.length && !inColumn(node)) await followObject(node, marks[0].d.targetId);
  }
  sortColumns([...cards.values()]);

  const mine = [...cards.values()].filter((i) => i.d.by === me).map((i) => toNote(i.d));
  const list = reconcile(notes, known, new Set(cards.keys()), (id) => !!figma.root.getPluginData(K.gone + id));
  if (JSON.stringify(list) !== JSON.stringify(notes)) {
    notes = list;
    await saveNotes(); // before `known`, so a crash in between can't lose a note
  }
  if (JSON.stringify(mine) !== JSON.stringify(known)) await figma.clientStorage.setAsync(STORE.known(fileId), (known = mine));
}

/**
 * The card keeps its offset to its (first) object, wherever the person put it. Not when it already moved along
 * (both inside a moved section), else it would move twice.
 */
async function followObject(card: SceneNode, targetId: string): Promise<void> {
  const target = await live(targetId, pageOf(card)!);
  if (!target || card.removed) return;
  const r = abs(target);
  const now = absPos(card);
  const [id, pos] = card.getPluginData(K.objPos).split("|");
  const prev = id === targetId && pos ? parsePos(pos) : null;
  const d = prev && follow(prev, r, parsePos(card.getPluginData(K.cardPos)) ?? now, now);
  if (d) moveAbs(card, now.x + d.x, now.y + d.y);
  setData(card, K.objPos, `${targetId}|${posKey(r)}`);
  setData(card, K.cardPos, posKey(absPos(card)));
}

const inColumn = (card: SceneNode) => !!card.parent && roleOf(card.parent) === "annotations";
const inNotes = (card: SceneNode) => !!card.parent && roleOf(card.parent) === "notes";
/** Cards in a Screen section's annotation area, in number order. */
function sortColumns(cards: Item<CardData>[]): void {
  const columns = new Map<FrameNode, Item<CardData>[]>();
  for (const c of cards.filter((i) => inColumn(i.node))) columns.set(c.node.parent as FrameNode, [...(columns.get(c.node.parent as FrameNode) ?? []), c]);
  for (const [col, list] of columns) {
    const now = [...list].sort((a, b) => col.children.indexOf(a.node) - col.children.indexOf(b.node));
    const sorted = [...now].sort((a, b) => (a.d.number ?? Infinity) - (b.d.number ?? Infinity) || 0);
    if (sorted.some((c, i) => c !== now[i])) for (const c of sorted) col.appendChild(c.node);
  }
}

// ---------- reading what people changed by hand ----------
function prop(n: SceneNode, name: string): string | boolean | undefined {
  if (n.type !== "INSTANCE") return undefined;
  try {
    const props = n.componentProperties;
    const k = Object.keys(props).find((x) => x.split("#")[0] === name);
    return k ? (props[k].value as string | boolean) : undefined;
  } catch {
    return undefined; // main component deleted, or the set has errors
  }
}
const colourOf = (n: SceneNode): string | undefined => ANNOTATION_COLORS.find((c) => c.name === prop(n, "Color"))?.name;
function numberOf(n: SceneNode): number | undefined {
  if (prop(n, "Tab") === "None" || prop(n, "Show number") === false) return undefined;
  const v = Number(prop(n, "Number"));
  return Number.isInteger(v) && v > 0 ? v : undefined;
}
/** The text as shown on the card; "" when its layer is hidden (it then holds a placeholder), undefined when it is gone. */
function layerText(card: SceneNode, layer: string): string | undefined {
  const t = "findOne" in card ? card.findOne((x) => x.type === "TEXT" && x.name === layer) : null;
  return t ? (t.visible ? (t as TextNode).characters.trim() : "") : undefined;
}
function hexOf(v: VectorNode): string {
  const p = Array.isArray(v.strokes) ? (v.strokes[0] as Paint | undefined) : undefined;
  if (p?.type !== "SOLID") return "";
  return "#" + [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

const posKey = (r: Point) => `${r.x},${r.y}`;
const parsePos = (s: string): Point | null => {
  if (!s) return null;
  const [x, y] = s.split(",").map(Number);
  return { x, y };
};
function setData(n: SceneNode, k: string, v: string): void {
  if (n.getPluginData(k) !== v) n.setPluginData(k, v);
}

/** Set component properties by name ("Number"), whatever key suffix Figma gave them; skips unchanged ones. Fonts must be loaded. */
function setProps(i: Drawable, v: Record<string, string | boolean>): void {
  let props: ComponentProperties | undefined;
  try {
    props = i.type === "INSTANCE" ? i.componentProperties : undefined;
  } catch {
    /* handled below */
  }
  if (!props) {
    // Detached, main component deleted, or pasted from another file: set the named texts directly.
    for (const name of Object.keys(v)) {
      const t = i.findOne((n) => n.type === "TEXT" && n.name === name) as TextNode | null;
      const val = v[name];
      if (t && typeof val === "string" && t.characters !== val) t.characters = val;
    }
    return;
  }
  const p: Record<string, string | boolean> = {};
  for (const k of Object.keys(props)) {
    const name = k.split("#")[0];
    if (Object.prototype.hasOwnProperty.call(v, name) && props[k].value !== v[name]) p[k] = v[name];
  }
  if (Object.keys(p).length) (i as InstanceNode).setProperties(p);
}

// ---------- components ----------
type Fonts = { mono: FontName; bold: FontName; regular: FontName };
let fontsP: Promise<Fonts> | null = null;
/** The plugin's fonts are Google fonts, so Figma has them; Inter is the fallback. */
function fonts(): Promise<Fonts> {
  const load = async (f: FontName, fallback: FontName) => {
    try {
      await figma.loadFontAsync(f);
      return f;
    } catch {
      await figma.loadFontAsync(fallback);
      return fallback;
    }
  };
  fontsP ??= Promise.all([
    load({ family: "Red Hat Mono", style: "SemiBold" }, { family: "Inter", style: "Semi Bold" }),
    load({ family: "IBM Plex Sans", style: "SemiBold" }, { family: "Inter", style: "Semi Bold" }),
    load({ family: "IBM Plex Sans", style: "Regular" }, { family: "Inter", style: "Regular" }),
  ]).then(([mono, bold, regular]) => ({ mono, bold, regular }));
  return fontsP.catch((e) => {
    fontsP = null;
    throw e;
  });
}

type Side = (typeof SIDES)[number] | "None";
const KINDS = ["Annotation", "Note"] as const;
const kindOf = (d: CardData) => (d.type === "note" ? "Note" : "Annotation");
/** Component descriptions, shown in Figma's Assets panel and Dev Mode (C6). */
const CARD_HELP =
  "Made by the Spud plugin for notes and annotations. Create them from the plugin, then edit the title, text, number and colour right here on the canvas: Spud picks up the change. Move the card anywhere; an annotation's card keeps its distance to its object. Kind=Note is a plain note, Kind=Annotation is linked to an object. Deleting the card deletes the note.";
const OUTLINE_HELP =
  "Made by the Spud plugin: the outline around an annotated object, glued to it. The numbered tab can be moved and adjusted: pick its side with the Tab property, and type a new number into it; Spud updates the annotation. Tab=None is a frame (border only, no number). Don't detach it, or Spud stops keeping it on its object.";
type Comps = { outline: ComponentSetNode; card: ComponentSetNode };
/** Bump when the components change: both sets are rebuilt and everything drawn is moved onto them. */
const COMP_VERSION = "5";

/** The variant with these values, else the default one. */
function variant(set: ComponentSetNode, want: Record<string, string>): ComponentNode {
  const match = (set.children as ComponentNode[]).find((v) => Object.keys(want).every((k) => v.variantProperties?.[k] === want[k]));
  return match ?? set.defaultVariant;
}

/** The two component sets, made once per file on the "Annotation components" page. Loads the fonts. */
async function components(): Promise<Comps> {
  const f = await step("Couldn't load the annotation fonts", fonts);
  return step("Couldn't set up the annotation components", () => componentSets(f));
}
async function componentSets(f: Fonts): Promise<Comps> {
  const get = async (k: string) => {
    const id = figma.root.getPluginData(k);
    const n = id ? await figma.getNodeByIdAsync(id) : null;
    return n && !("removed" in n && n.removed) ? n : null;
  };
  const oldOutline = await get(K.outlineSet);
  const oldCard = await get(K.cardComp);
  if (oldOutline?.type === "COMPONENT_SET" && oldCard?.type === "COMPONENT_SET" && figma.root.getPluginData(K.compVersion) === COMP_VERSION)
    return { outline: oldOutline, card: oldCard };

  let page = figma.root.children.find((p) => p.name === "Annotation components");
  if (!page) {
    page = figma.createPage();
    page.name = "Annotation components";
  }
  const comps = { outline: outlineSet(f, page), card: cardSet(f, page) };
  comps.card.y = comps.outline.y + comps.outline.height + 200;
  repoint(comps);
  for (const n of [oldOutline, oldCard]) if (n && "remove" in n) n.remove();
  figma.root.setPluginData(K.outlineSet, comps.outline.id);
  figma.root.setPluginData(K.cardComp, comps.card.id);
  figma.root.setPluginData(K.compVersion, COMP_VERSION);
  return comps;
}

/** Move everything drawn in the file onto the new sets, keeping its content, tab side, size and place. */
function repoint(comps: Comps): void {
  const all = scan();
  // What was typed on the canvas while the plugin was closed wins: resetOverrides below would undo it (C12).
  for (const c of all.filter(isCard)) {
    const shown = [c.node, ...markersOf(all, c.d.id).map((m) => m.node)];
    c.d = { ...c.d, title: layerText(c.node, "Title") ?? c.d.title, text: layerText(c.node, "Text") ?? c.d.text, colour: settle(c.d.colour, shown.map(colourOf)) };
    if (c.d.type === "annotation") c.d.number = settle(c.d.number ?? 1, shown.map(numberOf));
    write(c.node, c.d);
  }
  const cards = new Map(all.filter(isCard).map((i) => [i.d.id, i.d]));
  for (const i of all) {
    if (isArrow(i)) continue;
    const { width, height } = i.node;
    if (isCard(i)) {
      const main = variant(comps.card, { Color: i.d.colour, Kind: kindOf(i.d) });
      let card = i.node;
      if (card.type === "INSTANCE") {
        card.swapComponent(main);
        card.resetOverrides();
      } else {
        // cards from before the card component are plain frames: replace them
        const now = main.createInstance();
        const parent = card.parent as PageNode | FrameNode;
        parent.insertChild(parent.children.indexOf(card), now);
        moveAbs(now, absPos(card).x, absPos(card).y);
        for (const k of [K.objPos, K.cardPos]) now.setPluginData(k, card.getPluginData(k));
        write(now, { ...i.d, nodeId: now.id });
        card.remove();
        card = now;
      }
      if (inColumn(card)) fitCard(card as InstanceNode);
      else if (card.width !== width) (card as InstanceNode).resize(width, card.height);
      showCard(card as InstanceNode, i.d);
    } else if (i.node.type === "INSTANCE") {
      const card = isMarker(i) ? cards.get(i.d.annotationId) : undefined;
      const tab = isFrame(i) ? "None" : String(prop(i.node, "Tab") ?? "Top");
      i.node.swapComponent(variant(comps.outline, { Tab: tab, Color: isFrame(i) ? i.d.colour : (card?.colour ?? "") }));
      i.node.resetOverrides(); // old per-instance colour overrides would hide the Color variant
      if (i.node.width !== width || i.node.height !== height) i.node.resize(width, height);
      if (card) setProps(i.node, { Number: pad2(card.number ?? 1) });
    }
  }
}

let readyP: Promise<void> | null = null;
/** Everything drawn before handoff 05 uses the new data and components. Reading annotations for a doc waits for this too. */
function ready(): Promise<void> {
  readyP ??= (async () => {
    await figma.loadAllPagesAsync();
    await identify();
    migrateData();
    if (figma.root.getPluginData(K.compVersion) !== COMP_VERSION && scan().some((i) => !isArrow(i))) await components();
  })();
  return readyP.catch((e) => {
    readyP = null;
    throw e;
  });
}

/** Handoff 03 annotations: one card, one marker. Their numbers, texts and places stay as they are. */
function migrateData(): void {
  for (const n of figma.root.findAllWithCriteria({ types: ["INSTANCE", "FRAME"], pluginData: { keys: [OLD.ann] } })) {
    const id = n.getPluginData(OLD.ann);
    if (!id || n.id.startsWith("I")) continue;
    const targetId = n.getPluginData(OLD.target);
    if (n.getPluginData(K.kind) === "outline") write(n, { type: "marker", annotationId: id, targetId, ring: 0, nodeId: n.id });
    else {
      write(n, {
        type: "annotation",
        id,
        title: layerText(n, "Title") ?? n.getPluginData(OLD.title),
        text: layerText(n, "Text") ?? n.getPluginData(OLD.text),
        colour: colourOf(n) ?? colorByName(n.getPluginData(OLD.color)).name,
        createdAt: new Date(Number(n.getPluginData(OLD.created)) || 0).toISOString(),
        by: me,
        number: parseInt(n.getPluginData(OLD.n), 10) || 1,
        nodeId: n.id,
      });
      const pos = n.getPluginData(K.objPos);
      if (pos && !pos.includes("|")) n.setPluginData(K.objPos, `${targetId}|${pos}`);
    }
    for (const k of [OLD.ann, OLD.target, OLD.created, OLD.n, OLD.title, OLD.text, OLD.color, K.kind]) n.setPluginData(k, "");
  }
  for (const v of figma.root.findAllWithCriteria({ types: ["VECTOR"], pluginData: { keys: [OLD.from] } })) {
    if (!v.getPluginData(OLD.from) || v.id.startsWith("I")) continue;
    const hex = hexOf(v);
    const d: ArrowData = { type: "arrow", fromId: v.getPluginData(OLD.from), toId: v.getPluginData(OLD.to), colour: ANNOTATION_COLORS.find((c) => c.hex === hex)?.name ?? "Yellow", ends: "", nodeId: v.id };
    // Still where it was drawn: keep its shape. Otherwise the next pass redraws it.
    const [a, b] = [d.fromId, d.toId].map((id) => pageOf(v)?.findOne((n) => n.id === id));
    if (a && b && v.getPluginData(OLD.route) === JSON.stringify(route(abs(a), abs(b)))) d.ends = endsKey(a, b);
    write(v, d);
    for (const k of [OLD.from, OLD.to, OLD.route, K.kind]) v.setPluginData(k, "");
  }
}

/** Variants Tab × Color; Tab=None is a frame (border only). The Number text property is shared by all. */
function outlineSet(f: Fonts, page: PageNode): ComponentSetNode {
  const variants: ComponentNode[] = [];
  ANNOTATION_COLORS.forEach((c, row) =>
    ([...SIDES, "None"] as const).forEach((side, col) => {
      const comp = figma.createComponent();
      comp.name = `Tab=${side}, Color=${c.name}`;
      comp.resize(200, 120);
      comp.x = col * 360;
      comp.y = row * 260;
      comp.fills = [];
      comp.clipsContent = false; // the tab sits outside the outline
      const outline = part(figma.createRectangle(), "Outline");
      comp.appendChild(outline);
      outline.resize(200, 120);
      outline.fills = [];
      outline.strokes = solid(c.hex);
      outline.constraints = { horizontal: "STRETCH", vertical: "STRETCH" };
      if (side !== "None") {
        const tab = autoFrame("Tab", "HORIZONTAL", 0, 0, c.hex);
        tab.appendChild(text("Number", f.mono, 32, c.on, "01"));
        comp.appendChild(tab);
      }
      page.appendChild(comp);
      styleVariant(comp, side);
      variants.push(comp);
    }),
  );
  const set = figma.combineAsVariants(variants, page);
  set.name = "Annotation outline";
  set.description = OUTLINE_HELP;
  set.setPluginData(K.kind, "component");
  const key = set.addComponentProperty("Number", "TEXT", "01");
  for (const v of set.children as ComponentNode[]) {
    const num = v.findOne((n) => n.name === "Number") as TextNode | null;
    if (num) num.componentPropertyReferences = { characters: key };
  }
  return set;
}

/** Variants Color × Kind (a Note is muted, D6); properties Number, Show number (off = plain note), Title, Show title, Text. Fonts must be loaded. */
function cardSet(f: Fonts, page: PageNode): ComponentSetNode {
  const variants = ANNOTATION_COLORS.flatMap((full, i) => KINDS.map((kind, row) => {
    const c = kind === "Note" ? { ...full, hex: muted(full.hex), on: CARD_BODY.text } : full;
    const card = autoFrame("Card", "VERTICAL", 0, 0, CARD_BODY.fill);
    card.itemSpacing = 0;
    card.counterAxisSizingMode = "FIXED";
    card.resize(CARD_W, card.height);
    card.strokes = solid(c.hex);
    card.strokeWeight = 2;
    card.strokeAlign = "INSIDE";
    card.cornerRadius = 8;
    card.clipsContent = true;
    const head = autoFrame("Header", "HORIZONTAL", 16, 8, c.hex);
    card.appendChild(head);
    head.layoutAlign = "STRETCH";
    head.primaryAxisSizingMode = "FIXED";
    head.itemSpacing = 12;
    head.appendChild(text("Number", f.mono, 32, c.on, "01"));
    const title = text("Title", f.bold, 32, c.on, "Title");
    head.appendChild(title);
    title.layoutGrow = 1;
    title.textAutoResize = "HEIGHT";
    const body = autoFrame("Body", "VERTICAL", 16, 12, null);
    card.appendChild(body);
    body.layoutAlign = "STRETCH";
    body.counterAxisSizingMode = "FIXED";
    const t = text("Text", f.regular, 20, CARD_BODY.text, "Description");
    body.appendChild(t);
    t.layoutAlign = "STRETCH";
    t.textAutoResize = "HEIGHT";
    page.appendChild(card);
    card.x = i * (CARD_W + 40);
    card.y = row * 400;
    const comp = figma.createComponentFromNode(card);
    comp.name = `Color=${full.name}, Kind=${kind}`;
    return comp;
  }));
  const set = figma.combineAsVariants(variants, page);
  set.name = "Annotation card";
  set.description = CARD_HELP;
  set.setPluginData(K.kind, "component");
  const num = set.addComponentProperty("Number", "TEXT", "01");
  const showNum = set.addComponentProperty("Show number", "BOOLEAN", true);
  const title = set.addComponentProperty("Title", "TEXT", "Title");
  const show = set.addComponentProperty("Show title", "BOOLEAN", true);
  const note = set.addComponentProperty("Text", "TEXT", "Description");
  for (const v of set.children as ComponentNode[]) {
    // children by name: createComponentFromNode may hand back new nodes
    const find = (name: string) => v.findOne((n) => n.name === name) as TextNode;
    find("Number").componentPropertyReferences = { characters: num, visible: showNum };
    find("Title").componentPropertyReferences = { characters: title, visible: show };
    find("Text").componentPropertyReferences = { characters: note };
  }
  return set;
}

/**
 * Outline 4px, radius 8; tab radius 6. Where tab and outline meet, both are square: the outline corner
 * at the tab and the tab's two corners on the outline side. Fonts must be loaded.
 */
function styleVariant(comp: ComponentNode, side: Side): void {
  const outline = comp.findChild((n) => n.name === "Outline") as RectangleNode;
  outline.strokeWeight = 4;
  outline.strokeAlign = "INSIDE"; // the tab then sits flush against the visible stroke
  const R = 8;
  const r = 6;
  outline.topLeftRadius = outline.topRightRadius = outline.bottomLeftRadius = outline.bottomRightRadius = R;
  if (side === "None") return;
  const tab = comp.findChild((n) => n.name === "Tab") as FrameNode;
  (tab.children[0] as TextNode).fontSize = 32;
  tab.paddingLeft = tab.paddingRight = 12;
  tab.paddingTop = tab.paddingBottom = 4;
  const corner = { Top: "topLeftRadius", Left: "topLeftRadius", Right: "topRightRadius", Bottom: "bottomRightRadius" } as const;
  outline[corner[side]] = 0;
  const square = {
    Top: ["bottomLeftRadius", "bottomRightRadius"],
    Bottom: ["topLeftRadius", "topRightRadius"],
    Left: ["topRightRadius", "bottomRightRadius"],
    Right: ["topLeftRadius", "bottomLeftRadius"],
  } as const;
  tab.topLeftRadius = tab.topRightRadius = tab.bottomLeftRadius = tab.bottomRightRadius = r;
  for (const k of square[side]) tab[k] = 0;
  const W = comp.width;
  const H = comp.height;
  const pos = {
    Top: { x: 0, y: -tab.height, h: "MIN", v: "MIN" },
    Right: { x: W, y: 0, h: "MAX", v: "MIN" },
    Bottom: { x: W - tab.width, y: H, h: "MAX", v: "MAX" },
    Left: { x: -tab.width, y: 0, h: "MIN", v: "MIN" },
  }[side];
  tab.x = pos.x;
  tab.y = pos.y;
  tab.constraints = { horizontal: pos.h as ConstraintType, vertical: pos.v as ConstraintType };
}

// ---------- docs ----------

/** Title and text of a card in a Notes section, as shown on the canvas. */
export function noteOn(n: SceneNode): { title: string; text: string } | null {
  const d = read(n);
  return d?.type === "note" || d?.type === "annotation" ? { title: layerText(n, "Title") ?? d.title, text: layerText(n, "Text") ?? d.text } : null;
}

/** Annotations linked to an object inside `root` (the Doc frame), in number order. */
export async function annotationsIn(root: SceneNode): Promise<Annotation[]> {
  await ready();
  const out: Annotation[] = [];
  const all = scan();
  for (const { node, d } of all.filter(isCard)) {
    if (d.type !== "annotation") continue;
    // shortcut: one entry per annotation, at its first object in this doc; revisit with the next documents round
    for (const m of markersOf(all, d.id)) {
      const path: string[] = [];
      let p = await figma.getNodeByIdAsync(m.d.targetId);
      for (; p && p !== root; p = p.parent) path.push(p.id);
      if (!p) continue;
      out.push({ n: pad2(d.number ?? 1), title: layerText(node, "Title") ?? d.title, text: layerText(node, "Text") ?? d.text, path });
      break;
    }
  }
  return out.sort((a, b) => a.n.localeCompare(b.n, undefined, { numeric: true }));
}

/** Nodes the plugin draws (arrows, outlines, cards, its components): never part of a doc's content. */
export const isPluginNode = (n: SceneNode): boolean => !!(n.getPluginData(DATA) || n.getPluginData(K.kind));

/**
 * PNG of `n` with the outlines (annotations and frames) of objects inside it, and arrows between them, drawn on top. The outlines live on the page,
 * not in the frame, so this exports a temporary group of copies and removes it again; the canvas is untouched.
 */
export async function exportWithOutlines(n: SceneNode, settings: ExportSettingsImage): Promise<Uint8Array> {
  await ready();
  const page = pageOf(n);
  // shortcut: sections can't be grouped, so a filled section exports without outlines; upgrade if docs need it
  if (!page || n.type === "SECTION") return n.exportAsync(settings);
  const outlines: SceneNode[] = [];
  for (const { node: o, d } of scan(page).filter((i): i is Item<MarkerData | FrameData> => isMarker(i) || isFrame(i))) {
    if (within(o, n)) continue; // one inside n is exported with it already
    const t = await figma.getNodeByIdAsync(d.targetId);
    if (t && within(t, n) && !o.removed) outlines.push(o);
  }
  // E5: a flow exports as one image, with the arrows between its screens
  for (const { node: v, d } of scan(page).filter(isArrow)) {
    if (within(v, n) || v.removed) continue;
    const [a, b] = [await figma.getNodeByIdAsync(d.fromId), await figma.getNodeByIdAsync(d.toId)];
    if (a && b && within(a, n) && within(b, n)) outlines.push(v);
  }
  if (!outlines.length) return n.exportAsync(settings);
  const copies: SceneNode[] = [];
  try {
    for (const src of [n, ...outlines]) {
      const c = src.clone();
      page.appendChild(c);
      c.setPluginData(DATA, "");
      c.setPluginData(PD.docId, ""); // not taken for a doc
      moveAbs(c, absPos(src).x, absPos(src).y);
      copies.push(c);
    }
    const g = figma.group(copies, page);
    g.name = "Spud export (temporary)";
    g.setPluginData(K.kind, "export"); // scan() skips everything inside
    return await g.exportAsync(settings);
  } finally {
    for (const c of copies) if (!c.removed) c.remove(); // the emptied group goes with them
  }
}

function within(n: BaseNode, ancestor: BaseNode): boolean {
  for (let p: BaseNode | null = n; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

// ---------- helpers ----------
function pageOf(n: BaseNode): PageNode | null {
  let p: BaseNode | null = n;
  while (p && p.type !== "PAGE") p = p.parent;
  return p;
}
async function nodeById(id: string): Promise<SceneNode | null> {
  const n = id ? await figma.getNodeByIdAsync(id) : null;
  return !n || ("removed" in n && n.removed) || n.type === "PAGE" || n.type === "DOCUMENT" ? null : (n as SceneNode);
}
/** The node if it still exists on `page`, else null. A layout pass names its page: the person may switch pages meanwhile. */
async function live(id: string, page = figma.currentPage): Promise<SceneNode | null> {
  const n = await nodeById(id);
  return n && pageOf(n) === page ? n : null;
}

/** Outermost frame-like ancestor below the page or a section; the object itself when there is none. */
function topLevel(n: SceneNode): SceneNode {
  let top = n;
  for (let p = n.parent; p && p.type !== "PAGE" && p.type !== "SECTION"; p = p.parent) if (FRAME_LIKE.includes(p.type)) top = p as SceneNode;
  return top;
}

function abs(n: SceneNode): Rect {
  const b = n.absoluteBoundingBox;
  if (b) return b;
  const [[, , x], [, , y]] = n.absoluteTransform;
  return { x, y, width: n.width, height: n.height };
}

/** Top-left in page coordinates (x/y are relative to the parent, e.g. a section). */
function absPos(n: SceneNode): Point {
  const [[, , x], [, , y]] = n.absoluteTransform;
  return { x, y };
}
/** Move to a page position, whatever the parent. */
function moveAbs(n: SceneNode, x: number, y: number): void {
  const a = absPos(n);
  move(n, n.x + x - a.x, n.y + y - a.y);
}

/** Figma rounds to 32-bit floats: an exact compare would rewrite, and so re-trigger documentchange, forever. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
function move(n: SceneNode, x: number, y: number): void {
  if (!near(n.x, x)) n.x = x;
  if (!near(n.y, y)) n.y = y;
}
const holds = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
function setName(n: SceneNode, name: string): void {
  if (n.name !== name) n.name = name;
}

function solid(hex: string): SolidPaint[] {
  const c = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [{ type: "SOLID", color: { r: c(1), g: c(3), b: c(5) } }];
}

function part<T extends SceneNode>(n: T, name: string): T {
  n.name = name;
  n.setPluginData(K.kind, "part");
  return n;
}

function autoFrame(name: string, dir: "HORIZONTAL" | "VERTICAL", padX: number, padY: number, fill: string | null): FrameNode {
  const f = part(figma.createFrame(), name);
  f.layoutMode = dir;
  f.primaryAxisSizingMode = "AUTO";
  f.counterAxisSizingMode = "AUTO";
  f.paddingLeft = f.paddingRight = padX;
  f.paddingTop = f.paddingBottom = padY;
  f.itemSpacing = 8;
  f.fills = fill ? solid(fill) : [];
  return f;
}

function text(name: string, font: FontName, size: number, color: string, chars: string): TextNode {
  const t = part(figma.createText(), name);
  t.fontName = font;
  t.fontSize = size;
  t.fills = solid(color);
  t.characters = chars;
  return t;
}
