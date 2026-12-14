// Pure canvas geometry for Flow arrows and annotation layout (no Figma dependency, tested).
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/**
 * Elbow route from frame A to frame B between the closest pair of sides (HANDOFF-03 §4.1).
 * The axis with the larger gap wins; overlapping frames get a straight centre-to-centre line.
 */
export function route(a: Rect, b: Rect): Point[] {
  const hGap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const vGap = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  const ac = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const bc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  if (hGap <= 0 && vGap <= 0) return [ac, bc];
  if (hGap >= vGap) {
    const right = b.x >= a.x + a.width;
    const s = { x: right ? a.x + a.width : a.x, y: ac.y };
    const e = { x: right ? b.x : b.x + b.width, y: bc.y };
    if (s.y === e.y) return [s, e];
    const mx = (s.x + e.x) / 2;
    return [s, { x: mx, y: s.y }, { x: mx, y: e.y }, e];
  }
  const down = b.y >= a.y + a.height;
  const s = { x: ac.x, y: down ? a.y + a.height : a.y };
  const e = { x: bc.x, y: down ? b.y : b.y + b.height };
  if (s.x === e.x) return [s, e];
  const my = (s.y + e.y) / 2;
  return [s, { x: s.x, y: my }, { x: e.x, y: my }, e];
}

export const OUTLINE_GAP = 10;
export const CARD_GAP_X = 40;
export const CARD_GAP_Y = 16;

/**
 * Where a new card goes in the column right of its top-level frame: level with its object, pushed down
 * below any card already there that it would overlap.
 */
export function placeCard(objectY: number, height: number, column: { y: number; height: number }[]): number {
  let y = objectY;
  for (const c of [...column].sort((a, b) => a.y - b.y))
    if (y < c.y + c.height + CARD_GAP_Y && c.y < y + height + CARD_GAP_Y) y = c.y + c.height + CARD_GAP_Y;
  return y;
}

/** First free spot for a card in an area `width` wide: left to right, then down (Notes section). */
export function freeSpot(size: { width: number; height: number }, width: number, taken: Rect[]): Point {
  const PAD = 24;
  for (let y = PAD; ; y += PAD)
    for (let x = PAD; x === PAD || x + size.width + PAD <= width; x += size.width + PAD)
      if (!taken.some((r) => x < r.x + r.width + PAD && r.x < x + size.width + PAD && y < r.y + r.height + PAD && r.y < y + size.height + PAD)) return { x, y };
}

/** Row by row, left to right. A box starts a new row when its top is below the middle of the row's first box. */
export function readingOrder<T>(items: T[], rect: (t: T) => Rect): T[] {
  const rows: { mid: number; boxes: { t: T; r: Rect }[] }[] = [];
  for (const b of items.map((t) => ({ t, r: rect(t) })).sort((a, b) => a.r.y - b.r.y)) {
    const row = rows[rows.length - 1];
    if (row && b.r.y <= row.mid) row.boxes.push(b);
    else rows.push({ mid: b.r.y + b.r.height / 2, boxes: [b] });
  }
  return rows.flatMap((row) => row.boxes.sort((a, b) => a.r.x - b.r.x).map((b) => b.t));
}

/**
 * Screens of a flow in the order the arrows go (E2): a screen comes after every screen with an arrow to it.
 * `items` in reading order, which breaks ties and cycles.
 */
export function flowOrder<T>(items: T[], arrows: [T, T][]): T[] {
  const into = new Map(items.map((t) => [t, 0]));
  for (const [, b] of arrows) into.set(b, (into.get(b) ?? 0) + 1);
  const left = [...items];
  const out: T[] = [];
  while (left.length) {
    const next = left.find((t) => into.get(t) === 0) ?? left[0];
    left.splice(left.indexOf(next), 1);
    out.push(next);
    for (const [a, b] of arrows) if (a === next) into.set(b, (into.get(b) ?? 0) - 1);
  }
  return out;
}

export const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * How far a card must move to keep following its object (absolute positions, before and now).
 * null when the object stayed put, or the card already moved by the same amount (it shares a moved parent, e.g. a section).
 */
export function follow(objPrev: Point, objNow: Point, cardPrev: Point, cardNow: Point): Point | null {
  const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const d = { x: objNow.x - objPrev.x, y: objNow.y - objPrev.y };
  if (same(d.x, 0) && same(d.y, 0)) return null;
  if (same(cardNow.x - cardPrev.x, d.x) && same(cardNow.y - cardPrev.y, d.y)) return null;
  return d;
}

/** Straight line between the closest sides (Settings: Direct). */
export function direct(a: Rect, b: Rect): Point[] {
  const r = route(a, b);
  return [r[0], r[r.length - 1]];
}

/** Does the path run through the inside of `r`? Paths here are horizontal/vertical, except centre-to-centre ones. */
const crosses = (path: Point[], r: Rect): boolean =>
  path.some((p, i) => {
    const q = path[i + 1];
    if (!q) return false;
    return Math.max(p.x, q.x) > r.x && Math.min(p.x, q.x) < r.x + r.width && Math.max(p.y, q.y) > r.y && Math.min(p.y, q.y) < r.y + r.height;
  });

