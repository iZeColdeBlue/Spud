// The doc frame New doc builds, its sections (design handoff 05 §7) and its details. Touches the `figma` global,
// like figmaHost.ts. Section types and layer roles live in plugin data; layer names are the fallback.
// Layers named "_…" (edit hint, section tags, hints) are never exported (isSkipped).
import { DEFAULT_CANVAS_OPTIONS, EMPTY_DETAILS, type CanvasOptions, type DocDetails, type DocInfo, type InfoItem, type NewDoc } from "../messages";
import type { SectionType } from "../types";
import { WHAT, WHY } from "./extract";
import { parseMdLines, toMd, type ListType } from "./mdLines";
import { uuid } from "../uuid";

export const PD = {
  docId: "fds.docId",
  /** the doc's own node id, so a copy can be told from its original */
  nodeId: "fds.nodeId",
  section: "fds.docSection",
  role: "fds.docRole",
  placeholder: "fds.placeholder",
  details: "fds.docDetails",
  /** file-wide choices from Settings */
  options: "fds.companionOptions",
} as const;
const LABEL: Record<SectionType, string> = { table: "Table", screen: "Screen", "before-after": "Before and after", flow: "Flow", notes: "Notes", text: "Text" };
const TYPES = Object.keys(LABEL) as SectionType[];
const PH = { issue: "[ISSUE URL]", prototype: "[PROTOTYPE URL]", heading: "[Heading]", text: "[Text]", screen: "[Screen name]" };
const C = { text: "#0D1321", muted: "#5A6072", line: "#C9CCD3", head: "#EEF1F8", area: "#F4F5F7", hint: "#A9AEB9", white: "#FFFFFF" };
/** inside of the 1200px doc frame; the annotation area beside a screen; the gap between the two */
const INNER = 1072;
const BESIDE = 432;
const GAP = 40;
/** between the screens of a flow, room for its arrows; a flow screen is at most this tall */
const FLOW_GAP = 120;
const FLOW_H = 640;

export function canvasOptions(): CanvasOptions {
  const raw = figma.root.getPluginData(PD.options);
  return raw ? { ...DEFAULT_CANVAS_OPTIONS, ...JSON.parse(raw) } : DEFAULT_CANVAS_OPTIONS;
}

type Fonts = { mono: FontName; bold: FontName; regular: FontName };
let fontsP: Promise<Fonts> | null = null;
/** Google fonts, so Figma has them; Inter is the fallback. */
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

// ---------- tags ----------

export const roleOf = (n: BaseNode): string => ("getPluginData" in n ? n.getPluginData(PD.role) : "");
export function sectionOf(n: BaseNode): SectionType | undefined {
  if (!("getPluginData" in n)) return undefined;
  const raw = n.getPluginData(PD.section);
  if (raw) {
    try {
      return (JSON.parse(raw) as { type: SectionType }).type;
    } catch {
      /* fall through to the name */
    }
  }
  return TYPES.find((t) => n.name === `${LABEL[t]} · section`);
}
const roleNodes = (root: SceneNode): SceneNode[] =>
  "findAllWithCriteria" in root ? (root as FrameNode).findAllWithCriteria({ pluginData: { keys: [PD.role] } }) : [];
const firstRole = (root: SceneNode, role: string) => roleNodes(root).find((n) => roleOf(n) === role);

/** A doc built by New doc has a title layer; a Mark-as-doc doc keeps its details in plugin data. */
export const isBuilt = (doc: SceneNode) => !!firstRole(doc, "title");

/** Inside a doc frame (any ancestor carries a doc id). */
export function insideDoc(n: BaseNode): boolean {
  for (let p = n.parent; p && p.type !== "PAGE"; p = p.parent) if ("getPluginData" in p && p.getPluginData(PD.docId)) return true;
  return false;
}
/** Doc frames in the file or on a page; of several with the same id (a copy), the original. */
export function docNodes(root: DocumentNode | PageNode): SceneNode[] {
  const byId = new Map<string, SceneNode>();
  for (const n of root.findAllWithCriteria({ types: ["FRAME", "SECTION", "COMPONENT"], pluginData: { keys: [PD.docId] } })) {
    const id = n.getPluginData(PD.docId);
    if (id && (!byId.has(id) || n.getPluginData(PD.nodeId) === n.id)) byId.set(id, n);
  }
  return [...byId.values()];
}
export function findDoc(docId: string): FrameNode {
  const n = docNodes(figma.root).find((x) => x.getPluginData(PD.docId) === docId);
  if (!n) throw new Error("Doc frame not found.");
  return n as FrameNode;
}

