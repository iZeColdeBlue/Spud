// A small in-memory `figma` for companionHost: node tree, plugin data, component sets and instances, events.
// Only what the Companion uses; it does not check what real Figma would refuse (e.g. unloaded fonts).
let seq = 0;

export class Node {
  id = `${++seq}:1`;
  name = "";
  parent: Node | null = null;
  children: Node[] = [];
  removed = false;
  visible = true;
  x = 0;
  y = 0;
  width = 100;
  height = 100;
  layoutMode = "NONE";
  layoutSizingHorizontal = "FIXED";
  paddingLeft = 0;
  paddingRight = 0;
  strokes: any[] = [];
  fills: any[] = [];
  data: Record<string, string> = {};
  characters = "";
  refs: Record<string, string> = {};
  main: Node | null = null;
  values: Record<string, any> = {};
  propDefs: Record<string, any> = {};
  [k: string]: any;
  constructor(public type: string, name = type) {
    this.name = name;
  }
  getPluginData(k: string) {
    return this.data[k] ?? "";
  }
  setPluginData(k: string, v: string) {
    if (v) this.data[k] = v;
    else delete this.data[k];
    changes++;
  }
  appendChild(c: Node) {
    this.insertChild(this.children.length, c);
  }
  insertChild(i: number, c: Node) {
    c.parent?.children.splice(c.parent.children.indexOf(c), 1);
    this.children.splice(i, 0, c);
    c.parent = this;
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
    const kill = (n: Node) => ((n.removed = true), n.children.forEach(kill));
    kill(this);
  }
  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
  }
  all(): Node[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  findOne(f: (n: any) => boolean) {
    return this.all().find(f) ?? null;
  }
  findAll(f: (n: any) => boolean) {
    return this.all().filter(f);
  }
  rescale(k: number) {
    for (const n of [this, ...this.all()]) ((n.width *= k), (n.height *= k), n !== this && ((n.x *= k), (n.y *= k)));
  }
  resizeWithoutConstraints(w: number, h: number) {
    this.resize(w, h);
  }
  // ----- text: one segment, no lists -----
  getStyledTextSegments() {
    return [{ characters: this.characters, start: 0, end: this.characters.length, fontSize: this.fontSize ?? 16, fontName: { family: "Inter", style: "Regular" }, fontWeight: 400, listOptions: { type: "NONE" }, hyperlink: null, textStyleId: "" }];
  }
  getRangeAllFontNames() {
    return [];
  }
  setRangeListOptions() {}
  findChild(f: (n: any) => boolean) {
    return this.children.find(f) ?? null;
  }
  findAllWithCriteria(c: { types?: string[]; pluginData?: { keys: string[] } }) {
    return this.all().filter((n) => (!c.types || c.types.includes(n.type)) && (!c.pluginData || c.pluginData.keys.some((k) => k in n.data)));
  }
  get absoluteTransform(): number[][] {
    let [x, y] = [0, 0];
    for (let n: Node | null = this; n && n.type !== "PAGE"; n = n.parent) ((x += n.x), (y += n.y));
    return [[1, 0, x], [0, 1, y]];
  }
  get absoluteBoundingBox() {
    const [[, , x], [, , y]] = this.absoluteTransform;
    return { x, y, width: this.width, height: this.height };
  }
  clone(keepMain = true): Node {
    const n = new Node(this.type, this.name);
    for (const k of ["visible", "x", "y", "width", "height", "strokes", "fills", "characters", "layoutMode", "fontSize"]) n[k] = this[k];
    n.data = { ...this.data };
    n.refs = { ...this.refs };
    n.values = { ...this.values };
    if (keepMain) n.main = this.main;
    for (const c of this.children) n.appendChild(c.clone());
    return n;
  }
  // ----- components -----
  get variantProperties() {
    return Object.fromEntries(this.name.split(", ").map((p) => p.split("=")));
  }
  get defaultVariant() {
    return this.children[0];
  }
  addComponentProperty(name: string, type: string, value: any) {
    const k = `${name}#${++seq}`;
    this.propDefs[k] = { type, value };
    return k;
  }
  set componentPropertyReferences(r: Record<string, string>) {
    this.refs = r;
  }
  createInstance(): Node {
    const i = new Node("INSTANCE", this.name);
    i.width = this.width;
    i.height = this.height;
    i.swapComponent(this);
    return i;
  }
  swapComponent(main: Node) {
    this.main = main;
    this.children = [];
    for (const c of main.children) this.appendChild(c.clone());
    for (const c of this.all()) ((c.id = `I${this.id};${c.id}`), (c.data = {}));
    this.apply();
  }
  resetOverrides() {
    this.values = {};
    this.apply();
  }
  get componentProperties(): Record<string, any> {
    const set = this.main!.parent!;
    const out: Record<string, any> = {};
    for (const [k, d] of Object.entries(set.propDefs)) out[k] = { type: d.type, value: this.values[k] ?? d.value };
    for (const [k, v] of Object.entries(this.main!.variantProperties)) out[k] = { type: "VARIANT", value: v };
    return out;
  }
  setProperties(p: Record<string, any>) {
    changes++;
    const variant = { ...this.main!.variantProperties };
    for (const [k, v] of Object.entries(p)) {
      if (k.includes("#")) this.values[k] = v;
      else variant[k] = v;
    }
    const main = this.main!.parent!.children.find((c) => Object.keys(variant).every((k) => c.variantProperties[k] === variant[k]));
    if (!main) throw new Error("no such variant " + JSON.stringify(variant));
    if (main !== this.main) this.swapComponent(main);
    this.apply();
  }
  apply() {
    const props = this.componentProperties;
    for (const c of this.all()) for (const [field, k] of Object.entries(c.refs)) if (props[k]) c[field] = props[k].value;
  }
  async setVectorNetworkAsync(n: any) {
    this.network = n;
    changes++;
  }
  async exportAsync() {
    return new Uint8Array([this.children.length]);
  }
}

