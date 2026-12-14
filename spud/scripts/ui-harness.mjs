// Serves dist/ui.html in a page that plays Figma: the real main thread on a fake canvas (tests/helpers/fakeFigma;
// settings are kept in localStorage, the canvas starts over on reload) and api.github.com routed to
// the in-memory FakeGitHub. Open http://localhost:4173 and click through the flow.
// Usage: npm run build && node scripts/ui-harness.mjs [port]
// URL params: ?reset (fresh file), ?as=teammate (new user, same file). Fake token: ghp_TESTTOKEN_not_real
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const port = Number(process.argv[2] ?? 4173);
const out = ".e2e-out";
mkdirSync(out, { recursive: true });
await build({ entryPoints: ["tests/e2e/lib.ts"], bundle: true, platform: "node", format: "esm", outfile: `${out}/lib.mjs`, logLevel: "error" });
await build({ entryPoints: ["tests/e2e/browser.ts"], bundle: true, platform: "browser", format: "iife", globalName: "H", outfile: `${out}/browser.js`, logLevel: "error" });
const { FakeGitHub } = await import(pathToFileURL(`${process.cwd()}/${out}/lib.mjs`).href);
let gh = new FakeGitHub();
const expires = new Date(Date.now() + 90 * 86400000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");

const page = () => {
  const ui = readFileSync("dist/ui.html", "utf8").replace(
    "<head>",
    `<head><script>const F = window.fetch; window.fetch = (u, i) => F(String(u).replace("https://api.github.com", "http://localhost:${port}/gh"), i);</script>`,
  );
  return `<!doctype html><html><head><meta charset="utf-8"><title>UI harness</title></head>
<body style="margin:0;background:#333;display:flex;gap:16px;padding:16px;font:12px system-ui;color:#eee">
<iframe id="f" style="width:468px;height:760px;border:0;flex:none"></iframe>
<div style="display:flex;flex-direction:column;gap:6px;width:220px">
  <b>Harness</b>
  <a style="color:#9cf" href="/?reset">Fresh file</a>
  <a style="color:#9cf" href="/">Reopen (same user)</a>
  <a style="color:#9cf" href="/?as=teammate">Reopen as teammate</a>
  <a style="color:#9cf" href="/?nodocs">Reopen without docs</a>
  <b>Canvas (click, shift-click, right-click deletes)</b>
  <div id="canvas" style="display:flex;flex-direction:column;gap:2px"></div>
  <button onclick="fetch('/edit').then(()=>alert('settings-redesign.md edited on GitHub'))">Edit a file on GitHub</button>
  <pre id="log" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px"></pre>
</div>
<script src="/browser.js"></script>
<script>
const qs = new URLSearchParams(location.search);
if (qs.has("reset")) { localStorage.clear(); fetch("/reset"); }
const user = qs.get("as") || "me";
const fileKey = "fds-harness:file", userKey = "fds-harness:" + user;
const load = (k, d) => JSON.parse(localStorage.getItem(k) || "null") || d;
const f = document.getElementById("f");
const log = (m) => (document.getElementById("log").textContent = JSON.stringify(m, (k, v) => (k === "token" && v ? "***" : v)).slice(0, 300) + "\\n" + document.getElementById("log").textContent.slice(0, 2000));
const { figma, page, store, on } = H.fakeFigma();
window.figma = figma;
window.__html__ = "";
window.fake = { figma, page, on };
for (const [k, v] of load(userKey, [])) store.set(k, v);
Object.assign(figma.root.data, load(fileKey, {}));
const save = () => {
  localStorage.setItem(userKey, JSON.stringify([...store]));
  localStorage.setItem(fileKey, JSON.stringify({ "fds.config": figma.root.data["fds.config"], "fds.fileId": figma.root.data["fds.fileId"], "fds.companionOptions": figma.root.data["fds.companionOptions"] }));
};
// Figma calls every listener, and selectionchange also after the plugin itself selects something
const heard = {};
figma.on = (e, fn) => { (heard[e] = heard[e] || []).push(fn); on[e] = (x) => heard[e].forEach((g) => g(x)); };
let selected = [];
Object.defineProperty(page, "selection", { get: () => selected, set: (ns) => { selected = ns; setTimeout(() => { on.selectionchange && on.selectionchange(); draw(); }); } });
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { f.contentWindow.postMessage({ pluginMessage: m }, "*"); save(); draw(); }, resize: (w, h) => { f.style.width = w + "px"; f.style.height = h + "px"; } };
const add = (type, name, parent, o = {}) => { const n = new H.Node(type, name); Object.assign(n, o); parent.appendChild(n); return n; };
["Cart", "Checkout / Payment form", "Receipt"].forEach((n, i) => { const s = add("FRAME", n, page, { x: i * 600, width: 400, height: 800 }); if (i === 1) for (const b of ["Card number field", "Pay button"]) add("INSTANCE", b, s); });
if (!qs.has("nodocs"))
  for (const [i, [name, path, body, details]] of [
    ["Payment form", "checkout-payment-form.md", "Use buttons to pay.", { description: "Redesign of the payment step: card entry and error handling.", issues: ["github.com/your-name/product/issues/123"], what: "1. Pay button disabled until the form is valid.\\n2. Errors appear next to their field.", why: "People drop out when they can't see which field is wrong." }],
    ["Settings / Redesign", "settings-redesign.md", "Be clear", null],
  ].entries()) {
    const d = add("FRAME", name, page, { x: 2000 + i * 900, width: 600, height: 400 });
    d.data = { "fds.docId": "doc-" + i, "fds.relPath": path, "fds.nodeId": d.id, ...(details ? { "fds.docDetails": JSON.stringify(details) } : {}) };
    add("TEXT", "Title", d, { characters: name, fontSize: 32, y: 10, height: 40 });
    add("TEXT", "Text", d, { characters: body, fontSize: 16, y: 80, height: 40 });
  }
const changed = () => on.documentchange && on.documentchange({ documentChanges: [{ type: "DELETE" }] });
const draw = () => { const el = document.getElementById("canvas"); el.replaceChildren(); const row = (n, d) => { const b = document.createElement("button"); b.textContent = " ".repeat(d) + n.name; b.style = "text-align:left;white-space:pre;" + (selected.includes(n) ? "outline:2px solid orange" : ""); b.onclick = (e) => (page.selection = e.shiftKey ? [...selected, n] : [n]); b.oncontextmenu = (e) => { e.preventDefault(); n.remove(); page.selection = selected.filter((x) => x !== n); changed(); draw(); }; el.append(b); if (n.type === "FRAME") n.children.forEach((c) => row(c, d + 3)); }; page.children.forEach((n) => row(n, 0)); const none = document.createElement("button"); none.textContent = "(click empty canvas)"; none.onclick = () => (page.selection = []); el.append(none); };
H.main().then(() => {
  window.addEventListener("message", (e) => {
    if (e.source !== f.contentWindow || !e.data) return;
    if (e.data.pluginDrop) on.drop({ items: e.data.pluginDrop.items, absoluteX: 50, absoluteY: 50 });
    const m = e.data.pluginMessage;
    if (m) (log(m), figma.ui.onmessage(m), setTimeout(save, 200));
  });
  f.srcdoc = UI;
});
const UI = ${JSON.stringify(ui).replace(/</g, "\\u003c")};
</script></body></html>`;
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page());
  if (url.pathname === "/browser.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(`${out}/browser.js`));
  if (url.pathname === "/reset") return (gh = new FakeGitHub()), res.end("ok");
  if (url.pathname === "/edit") {
    const p = Object.keys(gh.files()).find((k) => k.endsWith("settings-redesign.md"));
    if (p) gh.userEdit(p, "# edited on GitHub\n");
    return res.end(p ? "ok" : "nothing synced yet");
  }
  if (url.pathname.startsWith("/gh/")) {
    let body = "";
    for await (const c of req) body += c;
    const r = await gh.fetch("https://api.github.com" + url.pathname.slice(3) + url.search, {
      method: req.method,
      headers: { Authorization: req.headers["authorization"] },
      body: body || undefined,
    });
    const headers = { "content-type": "application/json", "github-authentication-token-expiration": expires };
    for (const k of ["x-ratelimit-remaining", "x-ratelimit-reset", "retry-after"]) if (r.headers.get(k)) headers[k] = r.headers.get(k);
    return res.writeHead(r.status, headers).end(await r.text());
  }
  res.writeHead(404).end();
}).listen(port, () => console.log(`UI harness on http://localhost:${port}`));