const kids = (n: SceneNode) => ("children" in n ? n.children.filter((c) => !c.name.startsWith("_")) : []);
const sections = (doc: SceneNode, type?: SectionType) =>
  "findAllWithCriteria" in doc ? (doc as FrameNode).findAllWithCriteria({ types: ["FRAME"], pluginData: { keys: [PD.section] } }).filter((s) => !type || sectionOf(s) === type) : [];

/** "6 sections · 3 screens · 4 notes" on the doc card */
export function countDoc(doc: SceneNode): DocInfo["counts"] {
  const c = { sections: sections(doc).length, screens: 0, notes: 0 };
  for (const n of roleNodes(doc)) {
    const role = roleOf(n);
    const k = kids(n).length;
    if (role === "slot") c.screens += k ? 1 : 0;
    else if (role === "flow") c.screens += k;
    else if (role === "annotations" || role === "notes") c.notes += k;
  }
  return c;
}

// ---------- read ----------

export function readDetails(doc: SceneNode): { title: string; details: DocDetails } {
  const title = firstRole(doc, "title");
  if (!title) {
    let details = EMPTY_DETAILS;
    try {
      const raw = doc.getPluginData(PD.details);
      if (raw) {
        // before handoff 05 there were two fixed questions
        const { what, why, ...d } = JSON.parse(raw) as Partial<DocDetails> & { what?: string; why?: string };
        const old = [{ title: WHAT, text: what ?? "" }, { title: WHY, text: why ?? "" }].filter((i) => i.text.trim());
        details = { ...EMPTY_DETAILS, ...d, info: (d.info ?? old).map((i, n) => ({ ...i, id: String(n) })) };
      }
    } catch {
      /* unreadable: treat as empty */
    }
    return { title: doc.name, details };
  }
  const textOf = (role: string) => {
    const n = firstRole(doc, role);
    return n?.type === "TEXT" ? n : null;
  };
  const desc = textOf("description");
  return {
    title: (title as TextNode).characters.trim() || doc.name,
    details: {
      description: desc ? desc.characters : "",
      issues: issueRows(doc)
        .map((r) => urlCell(r)?.characters.trim() ?? "")
        .filter((u) => u && u !== PH.issue),
      info: textSections(doc)
        .filter((s) => !isGuide(s))
        .map(({ id, heading, body }) => ({ id, title: shown(heading), text: shown(body) ? readMd(body) : "" })),
    },
  };
}

type TextSection = { id: string; sec: FrameNode; heading?: TextNode; body: TextNode };
/** Text sections that still have their body layer. */
function textSections(doc: SceneNode): TextSection[] {
  return sections(doc, "text").flatMap((sec) => {
    const texts = roleNodes(sec).filter((n): n is TextNode => n.type === "TEXT");
    const heading = texts.find((n) => roleOf(n) === "heading");
    const body = texts.find((n) => ["what", "why", "body"].includes(roleOf(n)));
    return body ? [{ id: sectionId(sec), sec, heading, body }] : [];
  });
}
/** A text layer's content; "" while it holds its placeholder. */
const shown = (t: TextNode | undefined) => (t && t.characters.trim() !== t.getPluginData(PD.placeholder) ? t.characters.trim() : "");
const isGuide = (s: TextSection) => !shown(s.heading) && !shown(s.body);

function firstTable(doc: SceneNode): FrameNode | undefined {
  return roleNodes(doc).find((n) => roleOf(n) === "table") as FrameNode | undefined;
}
function issueRows(doc: SceneNode): FrameNode[] {
  const t = firstTable(doc);
  return t ? (t.children.filter((r) => roleOf(r) === "issue-row") as FrameNode[]) : [];
}
const urlCell = (row: FrameNode) => row.findAll((n) => n.type === "TEXT").pop() as TextNode | undefined;

