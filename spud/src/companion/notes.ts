// Companion v2 data (design handoff 05 §6): what each canvas object stores, plus the numbering rules.
// No Figma dependency, tested. Canvas objects keep it as JSON in the `companion` plugin data.

/** A note, wherever it is: in a person's private list, plain on the canvas, or an annotation. */
export type Note = { id: string; title: string; text: string; /** an ANNOTATION_COLORS name */ colour: string; /** ISO date */ createdAt: string };

/** `nodeId`: the node's own id when it was drawn, so a copy can be told from its original. */
type Drawn = { nodeId: string };
export type CardData = Drawn &
  Note & {
    type: "note" | "annotation";
    /** random id of the person whose list it returns to when the card is deleted by hand; "" = nobody (a copy) */
    by: string;
    /** made by Add to documentation: the id of the note it was copied from. Editable, but not in the Notes tab. */
    copy?: string;
    /** annotations only */
    number?: number;
    markerIds?: string[];
  };
/** `ring`: 0 = closest to the object. Several outlines on one object nest outwards, so all stay visible. */
export type MarkerData = Drawn & { type: "marker"; annotationId: string; targetId: string; ring: number };
export type FrameData = Drawn & { type: "frame"; targetId: string; colour: string; ring: number };
/** `ends`: where the two objects were when the arrow was drawn; it is redrawn only when that changes. */
export type ArrowData = Drawn & { type: "arrow"; fromId: string; toId: string; colour: string; ends: string };
export type CompanionData = CardData | MarkerData | FrameData | ArrowData;

export type Numbering = "frame" | "page" | "colour";
export type Routing = "direct" | "around";

const max = (ns: number[]) => ns.reduce((a, b) => Math.max(a, b), 0);

/** "Note 05": one above the highest default title in use. */
export const nextTitle = (titles: string[]): string =>
  `Note ${String(max(titles.map((t) => Number(/^Note (\d+)$/.exec(t)?.[1] ?? 0))) + 1).padStart(2, "0")}`;

/** Number for a new annotation (§5.2). `frame` = the top-level frame of the first linked object. */
export function nextNumber(by: Numbering, used: { number: number; frame: string; colour: string }[], at: { frame: string; colour: string }): number {
  return max(used.filter((u) => by === "page" || u[by] === at[by]).map((u) => u.number)) + 1;
}

/**
 * New numbers for existing annotations after the numbering setting changed (C1). `group`: what counts on its own
 * under the new setting (a frame, a page, a page and colour). In reading order of their frames, then by old number.
 */
export function renumber(list: { id: string; group: string; frame: number; number: number; createdAt: string }[]): Map<string, number> {
  const next = new Map<string, number>();
  const count = new Map<string, number>();
  const sorted = [...list].sort((a, b) => a.frame - b.frame || a.number - b.number || a.createdAt.localeCompare(b.createdAt));
  for (const a of sorted) {
    const n = (count.get(a.group) ?? 0) + 1;
    count.set(a.group, n);
    next.set(a.id, n);
  }
  return next;
}

/** A value shown by several canvas layers: the one changed by hand wins over the stored one (§3.10). */
export const settle = <T>(stored: T, seen: (T | undefined)[]): T => seen.find((v): v is T => v !== undefined && v !== stored) ?? stored;

/**
 * A person's private list after a look at the canvas: a card of theirs that disappeared without the plugin's
 * Delete comes back (Q-J4); a note that is on the canvas (again, after undo) leaves the list.
 */
export function reconcile(priv: Note[], known: Note[], onCanvas: Set<string>, deleted: (id: string) => boolean): Note[] {
  const lost = known.filter((k) => !onCanvas.has(k.id) && !deleted(k.id) && !priv.some((n) => n.id === k.id));
  return [...lost, ...priv].filter((n) => !onCanvas.has(n.id));
}