/** writes so far; a layout pass on an unchanged canvas must not add any */
let changes = 0;
export const writes = () => changes;

export function fakeFigma() {
  const root = new Node("DOCUMENT");
  const page = new Node("PAGE", "Page 1");
  root.appendChild(page);
  const store = new Map<string, any>();
  const on: Record<string, (e?: any) => any> = {};
  const make = (type: string) => () => {
    const n = new Node(type);
    figma.currentPage.appendChild(n);
    return n;
  };
  const figma: any = {
    root,
    currentPage: page,
    viewport: { center: { x: 1000, y: 1000 }, scrollAndZoomIntoView: () => {} },
    clientStorage: { getAsync: async (k: string) => structuredClone(store.get(k)), setAsync: async (k: string, v: any) => void store.set(k, structuredClone(v)) },
    loadFontAsync: async () => {},
    loadAllPagesAsync: async () => {},
    commitUndo: () => {},
    getNodeByIdAsync: async (id: string) => root.all().find((n) => n.id === id) ?? null,
    setCurrentPageAsync: async (p: Node) => void (figma.currentPage = p),
    on: (e: string, f: any) => (on[e] = f),
    createPage: () => {
      const p = new Node("PAGE");
      root.appendChild(p);
      return p;
    },
    createVector: make("VECTOR"),
    createFrame: make("FRAME"),
    createText: make("TEXT"),
    createRectangle: make("RECTANGLE"),
    createComponent: make("COMPONENT"),
    createComponentFromNode: (n: Node) => ((n.type = "COMPONENT"), n),
    combineAsVariants: (v: Node[], p: Node) => {
      const s = new Node("COMPONENT_SET");
      p.appendChild(s);
      for (const c of v) s.appendChild(c);
      return s;
    },
    group: (ns: Node[], p: Node) => {
      const g = new Node("GROUP");
      p.appendChild(g);
      for (const n of ns) g.appendChild(n);
      return g;
    },
  };
  page.selection = [];
  return { figma, page, store, on };
}