/** Figma lists back to "1. …" / "- …" lines (Q-D1). */
function readMd(t: TextNode): string {
  const chars = t.characters;
  const segs = t.getStyledTextSegments(["listOptions"]);
  let pos = 0;
  return toMd(
    chars.split("\n").map((text) => {
      const seg = segs.find((s) => s.start <= pos && pos < Math.max(s.end, s.start + 1));
      pos += text.length + 1;
      return { text, list: (text && seg ? seg.listOptions.type : "NONE") as ListType };
    }),
  );
}

// ---------- write ----------

async function loadFontsOf(t: TextNode): Promise<void> {
  const names = t.characters.length ? t.getRangeAllFontNames(0, t.characters.length) : [t.fontName as FontName];
  await Promise.all(names.map((f) => figma.loadFontAsync(f)));
}

/** Markdown lines -> characters + real Figma list ranges (Q-D1). */
function writeMd(t: TextNode, md: string): void {
  const lines = parseMdLines(md);
  if (t.characters.length) t.setRangeListOptions(0, t.characters.length, { type: "NONE" });
  t.characters = lines.map((l) => l.text).join("\n");
  let pos = 0;
  for (const l of lines) {
    if (l.list !== "NONE" && l.text) t.setRangeListOptions(pos, pos + l.text.length, { type: l.list });
    pos += l.text.length + 1;
  }
}

/** Placeholder text is grey until it is replaced. */
function setCell(t: TextNode, value: string): void {
  const ph = t.getPluginData(PD.placeholder);
  t.characters = value || ph;
  t.fills = solid(value || !ph ? C.text : C.muted);
}

/**
 * Edit details → Save (§7). Writes into the tagged layers, or into plugin data for a Mark-as-doc doc.
 * Only what changed is written, so formatting done by hand survives. `removed`: Text sections to delete.
 */
export async function writeDetails(doc: FrameNode, title: string, d: DocDetails, removed: string[]): Promise<void> {
  if (doc.name !== title) doc.name = title;
  const titleNode = firstRole(doc, "title") as TextNode | undefined;
  if (!titleNode) {
    doc.setPluginData(PD.details, JSON.stringify({ ...d, info: d.info.filter((i) => i.title.trim() || i.text.trim()) }));
    return;
  }
  const f = await fonts();
  for (const t of roleNodes(doc)) if (t.type === "TEXT") await loadFontsOf(t);

  if (titleNode.characters !== title) titleNode.characters = title;

  const desc = firstRole(doc, "description") as TextNode | undefined;
  if (desc && !d.description.trim()) desc.remove();
  else if (desc) {
    if (desc.characters !== d.description) writeMd(desc, d.description);
  }
  else if (d.description.trim()) {
    const t = body(f, d.description, "description");
    insertAfter(doc, titleNode, t);
  }

  const rows = issueRows(doc);
  if (!rows.length && d.issues.length) {
    const sec = tableSection(f, d.issues, false);
    insertAfter(doc, (firstRole(doc, "description") as SceneNode | undefined) ?? titleNode, sec);
  } else if (rows.length) {
    const want = d.issues.length ? d.issues : [""]; // emptied: the row stays, back to [ISSUE URL]
    while (rows.length < want.length) {
      const last = rows[rows.length - 1];
      const table = last.parent as FrameNode;
      const copy = last.clone();
      table.insertChild(table.children.indexOf(last) + 1, copy);
      rows.push(copy);
    }
    rows.forEach((r, i) => (i < want.length ? setCell(urlCell(r)!, want[i]) : r.remove()));
  }

  const now = textSections(doc);
  for (const s of now) if (removed.includes(s.id)) s.sec.remove();
  for (const i of d.info) {
    const s = now.find((x) => x.id === i.id && !x.sec.removed);
    const heading = i.title.trim();
    if (!s) {
      if (!i.id && (heading || i.text.trim())) append(doc, textSection(f, i));
      continue;
    }
    if (heading !== shown(s.heading)) {
      if (!heading) s.heading!.remove();
      else if (s.heading) setCell(s.heading, heading);
      else insertAt(s.sec, s.sec.children.indexOf(s.body), headingText(f, heading));
    }
    if (i.text.trim() && i.text !== readMd(s.body)) {
      writeMd(s.body, i.text); // emptied: left alone (Q-D8)
      s.body.fills = solid(C.text);
    }
  }
}