/**
 * Right-angled path from a to b that avoids `frames` (Settings: Around frames). Starts with the plain elbow and
 * only looks at frames that are actually in the way, so a page full of frames stays cheap.
 * Falls back to the plain elbow when there is no way round (e.g. frames that overlap a or b).
 */
export function around(a: Rect, b: Rect, frames: Rect[]): Point[] {
  const plain = route(a, b);
  const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  if (!apart) return plain;
  for (const gap of [20, 8, 2]) {
    const inWay = new Set<Rect>();
    let path: Point[] | null = plain;
    while (path) {
      const hit = frames.filter((f) => !inWay.has(f) && crosses(path!, f));
      if (!hit.length) return path;
      for (const f of hit) inWay.add(f);
      // shortcut: gives up at 40 frames in the way of one arrow (too slow in Figma's sandbox); needs a spatial index beyond that
      if (inWay.size > 40) return plain;
      path = search(a, b, [...inWay], gap);
    }
  }
  return plain;
}

/** Shortest path with few bends (Dijkstra over the lines `gap` beside each rectangle). */
function search(a: Rect, b: Rect, blocks: Rect[], gap: number): Point[] | null {
  const sides = (r: Rect) => {
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    return [
      { at: { x: r.x + r.width, y: cy }, out: { x: r.x + r.width + gap, y: cy }, dir: 0 },
      { at: { x: r.x, y: cy }, out: { x: r.x - gap, y: cy }, dir: 0 },
      { at: { x: cx, y: r.y + r.height }, out: { x: cx, y: r.y + r.height + gap }, dir: 1 },
      { at: { x: cx, y: r.y }, out: { x: cx, y: r.y - gap }, dir: 1 },
    ];
  };
  const from = sides(a);
  const to = sides(b);
  const solid = [a, b, ...blocks];
  const uniq = (v: number[]) => [...new Set(v)].sort((p, q) => p - q);
  const xs = uniq([...solid.flatMap((r) => [r.x - gap, r.x + r.width + gap]), ...[...from, ...to].map((s) => s.out.x)]);
  const ys = uniq([...solid.flatMap((r) => [r.y - gap, r.y + r.height + gap]), ...[...from, ...to].map((s) => s.out.y)]);
  // everything closer than `gap` to a rectangle is blocked; walking exactly on the gap line is fine
  const padded = solid.map((r) => ({ x: r.x - gap + 0.5, y: r.y - gap + 0.5, width: r.width + 2 * gap - 1, height: r.height + 2 * gap - 1 }));
  const free = (p: Point, q: Point) => !padded.some((r) => crosses([p, q], r));

  type State = { x: number; y: number; dir: number; cost: number; prev?: State; side: number };
  const BEND = 60;
  const best = new Map<string, number>();
  const open: State[] = [];
  const push = (s: State) => {
    const k = `${s.x},${s.y},${s.dir}`;
    if ((best.get(k) ?? Infinity) <= s.cost) return;
    best.set(k, s.cost);
    open.push(s);
  };
  from.forEach((s, side) => push({ x: xs.indexOf(s.out.x), y: ys.indexOf(s.out.y), dir: s.dir, cost: 0, side }));
  let end = null as { s: State; side: number; cost: number } | null;
  while (open.length) {
    let i = 0;
    for (let j = 1; j < open.length; j++) if (open[j].cost < open[i].cost) i = j;
    const [s] = open.splice(i, 1);
    if (end && s.cost >= end.cost) break;
    if (s.cost > best.get(`${s.x},${s.y},${s.dir}`)!) continue;
    const p = { x: xs[s.x], y: ys[s.y] };
    if (!free(p, p)) continue;
    for (const [side, t] of to.entries()) {
      const cost = s.cost + (t.dir === s.dir ? 0 : BEND);
      if (t.out.x === p.x && t.out.y === p.y && (!end || cost < end.cost)) end = { s, side, cost };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = s.x + dx;
      const y = s.y + dy;
      if (x < 0 || y < 0 || x >= xs.length || y >= ys.length) continue;
      const q = { x: xs[x], y: ys[y] };
      const dir = dx ? 0 : 1;
      if (free(p, q)) push({ x, y, dir, side: s.side, prev: s, cost: s.cost + Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + (dir === s.dir ? 0 : BEND) });
    }
  }
  if (!end) return null;
  const { s: last, side } = end;
  const pts: Point[] = [to[side].at];
  for (let s: State | undefined = last; s; s = s.prev) pts.unshift({ x: xs[s.x], y: ys[s.y] });
  pts.unshift(from[last.side].at);
  // corners only
  return pts.filter((p, i) => {
    const l = pts[i - 1];
    const n = pts[i + 1];
    return !l || !n || !((l.x === p.x && p.x === n.x) || (l.y === p.y && p.y === n.y));
  });
}