// ---------- build (§6) ----------

/** Builds, places and returns the doc frame; the caller marks it as a doc. */
export async function buildDocFrame(d: NewDoc): Promise<FrameNode> {
  const f = await fonts();
  const doc = figma.createFrame();
  doc.name = d.title;
  doc.layoutMode = "VERTICAL";
  doc.resize(1200, 100);
  doc.primaryAxisSizingMode = "AUTO";
  doc.counterAxisSizingMode = "FIXED";
  doc.paddingLeft = doc.paddingRight = doc.paddingTop = doc.paddingBottom = 64;
  doc.itemSpacing = 48;
  doc.fills = solid(C.white);

  const page = figma.currentPage;
  const others = page.children.filter((n) => n !== doc);
  if (others.length) {
    doc.x = Math.max(...others.map((n) => n.x + n.width)) + 200;
    doc.y = Math.min(...others.map((n) => n.y));
  } else {
    doc.x = Math.round(figma.viewport.center.x - 600);
    doc.y = Math.round(figma.viewport.center.y);
  }

  const hint = hintBox("_Edit hint", 0, 0);
  append(doc, hint);
  append(hint, text(f.mono, 12, "This doc is yours to edit. Move, resize, restyle or delete anything; the plugin keeps track of every section. Not exported. Delete this hint any time.", "Hint", C.muted));
  append(doc, tag(text(f.mono, 40, d.title.trim(), "Title"), "title"));
  if (d.description.trim()) append(doc, body(f, d.description, "description"));

  const want = (t: SectionType) => d.sections.includes(t);
  if (want("table") || d.issues.length) append(doc, tableSection(f, d.issues, want("table")));
  if (want("screen")) append(doc, screenSection(f, "", canvasOptions().layout === "below"));
  if (want("before-after")) append(doc, compareSection(f));
  if (want("flow")) append(doc, flowSection(f));
  if (want("notes")) append(doc, notesSection(f));
  for (const i of d.info) if (i.title.trim() || i.text.trim()) append(doc, textSection(f, i));
  if (want("text")) append(doc, textSection(f, { title: "", text: "" }, true));
  return doc;
}

function tableSection(f: Fonts, issues: string[], prototype: boolean): FrameNode {
  const sec = section(f, "table");
  append(sec, headingText(f, "Links"));
  const table = tag(stack("Table", "VERTICAL", 0), "table");
  append(sec, table);
  const row = (label: string, value: string, ph: string, role = "row", head = false) => {
    const r = tag(stack(head ? "Header" : label, "HORIZONTAL", 0), role);
    append(table, r);
    const cell = (s: string, w: number | null, p?: string) => {
      const c = stack("Cell", "VERTICAL", 0);
      c.paddingLeft = c.paddingRight = 16;
      c.paddingTop = c.paddingBottom = 12;
      c.fills = solid(head ? C.head : C.white);
      c.strokes = solid(C.line);
      c.strokeWeight = 1;
      append(r, c, w === null);
      if (w) {
        c.layoutSizingHorizontal = "FIXED";
        c.resize(w, c.height);
      }
      const t = text(head ? f.bold : f.regular, 16, s, s);
      if (p) {
        t.setPluginData(PD.placeholder, p);
        setCell(t, s);
      }
      append(c, t);
    };
    cell(label, 240);
    cell(value, null, ph || undefined);
  };
  row("Link", "URL", "", "header", true);
  for (const i of issues.length ? issues : [""]) row("Issue", i, PH.issue, "issue-row");
  if (prototype) row("Prototype", "", PH.prototype);
  append(sec, text(f.regular, 14, "Link to the task this design belongs to, e.g. a GitHub issue or a Jira ticket. Optional.", "_Issue hint", C.muted));
  return sec;
}

/** A screen and its annotations (§7.2 C, D). Without a name it is the empty guide New doc adds. */
function screenSection(f: Fonts, name: string, below: boolean): FrameNode {
  const sec = section(f, "screen", name ? `Screen · ${below ? "landscape" : "portrait"}` : undefined);
  append(sec, headingText(f, name, PH.screen));
  const row = stack("Screen", "HORIZONTAL", GAP);
  append(sec, row);
  row.appendChild(slotFrame(f, 360, 480, "Select a frame and use Add to documentation, or place a screen here.")); // hugs its content: the placed screen
  const area = tag(stack("Annotations", "VERTICAL", 16), "annotations");
  area.paddingLeft = area.paddingRight = area.paddingTop = area.paddingBottom = 16;
  area.fills = solid(C.area);
  area.cornerRadius = 6;
  append(row, area);
  const hint = hintBox("_Annotations hint", 0, 0);
  area.appendChild(hint);
  hint.appendChild(text(f.regular, 16, "Annotations appear here", "Hint", C.muted));
  arrange(sec, below);
  return sec;
}

/** Annotations in a column beside the screen, or in a row below it. */
function arrange(sec: FrameNode, below: boolean): void {
  const area = roleNodes(sec).find((n) => roleOf(n) === "annotations") as FrameNode | undefined;
  const row = area?.parent as FrameNode | undefined;
  if (!area || !row || row === sec) return;
  row.layoutMode = below ? "VERTICAL" : "HORIZONTAL";
  row.itemSpacing = below ? 16 : GAP;
  row.layoutSizingHorizontal = "FILL";
  row.layoutSizingVertical = "HUG";
  if (!below && area.layoutWrap === "WRAP") area.layoutWrap = "NO_WRAP"; // wrapping is for rows only
  area.layoutMode = below ? "HORIZONTAL" : "VERTICAL";
  if (below) {
    area.layoutWrap = "WRAP";
    area.counterAxisSpacing = 16;
    area.layoutSizingHorizontal = "FILL";
  } else {
    area.layoutSizingHorizontal = "FIXED";
    area.resize(BESIDE, area.height);
  }
  area.layoutSizingVertical = "HUG";
  for (const c of kids(area)) if (c.type === "INSTANCE") fitCard(c);
}
/** Settings › Screen layout changed: every Screen section is laid out again, not only new ones (C4). */
export function arrangeScreens(root: DocumentNode | PageNode): void {
  const { layout } = canvasOptions();
  for (const doc of docNodes(root))
    for (const sec of sections(doc, "screen")) {
      const slot = roleNodes(sec).find((n) => roleOf(n) === "slot");
      const screen = slot && kids(slot)[0];
      arrange(sec, layout === "below" || (layout === "auto" && !!screen && screen.width > screen.height));
    }
}
/** Width of an annotation card in its area: the whole column, or a third of the row. */
export function fitCard(card: InstanceNode): void {
  const area = card.parent as FrameNode;
  if (area.layoutMode === "HORIZONTAL") {
    card.layoutSizingHorizontal = "FIXED";
    card.resize(Math.max(280, Math.floor((area.width - 64) / 3)), card.height);
    card.layoutSizingVertical = "HUG";
  } else card.layoutSizingHorizontal = "FILL";
}

/** Before and after (§7.2 E). */
function compareSection(f: Fonts): FrameNode {
  const sec = section(f, "before-after");
  append(sec, headingText(f, "Before and after"));
  const row = stack("Screens", "HORIZONTAL", 32);
  append(sec, row);
  for (const label of ["Before", "After"]) {
    const col = tag(stack(label, "VERTICAL", 8), "compare");
    row.appendChild(col);
    col.appendChild(tag(text(f.mono, 16, label, "Label", C.muted), "label"));
    col.appendChild(slotFrame(f, (INNER - 32) / 2, 320, `Place the screen ${label.toLowerCase()} the change here.`));
  }
  return sec;
}
/** Screens in a row that wraps (§7.2 F), joined by the plugin's flow arrows. */
function flowSection(f: Fonts, name = "Flow"): FrameNode {
  const sec = section(f, "flow");
  append(sec, headingText(f, name));
  const row = tag(stack("Screens", "HORIZONTAL", FLOW_GAP), "flow");
  append(sec, row);
  row.layoutWrap = "WRAP";
  row.counterAxisSpacing = FLOW_GAP;
  row.appendChild(guide(f, "_Flow hint", 480, 320, "Place screens here side by side, then join them with Flow arrow in the plugin."));
  return sec;
}
/** The only section without auto layout (§7.2 G): notes can go anywhere in it. */
function notesSection(f: Fonts): FrameNode {
  const sec = section(f, "notes");
  append(sec, headingText(f, "Notes"));
  const area = tag(hintBox("Notes", 0, 0), "notes");
  area.layoutMode = "NONE";
  area.resize(INNER, 320);
  area.clipsContent = false;
  append(sec, area);
  const hint = text(f.regular, 16, "Add notes with Add to documentation, or type here.", "_Notes hint", C.muted);
  area.appendChild(hint);
  hint.x = hint.y = 24;
  return sec;
}
/** Placeholders only for an empty part of a `guide`, or for a heading that still has no text. */
function textSection(f: Fonts, i: InfoItem, guide = false): FrameNode {
  const sec = section(f, "text");
  if (guide || i.title.trim()) append(sec, headingText(f, i.title.trim(), guide ? PH.heading : ""));
  const b = body(f, i.text, "body");
  append(sec, b);
  if (!i.text.trim()) {
    b.setPluginData(PD.placeholder, PH.text);
    setCell(b, "");
  }
  return sec;
}
function headingText(f: Fonts, s: string, ph = ""): TextNode {
  const t = tag(text(f.mono, 24, s, "Heading"), "heading");
  if (ph) {
    t.setPluginData(PD.placeholder, ph);
    setCell(t, s);
  }
  return t;
}
function slotFrame(f: Fonts, w: number, h: number, hint: string): FrameNode {
  const slot = tag(stack("Screen slot", "VERTICAL", 0), "slot");
  slot.appendChild(guide(f, "_Screen hint", w, h, hint));
  return slot;
}
function guide(f: Fonts, name: string, w: number, h: number, hint: string): FrameNode {
  const b = hintBox(name, w, h);
  b.primaryAxisAlignItems = b.counterAxisAlignItems = "CENTER";
  append(b, centered(text(f.regular, 14, hint, "Hint", C.muted)));
  return b;
}

// ---------- Add to documentation (§6.4) ----------

/** New Screen section with `copy` in it, scaled down to fit. `marked`: the screen itself has an outline, which needs room for its tab. */
export async function addScreenSection(doc: FrameNode, copy: SceneNode, name: string, marked: boolean): Promise<{ sec: FrameNode; area: FrameNode }> {
  const f = await fonts();
  const { layout } = canvasOptions();
  const below = layout === "below" || (layout === "auto" && copy.width > copy.height);
  const sec = screenSection(f, name, below);
  try {
    const slot = roleNodes(sec).find((n) => roleOf(n) === "slot") as FrameNode;
    if (marked) {
      slot.paddingTop = 64;
      slot.paddingLeft = slot.paddingRight = slot.paddingBottom = 24;
    }
    const room = (below ? innerWidth(doc) : innerWidth(doc) - GAP - BESIDE) - (marked ? 48 : 0);
    if (copy.width > room && "rescale" in copy) copy.rescale(room / copy.width);
    slot.appendChild(copy);
    const empty = sections(doc, "screen").find((s) => s.parent === doc && isEmptyScreen(s));
    const after = doc.children.filter((n) => ["screen", "table"].includes(sectionOf(n) ?? "")).pop();
    placeSection(doc, sec, empty ?? after);
    if (empty) empty.remove();
    syncHints(sec);
  } catch (e) {
    sec.remove();
    throw e;
  }
  return { sec, area: roleNodes(sec).find((n) => roleOf(n) === "annotations") as FrameNode };
}
/** Row of the doc's empty Flow section, or of a new one after the screens (E2, F13). */
export async function flowRowOf(doc: FrameNode, name: string): Promise<FrameNode> {
  const row = (sec: SceneNode) => roleNodes(sec).find((n) => roleOf(n) === "flow") as FrameNode | undefined;
  const empty = sections(doc, "flow").find((s) => s.parent === doc && row(s) && !kids(row(s)!).length);
  if (empty) return row(empty)!;
  const sec = flowSection(await fonts(), name);
  placeSection(doc, sec, doc.children.filter((n) => ["screen", "table", "flow"].includes(sectionOf(n) ?? "")).pop());
  return row(sec)!;
}
/** A screen into a flow row, scaled down to fit. */
export function addToFlow(row: FrameNode, copy: SceneNode): void {
  const k = Math.min(1, FLOW_H / copy.height, INNER / copy.width);
  if (k < 1 && "rescale" in copy) copy.rescale(k);
  row.appendChild(copy);
  syncHints(row.parent as FrameNode);
}
/** The doc's Notes section; made when there is none. */
export async function notesAreaOf(doc: FrameNode): Promise<FrameNode> {
  const find = () => roleNodes(doc).find((n) => roleOf(n) === "notes") as FrameNode | undefined;
  if (!find()) placeSection(doc, notesSection(await fonts()));
  return find()!;
}

const innerWidth = (doc: FrameNode) => (doc.layoutMode === "VERTICAL" ? Math.max(800, doc.width - doc.paddingLeft - doc.paddingRight) : INNER);

/** Nothing in it but the guide: no screen, no annotation, nothing typed. */
function isEmptyScreen(sec: FrameNode): boolean {
  const content = (n: SceneNode): boolean =>
    n.type === "TEXT" ? n.characters.trim() !== n.getPluginData(PD.placeholder) : n.type === "FRAME" ? kids(n).some(content) : true;
  return !content(sec);
}

/** After `ref`, or last. A marked frame without auto layout (or a section) gets it below its content, and grows. */
function placeSection(doc: FrameNode, sec: FrameNode, ref?: SceneNode): void {
  if (doc.layoutMode === "VERTICAL") return ref ? insertAt(doc, doc.children.indexOf(ref) + 1, sec) : append(doc, sec);
  const others = [...doc.children];
  doc.appendChild(sec);
  sec.counterAxisSizingMode = "FIXED";
  sec.resize(INNER, sec.height);
  sec.primaryAxisSizingMode = "AUTO";
  if (doc.layoutMode === "HORIZONTAL" || doc.layoutMode === "GRID") return;
  sec.x = others.length ? Math.max(24, Math.min(...others.map((n) => n.x))) : 64;
  sec.y = others.length ? Math.max(...others.map((n) => n.y + n.height)) + 48 : 64;
  growTo(doc, sec);
}
/** Make a frame without auto layout big enough for `child`. */
export function growTo(parent: FrameNode, child: SceneNode): void {
  const w = Math.max(parent.width, child.x + child.width + 24);
  const h = Math.max(parent.height, child.y + child.height + 24);
  if (w > parent.width || h > parent.height) parent.resizeWithoutConstraints(w, h);
}

function body(f: Fonts, md: string, role: string): TextNode {
  const t = tag(text(f.regular, 16, "", role === "description" ? "Description" : "Text"), role);
  writeMd(t, md);
  return t;
}

// ---------- hints: hidden while their slot, row or area has content ----------

/**
 * Show or hide the hints under `root`. Only writes when something changes. A screen placed by hand into an
 * empty Screen section also picks that section's layout by its shape.
 */
export function syncHints(root: PageNode | FrameNode): void {
  for (const n of root.findAllWithCriteria({ types: ["FRAME"], pluginData: { keys: [PD.role] } })) {
    if (!["slot", "annotations", "flow", "notes"].includes(roleOf(n))) continue;
    const hint = n.children.find((c) => c.name.startsWith("_") && c.name.endsWith("hint"));
    if (!hint) continue;
    const content = n.children.filter((c) => c !== hint);
    if (hint.visible === !content.length) continue;
    hint.visible = !content.length;
    if (roleOf(n) !== "slot" || !content.length) continue;
    const sec = screenSectionOf(n);
    const { layout } = canvasOptions();
    if (sec) arrange(sec, layout === "below" || (layout === "auto" && content[0].width > content[0].height));
  }
}
function screenSectionOf(slot: BaseNode): FrameNode | null {
  for (let s: BaseNode | null = slot.parent; s && s.type !== "PAGE"; s = s.parent) if (sectionOf(s) === "screen") return s as FrameNode;
  return null;
}

/** Keep the hints in step while people place or remove screens and annotations. */
export function watchHints(onError: (e: unknown) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  figma.on("documentchange", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        syncHints(figma.currentPage);
      } catch (e) {
        onError(e);
      }
    }, 300);
  });
}

/** The annotation column of the Screen section whose slot holds `target`, if any (§6.4). */
export function annotationColumnFor(target: BaseNode): FrameNode | null {
  for (let p = target.parent; p && p.type !== "PAGE"; p = p.parent) {
    if (roleOf(p) !== "slot") continue;
    const sec = screenSectionOf(p);
    return sec ? ((roleNodes(sec).find((n) => roleOf(n) === "annotations") as FrameNode) ?? null) : null;
  }
  return null;
}

function sectionId(s: SceneNode): string {
  try {
    return (JSON.parse(s.getPluginData(PD.section)) as { id?: string }).id ?? "";
  } catch {
    return "";
  }
}

/** A duplicated section keeps its type and gets a new id (§6.3). */
export function fixSectionIds(doc: SceneNode): void {
  if (!("findAllWithCriteria" in doc)) return;
  const seen = new Set<string>();
  for (const s of (doc as FrameNode).findAllWithCriteria({ pluginData: { keys: [PD.section] } })) {
    const type = sectionOf(s);
    let id = sectionId(s);
    if (!type) continue;
    if (!id || seen.has(id)) s.setPluginData(PD.section, JSON.stringify({ type, id: (id = uuid()) }));
    seen.add(id);
  }
}

// ---------- node helpers ----------

function solid(hex: string): SolidPaint[] {
  const c = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [{ type: "SOLID", color: { r: c(1), g: c(3), b: c(5) } }];
}
function tag<T extends SceneNode>(n: T, role: string): T {
  n.setPluginData(PD.role, role);
  return n;
}
function section(f: Fonts, type: SectionType, label = LABEL[type]): FrameNode {
  const s = stack(`${LABEL[type]} · section`, "VERTICAL", 16);
  s.setPluginData(PD.section, JSON.stringify({ type, id: uuid() }));
  const t = stack("_Section tag", "HORIZONTAL", 0);
  t.paddingLeft = t.paddingRight = 8;
  t.paddingTop = t.paddingBottom = 2;
  t.cornerRadius = 4;
  t.fills = solid(C.head);
  t.appendChild(text(f.mono, 11, label.toUpperCase(), "Tag", C.muted));
  s.appendChild(t);
  return s;
}
function stack(name: string, dir: "HORIZONTAL" | "VERTICAL", gap: number): FrameNode {
  const s = figma.createFrame();
  s.name = name;
  s.layoutMode = dir;
  s.primaryAxisSizingMode = "AUTO";
  s.counterAxisSizingMode = "AUTO";
  s.itemSpacing = gap;
  s.fills = [];
  s.clipsContent = false;
  return s;
}
function hintBox(name: string, w: number, h: number): FrameNode {
  const b = stack(name, "VERTICAL", 8);
  b.paddingLeft = b.paddingRight = b.paddingTop = b.paddingBottom = 16;
  b.strokes = solid(C.hint);
  b.strokeWeight = 1;
  b.dashPattern = [6, 4];
  b.cornerRadius = 4;
  if (w) {
    b.primaryAxisSizingMode = b.counterAxisSizingMode = "FIXED";
    b.resize(w, h);
  }
  return b;
}
function text(font: FontName, size: number, chars: string, name: string, color = C.text): TextNode {
  const t = figma.createText();
  t.name = name;
  t.fontName = font;
  t.fontSize = size;
  t.fills = solid(color);
  t.characters = chars;
  return t;
}
function centered(t: TextNode): TextNode {
  t.textAlignHorizontal = "CENTER";
  return t;
}
/** Append into an auto-layout parent; texts and sections fill its width, wrapping text grows in height. */
function append(parent: FrameNode, n: SceneNode, fill = true): void {
  parent.appendChild(n);
  if (n.type === "TEXT") n.textAutoResize = "HEIGHT";
  if (fill && "layoutSizingHorizontal" in n) n.layoutSizingHorizontal = "FILL";
}
function insertAfter(parent: FrameNode, ref: SceneNode, n: SceneNode): void {
  insertAt(parent, parent.children.indexOf(ref) + 1, n);
}
function insertAt(parent: FrameNode, i: number, n: SceneNode): void {
  parent.insertChild(i, n);
  if (n.type === "TEXT") n.textAutoResize = "HEIGHT";
  if ("layoutSizingHorizontal" in n) n.layoutSizingHorizontal = "FILL";
}
