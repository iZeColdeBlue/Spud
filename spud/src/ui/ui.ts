// Plugin UI (runs in the iframe, which has `fetch`). Screens from design/handover (HANDOFF.md); Home and
// Settings from design/handover-02 (HANDOFF.md there wins where the two differ),
// plus the network + sync side: GitHub client, diff, statuses, zip download. No Figma API access here.
import { zipSync } from "fflate";
import {
  DEFAULT_CANVAS_OPTIONS,
  DEFAULT_COMPANION_PREFS,
  DEFAULT_FILE_CONFIG,
  DEFAULT_USER_CONFIG,
  EMPTY_DETAILS,
  type BuiltPayload,
  type DocDetails,
  type InfoItem,
  type CanvasNote,
  type CanvasOptions,
  type CompanionCmd,
  type CompanionPrefs,
  type CompanionSel,
  type CompanionState,
  type LinkedObject,
  type NoteDraft,
  type DocInfo,
  type FileConfig,
  type MainToUI,
  type SelectionInfo,
  type UIToMain,
  type UserConfig,
} from "../messages";
import type { SectionType } from "../types";
import { normalizeFolder } from "../paths";
import { nextTitle, type Note } from "../companion/notes";
import { ANNOTATION_COLORS } from "../companion/colors";
import { computeDiff, type DiffResult, type DocStatus } from "../sync/diff";
import { GitHubClient, GitHubError } from "../sync/github";
import { emptyManifest } from "../sync/manifest";
import { loadRemoteState, runSync, type RemoteState, type SyncDoc } from "../sync/sync";
import {
  banner,
  countText,
  checkCard,
  code,
  collapsibleCard,
  colorPicker,
  listHeading,
  iconBtn,
  radioCards,
  type IconName,
  switchCtl,
  textArea,
  type Tab,
  dialog,
  extLink,
  field,
  frameLink,
  ghWindow,
  h,
  heading,
  icon,
  inLink,
  kv,
  primaryBtn,
  progressHeader,
  screen,
  secondaryBtn,
  sectionHeading,
  setDisabled,
  showMore,
  statusLabel,
  statusWord,
  steps,
  tabs,
  tag,
  type StatusKind,
} from "./components";
import {
  LINKS,
  archivedBanner,
  daysUntil,
  docState,
  effective,
  errorBanner,
  expiryBanner,
  noteTime,
  parseRepoLink,
  repoLink,
  type BannerModel,
  type IssueKind,
} from "./logic";

type Route =
  | "loading" | "splash" | "choice" | "account" | "repo" | "token" | "branch"
  | "home" | "companion" | "notes" | "settings" | "fileSetUp" | "docForm";
type TestState = "untested" | "testing" | "ok" | "error";

const S = {
  route: "loading" as Route,
  file: { ...DEFAULT_FILE_CONFIG } as FileConfig,
  user: { ...DEFAULT_USER_CONFIG } as UserConfig,
  /** onboarding / "Change for everyone" draft; Back keeps it */
  draft: { link: "", token: "", folder: "docs", branch: "", branchSaved: false, branchGuide: "" },
  test: "untested" as TestState,
  testBanners: [] as BannerModel[],
  linkError: "",
  tokenExpires: undefined as Date | undefined,
  /** last GitHub call with the token: true ok, false rejected, undefined unknown */
  tokenValid: undefined as boolean | undefined,
  /** default branch of the effective repository (`defaultBranchOf`) */
  defaultBranch: "",
  defaultBranchOf: "",
  // 15 and the Settings token card (24)
  tokenEdit: false,
  newToken: "",
  tokenTest: "untested" as TestState,
  tokenBanner: null as BannerModel | null,
  // Settings (23): autosaved "This file" fields, typed values until committed
  set: { link: "", branch: "", folder: "", linkError: "" },
  /** id of the field that shows "Saved" for ~2 s (Q4) */
  saved: "",
  fileBanners: [] as BannerModel[],
  branchNew: false,
  // Settings (25): personal overrides, saved with "Save overrides" (Q1)
  ovOpen: false,
  ov: { repo: "", branch: "", folder: "" },
  ovError: "",
  // home: expanded cards, setup: open "How to" cards (memory only) and per-doc errors of the last sync
  expanded: new Set<string>(),
  syncErrors: new Map<string, BannerModel>(),
  syncing: false,
  /** what the busy state is for: the Refresh icon spins only for a refresh */
  refreshing: false,
  /** New doc / Edit details (HANDOFF-04 §5); null when closed */
  form: null as DocForm | null,
  // home
  docs: [] as DocInfo[],
  built: [] as BuiltPayload[],
  remote: null as RemoteState | null,
  remoteBanner: null as BannerModel | null,
  branchMissing: false,
  diff: null as DiffResult | null,
  selection: null as SelectionInfo,
  busy: "",
  notice: null as BannerModel | null,
  overwrite: new Set<string>(),
  fileKey: undefined as string | undefined,
  fileId: "",
  // Companion (handoff 05)
  co: { prefs: DEFAULT_COMPANION_PREFS, options: DEFAULT_CANVAS_OPTIONS, notes: [], canvas: [], sel: { kind: "none" }, picking: null } as CompanionState,
  /** the new note being written; kept while the selection changes */
  note: { title: "", text: "", colour: ANNOTATION_COLORS[0].name } as NoteDraft,
  noteError: "",
  /** a new note is on its way to main */
  noteBusy: false,
  /** tabs whose "Nothing selected" banner was closed, until the plugin is opened again */
  hintDismissed: new Set<Route>(),
  /** "Nothing selected" shows the first time Spud is used, until something is selected */
  hintOpen: false,
  /** a doc changed on the canvas: check its sync status when the Docs tab shows */
  docsStale: false,
  /** fields of the selected note, annotation or (Add a note) frame */
  edit: { title: "", text: "", number: "" },
  frameOpen: false,
  /** what was sent when the frame became an annotation */
  frameSent: "",
  linksOpen: true,
  closedGroups: new Set<string>(),
  /** deleted private notes: Figma's undo doesn't cover those */
  undo: [] as Note[],
};
let pending: null | "status" | "sync" | "zip" = null;

type FormFields = DocDetails & { title: string; sections: SectionType[] };
type DocForm = FormFields & {
  /** edit: the doc being edited and its fields as loaded (Save is disabled until something changes) */
  docId?: string;
  initial?: string;
  /** Text sections whose item was removed */
  removed: string[];
  /** Add to documentation without a doc: goes into the new one */
  add: string[];
  addName: string;
  issueDraft: string;
  /** Additional information being typed, before Add (F5) */
  infoDraft: InfoItem;
  infoOpen: boolean;
  sectionsOpen: boolean;
};
let focusHeading = false;

const app = document.getElementById("app") as HTMLElement;
const send = (m: UIToMain) => parent.postMessage({ pluginMessage: m }, "*");

// ---------- config helpers ----------
const eff = () => effective(S.file, S.user);
const isLocal = () => S.file.mode !== "github";
const canSync = () => S.file.mode === "github" && !!(eff().owner && eff().repo && S.user.token);
const syncBranch = () => eff().branch || S.defaultBranch;
const client = (o: { owner: string; repo: string; token: string; branch?: string }) =>
  new GitHubClient({ owner: o.owner, repo: o.repo, branch: o.branch ?? "", token: o.token.trim() });
const fileClient = () => client({ owner: eff().owner, repo: eff().repo, token: S.user.token, branch: syncBranch() });

/** Keep the token's expiry with the token (clientStorage), so Settings can show it before any GitHub call. */
function noteExpiry(d: Date | undefined) {
  if (!d) return;
  S.tokenExpires = d;
  if (d.toISOString() !== S.user.tokenExpires) saveUser({ tokenExpires: d.toISOString() });
}

/** Screen-reader announcement that survives re-renders (the live region sits outside #app). */
const live = document.body.appendChild(h("div", { class: "sr-only", role: "status", "aria-live": "polite" }));
function announce(text: string) {
  live.textContent = "";
  setTimeout(() => (live.textContent = text), 50);
}

function saveFile(c: FileConfig) {
  S.file = c;
  send({ type: "saveFileConfig", config: c });
}
function saveUser(patch: Partial<UserConfig>) {
  S.user = { ...S.user, ...patch };
  send({ type: "saveUserConfig", config: S.user });
}

// ---------- navigation ----------
function go(r: Route) {
  S.route = r;
  focusHeading = true;
  render();
}

function entryCheck() {
  if (S.file.mode === "github") {
    if (S.user.token) {
      go("companion");
      startBuild("status");
    } else go("fileSetUp");
    return;
  }
  if (S.file.mode === "local") {
    go("companion");
    startBuild("status");
    if (!S.user.noticeDismissed) showLocalNotice();
    return;
  }
  go("splash");
}

function useLocal() {
  if (S.file.mode !== "github") saveFile({ ...S.file, mode: "local" });
  // The person who chose local mode doesn't need the teammate notice (19).
  saveUser({ noticeDismissed: true });
  go("companion");
  startBuild("status");
}

function startSetup() {
  go("choice");
}

function showLocalNotice() {
  dialog(
    { kind: "info", title: "Sync is not set up", body: "Syncing is not set up in this file. Everything is saved locally on your computer." },
    [
      { label: "Dismiss", onClick: () => (saveUser({ noticeDismissed: true }), focusFirstTab()) },
      { label: "Set up sync", primary: true, onClick: startSetup },
    ],
    () => {},
  );
}
const focusTab = (t: Tab) => document.getElementById("tab-" + t)?.focus();
const focusFirstTab = () => focusTab("companion");

// ---------- render ----------
function render(): void {
  const focused = document.activeElement as HTMLInputElement | null;
  const focusId = focused?.id ?? "";
  const FOCUSABLE = "button, a[href], input";
  const focusIdx = focused && !focusId && app.contains(focused) ? [...app.querySelectorAll(FOCUSABLE)].indexOf(focused) : -1;
  const sel = focused && "selectionStart" in focused ? [focused.selectionStart, focused.selectionEnd] : null;
  // Picking only while Companion shows it.
  if (S.route !== "companion" && S.co.picking) {
    cancelPick();
    S.co = { ...S.co, picking: null };
  }
  if (!S.co.prefs.hintSeen && (S.route === "home" || S.route === "companion")) {
    S.hintOpen = true;
    S.co.prefs = { ...S.co.prefs, hintSeen: true };
    cmd({ type: "prefs", prefs: S.co.prefs });
  }
  if (S.co.sel.kind !== "none") S.hintOpen = false;
  const typing = document.hasFocus(); // else focus() would pull the keyboard away from the canvas
  const scroll = app.querySelector(".screen-body")?.scrollTop ?? 0;
  const route = app.dataset.route;
  const view = VIEWS[S.route]();
  app.replaceChildren(view);
  app.dataset.route = S.route;
  const body = app.querySelector(".screen-body");
  if (body && route === S.route) body.scrollTop = scroll;
  if (focusHeading) {
    focusHeading = false;
    const h1 = app.querySelector<HTMLElement>("h1");
    if (h1) h1.focus();
    else focusFirstTab();
    return;
  }
  if (!typing) return;
  if (focusId && !document.activeElement?.closest(".scrim")) {
    const el = document.getElementById(focusId) as HTMLInputElement | null;
    if (el) {
      el.focus();
      if (sel && sel[0] !== null && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* not a text input */ }
    } else if (focusId.startsWith("grp-")) focusTab("notes"); // its group is empty now
  } else if (focusIdx >= 0) app.querySelectorAll<HTMLElement>(FOCUSABLE)[focusIdx]?.focus();
}

const footerRow = (...btns: HTMLElement[]) => h("div", { class: "btn-row" }, ...btns);
const backBtn = (to: () => void, label = "Back") => secondaryBtn(label, { onClick: to });

/** Primary button that stays disabled while any of the required values is empty (trimmed). */
function guardedPrimary(label: string, required: () => string[], onClick: () => void, extra: Parameters<typeof primaryBtn>[1] = {}) {
  const b = primaryBtn(label, { ...extra, onClick, disabled: required().some((v) => !v.trim()) });
  const update = () => setDisabled(b, required().some((v) => !v.trim()) || !!extra.disabled);
  return { b, update };
}

function onBannerAction(a: string) {
  if (a === "retry") return S.route === "home" ? refresh() : undefined;
  if (a === "replaceToken") {
    // On Connect and screen 15 the token field is right there: go to it instead of the Settings token card.
    const t = document.querySelector<HTMLInputElement>("#token, #fs-token");
    return t ? (t.focus(), t.select()) : openTokenEdit();
  }
  if (a === "openSettings") return openSettings();
  if (a === "changeBranch") return S.route === "token" ? openBranchGuide() : (openSettings(), document.getElementById("s-branch")?.focus());
  if (a === "setupGitHub") return startSetup();
}

// ---------- 01 splash ----------
function vSplash() {
  return h(
    "div",
    { class: "screen" },
    h(
      "main",
      { class: "splash" },
      h("div", { class: "logo", role: "img", "aria-label": "Plugin logo (placeholder)" }, h("span", { "aria-hidden": "true" }, "##")),
      h(
        "div",
        { class: "splash-text" },
        heading(1, "Spud"),
        h("p", { class: "lead" }, "Create handovers and documentation faster."),
        h("p", { class: "lead" }, "Turn frames into Markdown docs and keep them in step with your repository."),
      ),
    ),
    h(
      "footer",
      { class: "splash-footer" },
      primaryBtn("Start setup", { onClick: startSetup, iconAfter: "arrow" }),
      h("button", { type: "button", class: "btn-text", onclick: useLocal }, "Skip setup"),
    ),
  );
}

// ---------- 02 storage choice ----------
const GITHUB_INTRO = "In order to upload your Files you need a free GitHub account. GitHub is a website that stores your files and their history.";

function vChoice() {
  return screen({
    bodyTop: true,
    body: [
      heading(1, "Where should docs go?"),
      h(
        "div",
        { class: "card choice" },
        h("h2", { class: "title3", style: "margin:0" }, "Save to GitHub"),
        h("p", { class: "lead" }, "Docs sync to a repository you own, so nothing lives only in this Figma file."),
        primaryBtn("Set up GitHub sync", { onClick: () => go("account"), iconAfter: "arrow" }),
      ),
      h(
        "div",
        { class: "card choice" },
        h("h2", { class: "title3", style: "margin:0" }, "Download only"),
        h("p", { class: "lead" }, "Download your docs as .md files whenever you want."),
        secondaryBtn("Use without GitHub", { onClick: useLocal }),
      ),
      h("p", { class: "lead", style: "text-align:center" }, GITHUB_INTRO),
    ],
  });
}

/** Setup guide behind a dropdown, closed until the user opens it. */
function howTo(id: string, title: string, content: HTMLElement[]) {
  const key = "how-" + id;
  return collapsibleCard({
    id: key,
    title,
    open: S.expanded.has(key),
    onToggle: () => {
      if (!S.expanded.delete(key)) S.expanded.add(key);
      render();
    },
    content,
  });
}

// ---------- 04 step 1 account ----------
function vAccount() {
  return screen({
    header: progressHeader(1),
    body: [
      heading(2, "GitHub account"),
      h("p", { class: "lead" }, GITHUB_INTRO),
      howTo("account", "How to create an account", [
        ghWindow(
          "github.com/signup",
          [
            { label: "Email", value: "you@example.com", badge: 2 },
            { label: "Username", value: "your-name", ring: true },
            { label: "Password", value: "••••••••••" },
          ],
          { label: "Create account", ring: true },
        ),
        steps(["Open github.com/signup", "Enter an email, a password and a username", "Confirm the email GitHub sends you"]),
        extLink("Open github.com/signup", LINKS.signup),
      ]),
    ],
    footer: [footerRow(backBtn(() => go("choice")), primaryBtn("I have an account", { onClick: () => go("repo") }))],
  });
}

// ---------- 05 step 2 repository ----------
function vRepo() {
  const next = () => {
    if (parseRepoLink(S.draft.link)) return ((S.linkError = ""), go("token"));
    S.linkError = "That doesn't look like a repository link. Use github.com/owner/name.";
    render();
    document.getElementById("repo-link")?.focus();
  };
  const p = guardedPrimary("I added the repository", () => [S.draft.link], next);
  return screen({
    header: progressHeader(2),
    body: [
      heading(2, "Connect a repository"),
      h("p", { class: "lead" }, "A repository, or repo, is a folder on GitHub that keeps every version of your docs. You can use an existing repository or create a new one."),
      howTo("repo", "How to create a repository", [
        ghWindow(
          "github.com/new",
          [
            { label: "Repository name", value: "design-docs", ring: true },
            { label: "Visibility", value: "◉ Private   ○ Public" },
          ],
          { label: "Create repository" },
        ),
        steps([
          'On GitHub, click the plus (Create new) at the top right, next to your profile picture, then "New repository"',
          'Name it, for example "design-docs"; add a description, like "A place to store design documentation"',
          "Set visibility to Private. Flip on the README, you can leave everything else as it is",
          "Create the repository, and copy the page address from your browser here",
        ]),
        extLink("Full guide with screenshots", LINKS.guideRepo),
      ]),
      banner({ kind: "info", title: "It needs a first commit", body: "Spud can't save into an empty repository. Make sure it has at least one file, for example a README: tick \"Add a README\" when you create it, or add any file on GitHub." }, onBannerAction),
    ],
    footer: [
      field({ id: "repo-link", label: "Repository link", required: true, value: S.draft.link, placeholder: "https://github.com/your-name/design-docs", error: S.linkError, onInput: (v) => ((S.draft.link = v), p.update()) }),
      footerRow(backBtn(() => go("account")), p.b),
    ],
  });
}

// ---------- 06 step 3 token ----------
function vToken() {
  const testing = S.test === "testing";
  const p = guardedPrimary(testing ? "Testing…" : "Test connection & finish", () => [S.draft.token], continueFromConnect, { busy: testing });
  return screen({
    header: progressHeader(3),
    body: [
      heading(2, "Add an access token"),
      h("p", { class: "lead" }, "The plugin needs a key to write to your repository, a fine-grained access token. This grants the plugin access to your repository."),
      banner(
        {
          kind: "info",
          title: "What the token needs",
          body: "Access to only the repository from step 2, and one permission: Contents, set to Read and write. Nothing else. Pick any expiration; when the token runs out, Spud asks you for a new one. The token stays on this computer and is never saved in the Figma file.",
        },
        onBannerAction,
      ),
      howTo("token", "How to create an access token", [
        ghWindow("github.com/settings/personal-access-tokens/new", [
          { label: "Token name", value: "Figma access token", badge: 1 },
          { label: "Expiration", value: "7 days", badge: 2 },
          { label: "Repo access", value: "Only select repositories", ring: true, badge: 3 },
          { label: "Contents", value: "Read and write", ring: true, badge: 4 },
        ]),
        steps(
          [
            'On GitHub, click your profile picture (top right), then Settings. In the Menu open "Credentials", then "Fine-grained personal access tokens". Click Generate new token.',
            h("span", {}, 'Name it, for example "', code("Figma access token"), '", and set an expiration time. (This determines how long the token will be active)'),
            'In "Repository access" select "Only select repositories", then pick the repository you created in the dropdown',
            'Edit the Permissions: click "Add permission" or the + icon, search for "Contents", add it, then set its access to Read and write',
            "Click Generate token, confirm in the pop-up, and copy the token. GitHub shows it only once!",
          ],
          true,
        ),
        extLink("Full guide with screenshots", LINKS.guideToken),
      ]),
    ],
    footer: [
      field({ id: "token", label: "Fine-grained token", type: "password", required: true, value: S.draft.token, placeholder: "github_pat_…", onInput: (v) => ((S.draft.token = v), p.update(), resetTest()) }),
      S.draft.branchSaved
        ? field({ id: "c-branch", label: "Branch", optional: true, value: S.draft.branch, placeholder: "design-docs", help: "A parallel copy of your repository, separate from other work.", onInput: (v) => ((S.draft.branch = v), resetTest()) })
        : h(
            "button",
            { type: "button", class: "row-link", onclick: openBranchGuide },
            h("span", {}, icon("branch", 16, 1.7), h("span", { class: "row-link-t" }, "Set up a branch"), h("span", { class: "opt", style: "margin:0" }, "(optional)")),
            icon("chevron", 16, 1.7),
          ),
      ...S.testBanners.map((b) => banner(b, onBannerAction)),
      footerRow(backBtn(() => go("repo")), p.b),
    ],
  });
}

// ---------- step 3 continued: test the connection on the token screen (A6) ----------
function resetTest() {
  if (S.test === "untested" && !S.linkError) return;
  S.test = "untested";
  S.testBanners = [];
  S.linkError = "";
  render();
}

async function testConnection(): Promise<boolean> {
  if (S.test === "testing") return false;
  const parsed = parseRepoLink(S.draft.link);
  if (!parsed) {
    S.test = "error";
    S.testBanners = [{ kind: "error", title: "Repository link", body: "That doesn't look like a repository link. Go back and use github.com/owner/name." }];
    render();
    return false;
  }
  S.linkError = "";
  S.test = "testing";
  render();
  const c = client({ ...parsed, token: S.draft.token });
  try {
    const info = await c.checkRepo();
    if (info.archived) {
      S.test = "error";
      S.testBanners = [{ ...archivedBanner, link: { label: "Open GitHub", href: `https://github.com/${parsed.owner}/${parsed.repo}` } }];
      return false;
    }
    S.defaultBranch = info.defaultBranch;
    S.defaultBranchOf = `${parsed.owner}/${parsed.repo}`;
    S.tokenExpires = c.tokenExpires;
    S.tokenValid = true;
    const days = c.tokenExpires ? ` Token expires in ${daysUntil(c.tokenExpires)} days.` : "";
    S.testBanners = [{ kind: "success", title: "Everything works", body: `Spud can read and write ${parsed.owner}/${parsed.repo}.${days} Setup is done.` }];
    const br = S.draft.branch.trim();
    if (br && !(await c.branchExists(br)))
      S.testBanners.push({ kind: "info", title: "Branch will be created", body: `${br} does not exist yet. It is created on your first sync.` });
    S.test = "ok";
    return true;
  } catch (e) {
    S.test = "error";
    if (e instanceof GitHubError && e.kind === "auth") S.tokenValid = false;
    S.testBanners = [errorBanner(e)];
    return false;
  } finally {
    render();
  }
}

async function continueFromConnect() {
  if (S.test !== "ok") {
    if (!(await testConnection())) return;
    // Leave "Connected" up long enough to read; a second click skips the wait.
    await new Promise((r) => setTimeout(r, 1500));
    if (S.route !== "token" || (S.test as TestState) !== "ok") return;
  }
  const parsed = parseRepoLink(S.draft.link)!;
  // the folder is "docs" unless changed in Settings
  saveFile({ mode: "github", owner: parsed.owner, repo: parsed.repo, branch: S.draft.branch.trim(), docsFolder: normalizeFolder(S.draft.folder) || "docs" });
  saveUser({ token: S.draft.token.trim(), tokenExpires: S.tokenExpires?.toISOString() ?? "" });
  go("companion");
  startBuild("status");
}

function openBranchGuide() {
  S.draft.branchGuide = S.draft.branchSaved ? S.draft.branch : S.draft.branchGuide;
  go("branch");
}

// ---------- 11 branch guide ----------
function vBranch() {
  return screen({
    header: progressHeader(3),
    body: [
      heading(2, "Add a branch", true),
      h("p", { class: "lead" }, "A branch is a parallel copy of your repository. Docs saved on their own branch stay apart from other work until you merge them."),
      howTo("branch", "How to create a branch", [
        ghWindow(
          (({ owner, repo }) => repoLink(owner, repo))(parseRepoLink(S.draft.link) ?? { owner: "your-name", repo: "design-docs" }),
          [
            { label: "Branches", value: "⎇ Branches", ring: true, badge: 1 },
            { label: "New branch", value: "design-docs", ring: true, badge: 2 },
          ],
          { label: "Create branch" },
          "Schematic of the GitHub page: your repository, branch menu",
        ),
        steps([
          'Open your repository on GitHub and click "Branches" at the top, right next to the button that says "main"',
          h("span", {}, 'Click New branch, give it a name, for example "', code("design-docs"), '", and create it'),
          "Add the same name in the field below.",
        ]),
        extLink("Full guide with screenshots", LINKS.guideBranch),
      ]),
    ],
    footer: [
      field({
        id: "b-name",
        label: "Branch name",
        value: S.draft.branchGuide,
        placeholder: "design-docs",
        onInput: (v) => (S.draft.branchGuide = v),
      }),
      footerRow(
        backBtn(() => go("token")),
        primaryBtn("Save branch", {
          onClick: () => {
            const v = S.draft.branchGuide.trim();
            if (v !== S.draft.branch.trim()) S.testBanners = S.testBanners.filter((b) => b.title !== "Branch will be created");
            S.draft.branch = v;
            S.draft.branchSaved = true;
            resetTest();
            go("token");
          },
        }),
      ),
    ],
  });
}

// ---------- 20 / 21 / 22 home ----------
function vHome() {
  const empty = !S.docs.length && !orphans().length;
  return h(
    "div",
    { class: "screen" },
    tabBar("docs"),
    h("main", { class: "screen-body" }, ...homeBody(empty)),
    h("footer", { class: "screen-footer home" }, ...homeFooter()),
  );
}

function switchTab(t: Tab) {
  if (t === "settings") resetSettingsDrafts();
  S.form = null; // a tab leaves New doc / Edit details without saving (§5.1)
  flushFrameNote();
  S.undo = [];
  S.route = t === "docs" ? "home" : t;
  render();
  checkStale();
  document.getElementById("tab-" + t)?.focus();
}

const orphans = () => (S.diff?.orphans ?? []).filter((o) => o.removed.length || o.conflicts.length);

/** Docs changed from the plugin: their status is checked once the Docs tab shows, not after every note. */
function checkStale() {
  if (!S.docsStale || S.route !== "home" || S.busy) return;
  S.docsStale = false;
  startBuild("status");
}

const dismissHint = () => (S.hintDismissed.add(S.route), render());
/** D1 / D2: what is selected and what can be done with it. */
function docsSelection(): Node | null {
  const sel = S.selection;
  if (!sel)
    return !S.hintOpen || S.hintDismissed.has("home")
      ? null
      : banner({ kind: "info", title: "Nothing selected on canvas", body: "Select a frame or section on the canvas to add it to documentation or mark it as a doc.", dismiss: "dismiss" }, () => (dismissHint(), focusTab("docs")));
  const co = S.co.sel;
  const name = co.kind === "annotation" ? `Annotation ${co.number}` : co.kind === "note" ? co.note.title || "Note" : co.kind === "frame" ? `Frame on ${co.around.name}` : co.kind === "arrow" ? "Flow arrow" : sel.name;
  const mark = sel.markable ? secondaryBtn("Mark as doc", { id: "mark-btn", iconBefore: "tag", md: true, onClick: () => !S.busy && send({ type: "mark" }) }) : null;
  const help = sel.docId
    ? "This is already a doc."
    : sel.inDoc
      ? "This is inside a doc."
      : mark
        ? "Add copies the frame and its annotations into a doc. Mark as doc turns the frame or section itself into a doc."
        : sel.ids.length
          ? co.kind === "note"
            ? "Add copies the note into a doc."
            : "Add copies the selection and its annotations into a doc."
          : "This can't be added to a doc.";
  const flow = co.kind === "many" && co.count > 1 ? flowBtn() : null;
  return callout(name, null, mark || flow || sel.ids.length ? h("div", { class: "btn-row add-row" }, mark, flow, sel.ids.length ? addBtn(sel, name) : null) : null, h("span", { class: "help" }, flow ? `${FLOW_HELP} ${help}` : help));
}

const FLOW_HELP = "Create flow draws arrows from one to the next, in the order you selected them.";
const flowBtn = () => secondaryBtn("Create flow", { id: "flow-btn", iconBefore: "arrow", md: true, onClick: () => cmd({ type: "flow" }) });

const addBtn = (sel: NonNullable<SelectionInfo>, name: string) => secondaryBtn("Add to documentation", { id: "add-btn", iconBefore: "filePlus", md: true, onClick: () => addToDocumentation(sel, name) });
/** No doc: New doc first (Q-J10). One: straight in. Several: ask (D4). */
function addToDocumentation({ ids, pageId }: NonNullable<SelectionInfo>, name: string) {
  const docs = S.docs.filter((d) => !d.duplicate);
  const add = (docId: string) => cmd({ type: "addToDoc", docId, ids });
  if (!docs.length) return openForm(undefined, { ids, name });
  if (docs.length === 1) return add(docs[0].docId);
  pickDoc(docs, pageId, add);
}
function pickDoc(all: DocInfo[], pageId: string, onPick: (docId: string) => void) {
  const here = (d: DocInfo) => d.pageId === pageId;
  const docs = [...all.filter(here), ...all.filter((d) => !here(d))];
  if (!docs.length) return; // the list is behind the canvas
  let chosen = docs[0].docId;
  const box = h("div", { class: "pick-doc" });
  const draw = () =>
    box.replaceChildren(
      radioCards({
        id: "pick",
        label: "Doc",
        selected: chosen,
        options: docs.map((d) => ({ value: d.docId, name: d.title, desc: `${here(d) ? "On this page" : `Page ${d.page}`} · ${plural(d.counts.sections, "section")}` })),
        onSelect: (v) => ((chosen = v), draw()),
      }),
    );
  draw();
  dialog({ kind: "info", title: "Add to which doc?", body: box }, [{ label: "Cancel", onClick: () => {} }, { label: "Add to doc", primary: true, onClick: () => onPick(chosen) }]);
  document.getElementById("pick-" + chosen)?.focus();
}

function listHead(): HTMLElement {
  const busy = S.refreshing && !!S.busy;
  const { owner, repo, docsFolder } = eff();
  const row = h(
    "div",
    { class: "list-head" },
    heading(1, `Docs ${countText(S.docs.length)}`.trim()),
    h(
      "div",
      { class: "list-tools" },
      isLocal() || !S.docs.length ? null : inLink("Download all", () => startBuild("zip")),
      h(
        "button",
        { type: "button", id: "refresh-btn", class: "icon-btn hdr", "aria-label": "Refresh docs", title: "Refresh", "aria-busy": busy ? "true" : undefined, onclick: () => !S.busy && refresh() },
        icon("reload", 16, 1.8, busy ? "spin" : ""),
      ),
    ),
  );
  if (isLocal()) return row;
  return h("div", { class: "notes-head" }, row, h("p", { class: "help saves-to" }, "Saves to ", code(`${owner}/${repo} · ${syncBranch() || "default branch"} · ${docsFolder ? docsFolder + "/" : "/"}`)));
}

function homeBody(empty: boolean): (Node | string)[] {
  const out: (Node | string)[] = [];
  out.push(listHead());
  if (isLocal()) {
    if (!S.user.noRepoDismissed)
      out.push(
        banner(
          { kind: "info", title: "No repository connected", body: "Docs are only saved locally, you have to download them.", link: { label: "Connect GitHub", action: "setupGitHub" }, dismiss: "dismiss" },
          (a) => (a === "dismiss" ? (saveUser({ noRepoDismissed: true }), render(), focusTab("docs")) : onBannerAction(a)),
        ),
      );
  } else {
    if (!S.user.token)
      out.push(banner({ kind: "info", title: "Add your token to sync", body: "Your token is personal and stays on this computer.", link: { label: "Add token", action: "replaceToken" } }, onBannerAction));
    if (S.remoteBanner) out.push(banner(S.remoteBanner, onBannerAction));
    const exp = expiryBanner(S.tokenExpires);
    if (exp) out.push(banner(exp, onBannerAction));
    if (S.branchMissing) out.push(banner({ kind: "info", title: "Branch will be created", body: `${syncBranch()} does not exist yet. It is created on your first sync.` }, onBannerAction));
  }
  if (S.notice) out.push(banner({ ...S.notice, dismiss: "dismissNotice" }, (a) => (a === "dismissNotice" ? ((S.notice = null), render()) : onBannerAction(a))));
  out.push(docsSelection() ?? "");
  out.push(h("div", { class: S.busy ? "small" : "sr-only", role: "status" }, S.busy || ""));

  if (empty) {
    out.push(h("div", { class: "empty" }, h("p", { class: "empty-title" }, "No docs yet."), h("p", { class: "lead" }, "Create one with New doc, or select a frame on the canvas.")));
    return out;
  }
  for (const d of S.docs) out.push(docCard(d));
  for (const o of orphans()) {
    const issues: Issue[] = [];
    if (o.removed.length)
      issues.push({ kind: "warning", banner: { kind: "warning", title: "Frame is gone", body: `Its frame no longer exists. ${plural(o.removed.length, "file")} will be deleted on the next sync, after you confirm.` } });
    if (o.conflicts.length) issues.push({ kind: "warning", banner: { kind: "warning", title: `${plural(o.conflicts.length, "file")} edited in GitHub`, body: "It will be kept." } });
    out.push(card("orphan-" + o.docId, o.path.split("/").pop() ?? o.path, frameLink("Frame no longer exists", "", null), issues, false));
  }
  return out;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** kind info: an explanation under Show more that doesn't change the status label */
type Issue = { kind: IssueKind | "info"; banner: BannerModel; onAction?: (a: string) => void };
const STATE_KIND: Record<ReturnType<typeof docState>["kind"], StatusKind> = { synced: "success", notSynced: "info", warning: "warning", conflict: "warning", error: "error" };

/**
 * Doc card (HANDOFF-02 §3, HANDOFF-04 §4.3): name + status, description, frame link + Show more (on every card),
 * then the issue banners and the read-only details when open.
 */
function card(key: string, name: string, frame: HTMLElement, issues: Issue[], synced: boolean, extra: Node[] = [], o: { desc?: string; counts?: string; details?: Node[] } = {}): HTMLElement {
  const st = docState(issues.flatMap((i) => (i.kind === "info" ? [] : [i.kind])), synced);
  const id = key.replace(/[^A-Za-z0-9_-]/g, "-");
  const open = S.expanded.has(key);
  const toggle = showMore(open, "d-" + id, () => {
    if (open) S.expanded.delete(key);
    else S.expanded.add(key);
    render();
  });
  toggle.setAttribute("id", "more-" + id);
  return h(
    "div",
    { class: "card doc" },
    h("div", { class: "doc-head" }, h("div", { class: "doc-name", id: "n-" + id }, name), statusLabel(STATE_KIND[st.kind], st.label)),
    o.desc ? h("div", { class: "doc-desc", title: o.desc }, o.desc) : null,
    o.counts ? h("div", { class: "doc-counts" }, o.counts) : null,
    h("div", { class: "doc-row" }, frame, toggle),
    open
      ? h(
          "div",
          { class: "doc-details", id: "d-" + id, role: "group", "aria-labelledby": "n-" + id },
          ...issues.map((i) => banner(i.banner, i.onAction ?? onBannerAction, { role: null })),
          ...(o.details ?? []),
        )
      : null,
    ...extra,
  );
}

const issueHref = (u: string) => (/^[a-z]+:\/\//i.test(u) ? u : "https://" + u);

/** The filled-in details, read-only, then Edit details / Add details (§4.3). */
function detailRows(d: DocInfo): Node[] {
  const row = (label: string, value: Node | string) => h("div", { class: "detail" }, h("span", { class: "label" }, label), h("div", { class: "detail-v" }, value));
  const { issues, info } = d.details;
  const rows = [
    issues.length ? row("Related issue", h("span", {}, ...issues.map((u) => h("a", { class: "detail-link", href: issueHref(u), target: "_blank", rel: "noreferrer" }, u)))) : null,
    ...info.map((i) => row(i.title || "Additional information", i.text)),
  ].filter((r): r is HTMLDivElement => !!r);
  return [
    ...(rows.length ? rows : [h("p", { class: "small-muted" }, "Nothing added yet.")]),
    secondaryBtn(rows.length ? "Edit details" : "Add details", { id: "edit-" + d.docId.replace(/[^A-Za-z0-9_-]/g, "-"), onClick: () => openForm(d) }),
  ];
}

function docCard(d: DocInfo): Node {
  const issues: Issue[] = [];
  const err = S.syncErrors.get(d.docId);
  if (err) issues.push({ kind: "error", banner: err });
  const dd = S.diff?.docs.find((x) => x.docId === d.docId);
  if (dd?.status === "conflict")
    issues.push({
      kind: "conflict",
      banner: {
        kind: "warning",
        title: "Changed in both places",
        body: "This doc changed in Figma and in GitHub since the last sync. Choose which version to keep on the next sync.",
        link: { label: "Choose version", action: "chooseVersion" },
      },
      // shortcut: the choose-version flow isn't designed (Q8); this opens the round-1 "keep Figma's version" dialog.
      onAction: () => void confirmOverwrite(d, dd.conflicts),
    });
  if (d.duplicate)
    issues.push({
      kind: "warning",
      banner: { kind: "warning", title: "Duplicate frame", body: "This frame has the same doc ID as another frame. Give it a new ID before syncing.", link: { label: "Assign new ID", action: "reId" } },
      onAction: () => send({ type: "reId", docId: d.docId }),
    });
  for (const w of S.built.find((b) => b.docId === d.docId)?.warnings ?? []) issues.push({ kind: "warning", banner: { kind: "warning", title: "Image skipped", body: w } });
  const extra = S.overwrite.has(d.docId)
    ? [
        banner({ kind: "info", title: "Will be overwritten", body: "Figma’s version replaces the GitHub edits on the next sync.", link: { label: "Undo", action: "undo" } }, () => {
          S.overwrite.delete(d.docId);
          recomputeDiff();
          render();
        }),
      ]
    : [];
  const where = `${d.page} / ${d.name}`;
  const synced = !isLocal() && dd?.status === "up to date";
  // A new doc gets no banner: the NOT SYNCED label already says it (HANDOFF-04 review).
  if (!isLocal() && dd?.status === "changed")
    issues.push({ kind: "info", banner: { kind: "info", title: "Changed in Figma", body: "Edited since the last sync. The next sync updates the file on GitHub." } });
  return card(d.docId, d.relPath.split("/").pop() ?? d.relPath, frameLink("Show on canvas", where, () => send({ type: "focus", docId: d.docId })), issues, synced, extra, {
    desc: d.details.description.trim(),
    counts: d.counts.sections ? [plural(d.counts.sections, "section"), plural(d.counts.screens, "screen"), plural(d.counts.notes, "note")].join(" · ") : "",
    details: detailRows(d),
  });
}

/** New doc + Sync all, or Download all .zip without a repository (handoff 05 §6.1). */
function homeFooter(): Node[] {
  const busy = !!S.busy;
  const none = !S.docs.length; // Q5: nothing to download or sync
  const main = isLocal()
    ? primaryBtn("Download all .zip", { onClick: () => startBuild("zip"), iconBefore: "download", busy: busy && !S.syncing, disabled: none })
    : primaryBtn(S.syncing ? "Syncing…" : "Sync all", { onClick: trySync, iconBefore: "refresh", busy, disabled: none || !canSync() });
  return [footerRow(secondaryBtn("New doc", { id: "new-doc-btn", iconBefore: "filePlus", onClick: () => openForm() }), main)];
}

// ---------- New doc (handoff 05 §6.5) / Edit details (HANDOFF-04 §5.2) ----------
const SECTIONS: { type: SectionType; name: string; desc: string; on: boolean }[] = [
  { type: "table", name: "Table", desc: "Links and facts in rows: issue, prototype, owner.", on: true },
  { type: "screen", name: "Screens", desc: "Each screen with its annotations beside it. Filled by Add to documentation, portrait or landscape by the frame's shape.", on: true },
  { type: "flow", name: "Flow", desc: "Several screens in a row, joined by flow arrows.", on: false },
  { type: "before-after", name: "Before and after", desc: "Two screens side by side to compare.", on: false },
  { type: "notes", name: "Notes", desc: "Notes you add from the plugin. Place them anywhere in the section.", on: true },
  { type: "text", name: "Text", desc: "A heading and free text.", on: false },
];
const hasInfo = (i: InfoItem) => !!(i.id || i.title.trim() || i.text.trim());
const fieldsOf = (f: FormFields): FormFields => ({ title: f.title.trim(), description: f.description, issues: f.issues, info: f.info.filter(hasInfo), sections: f.sections });

/** No doc: New doc, optionally with something to put in it. A doc: Edit details (48), filled in from the doc. */
function openForm(d?: DocInfo, add?: { ids: string[]; name: string }) {
  const base = d ? { title: d.title, ...structuredClone(d.details) } : { title: "", ...EMPTY_DETAILS };
  S.form = { ...base, sections: SECTIONS.filter((x) => x.on).map((x) => x.type), docId: d?.docId, removed: [], add: add?.ids ?? [], addName: add?.name ?? "", issueDraft: "", infoDraft: { title: "", text: "" }, infoOpen: base.info.length > 0, sectionsOpen: true };
  if (d) S.form.initial = JSON.stringify(fieldsOf(S.form));
  S.notice = null;
  go("docForm");
}

function closeForm(focusId?: string) {
  S.form = null;
  go("home");
  if (focusId) document.getElementById(focusId)?.focus();
}

/** Why the main button is disabled, or "" when it can be used. */
function formBlocked(f: DocForm): string {
  if (!f.title.trim()) return "Add a title first";
  if (f.docId && JSON.stringify(fieldsOf(withDraft(f))) === f.initial) return "Nothing has changed yet";
  return "";
}
/** A link or information still in the inputs counts as added, so it isn't lost on Create / Save. */
const withDraft = (f: DocForm): DocForm => ({
  ...f,
  issues: f.issueDraft.trim() ? [...f.issues, f.issueDraft.trim()] : f.issues,
  info: hasInfo(f.infoDraft) ? [...f.info, { ...f.infoDraft }] : f.info,
});

function submitForm() {
  const f = S.form;
  if (!f || formBlocked(f)) return;
  const v = fieldsOf(withDraft(f));
  const details: DocDetails = { description: v.description, issues: v.issues, info: v.info };
  if (f.docId) {
    S.expanded.add(f.docId); // the card stays open (§5.2)
    send({ type: "saveDetails", docId: f.docId, title: v.title, details, removed: f.removed });
    closeForm("edit-" + f.docId.replace(/[^A-Za-z0-9_-]/g, "-"));
  } else {
    send({ type: "newDoc", doc: { ...details, title: v.title, sections: v.sections, add: f.add } });
    closeForm();
  }
}

/** Update the main button in place while typing (no re-render, so the caret and scroll stay). */
function syncSubmit() {
  const b = document.getElementById("form-submit");
  if (!b || !S.form) return;
  const why = formBlocked(S.form);
  setDisabled(b, !!why);
  if (why) b.setAttribute("title", why);
  else b.removeAttribute("title");
}

function areaField(id: string, label: string, value: string, placeholder: string, onInput: (v: string) => void, help?: string, optional = true) {
  const t = textArea({ id, value, placeholder, height: 76, onInput: (v) => (onInput(v), syncSubmit()) });
  if (help) t.setAttribute("aria-describedby", id + "-help");
  return h("div", { class: "field" }, h("label", { for: id }, label, optional ? h("span", { class: "opt" }, "(optional)") : null), t, help ? h("div", { class: "help", id: id + "-help" }, help) : null);
}

function vDocForm() {
  const f = S.form as DocForm;
  const isNew = !f.docId;
  const set = (patch: Partial<DocForm>) => (Object.assign(f, patch), syncSubmit());

  const title = field({
    id: "f-title",
    label: "Title",
    required: true,
    value: f.title,
    placeholder: "e.g. Checkout payment form",
    help: isNew ? "Becomes the file name and the heading." : "Filled in from the doc. Becomes the file name and the heading.",
    onInput: (v) => set({ title: v }),
  });

  const addIssue = () => {
    const v = f.issueDraft.trim();
    if (!v) return;
    f.issues = [...f.issues, v];
    f.issueDraft = "";
    render();
  };
  const issue = field({ id: "f-issue", label: "Related issue", optional: true, value: f.issueDraft, placeholder: "https://github.com/…/issues/142", help: "Paste a link and add it. Add as many as you like, one at a time.", onInput: (v) => set({ issueDraft: v }) });
  const issueInput = issue.querySelector("input") as HTMLInputElement;
  issueInput.onkeydown = (e) => {
    if (e.key === "Enter") (e.preventDefault(), addIssue());
  };
  // F4: paste → Add → into the list below, the field empties
  const issueRow = h("div", { class: "input-row" });
  issueInput.replaceWith(issueRow);
  issueRow.append(issueInput, secondaryBtn("Add", { id: "f-issue-add", onClick: () => (addIssue(), document.getElementById("f-issue")?.focus()) }));
  if (f.issues.length)
    issue.append(
      h(
        "ul",
        { class: "issue-list", "aria-label": "Related issues" },
        ...f.issues.map((u, i) =>
          h(
            "li",
            { class: "issue-item" },
            h("span", { class: "issue-t" }, u),
            h(
              "button",
              {
                type: "button",
                class: "icon-btn",
                id: "rm-issue-" + i,
                "aria-label": `Remove ${u}`,
                title: "Remove",
                onclick: () => {
                  f.issues = f.issues.filter((_, j) => j !== i);
                  render();
                  document.getElementById(f.issues.length ? "rm-issue-" + Math.min(i, f.issues.length - 1) : "f-issue")?.focus();
                },
              },
              icon("close", 16, 1.8),
            ),
          ),
        ),
      ),
    );

  // F5: same pattern as the links: title + text → Add → listed like a note, the fields empty
  const addInfo = () => {
    if (!hasInfo(f.infoDraft)) return document.getElementById("f-info-t")?.focus();
    f.info = [...f.info, { ...f.infoDraft }];
    f.infoDraft = { title: "", text: "" };
    render();
    document.getElementById("f-info-t")?.focus();
  };
  const infoEntry = (x: InfoItem, i: number) =>
    h(
      "li",
      { class: "note static" },
      h(
        "div",
        { class: "note-head" },
        h("span", { class: "title3" }, x.title.trim() || "Additional information"),
        iconBtn("trash", "Remove", `Remove ${x.title.trim() || `information ${i + 1}`}`, () => {
          if (x.id) f.removed.push(x.id);
          f.info = f.info.filter((y) => y !== x);
          render();
          document.getElementById("f-info-t")?.focus();
        }),
      ),
      x.text.trim() ? h("p", { class: "note-t" }, x.text) : null,
    );
  const info = h(
    "section",
    { class: "form-group" },
    listHeading({ id: "f-info", text: "Additional information", optional: true, count: f.info.length || undefined, open: f.infoOpen, controls: "f-info-body", onToggle: () => ((f.infoOpen = !f.infoOpen), render()) }),
    f.infoOpen
      ? h(
          "div",
          { class: "form-group", id: "f-info-body" },
          h("span", { class: "help" }, "Anything else the doc should say, written like a note: a title and the text. Each one becomes a Text section."),
          field({ id: "f-info-t", label: "Title", value: f.infoDraft.title, placeholder: "Why are we changing it?", onInput: (v) => ((f.infoDraft.title = v), syncSubmit()) }),
          areaField("f-info-n", "Note", f.infoDraft.text, "Write it like a note. It becomes a Text section.", (v) => (f.infoDraft.text = v)),
          secondaryBtn("Add", { id: "f-info-add", iconBefore: "plus", onClick: addInfo }),
          f.info.length ? h("ul", { class: "notes", "aria-label": "Additional information" }, ...f.info.map(infoEntry)) : null,
        )
      : null,
  );
  const sections = h(
    "section",
    { class: "form-group" },
    listHeading({ id: "f-sec", text: "Sections", open: f.sectionsOpen, controls: "f-sec-body", onToggle: () => ((f.sectionsOpen = !f.sectionsOpen), render()) }),
    f.sectionsOpen
      ? h(
          "div",
          { class: "form-group", id: "f-sec-body" },
          h("span", { class: "help" }, "The building blocks of a doc. Empty sections stay on the canvas as a guide but are left out of the export."),
          ...SECTIONS.map((x) =>
            checkCard({ id: "f-sec-" + x.type, name: x.name, desc: x.desc, checked: f.sections.includes(x.type), onChange: (on) => (f.sections = on ? [...f.sections, x.type] : f.sections.filter((t) => t !== x.type)) }),
          ),
        )
      : null,
  );
  // only while someone creates the first doc of this file
  const tip =
    isNew && !S.docs.length && !S.user.docTipDismissed
      ? banner(
          {
            kind: "info",
            title: "Edit your docs freely",
            body: "Move, resize, restyle or delete anything inside a doc frame. Nothing breaks: the plugin keeps track of every section. To add screens and notes, select them and use Add to documentation.",
            dismiss: "dismiss",
          },
          () => (saveUser({ docTipDismissed: true }), render(), document.getElementById("f-title")?.focus()),
        )
      : null;

  const blocked = formBlocked(f);
  const view = h(
    "div",
    { class: "screen" },
    tabBar("docs"),
    h(
      "main",
      { class: "screen-body form" },
      heading(1, isNew ? "New doc" : "Edit details"),
      h("p", { class: "help" }, isNew ? "Name the doc and pick what it starts with. You can add, move and delete sections on the canvas later." : "Change the details of this doc or add new ones."),
      tip,
      f.add.length ? banner({ kind: "info", title: "Create a doc first", body: `This file has no doc yet. ${f.addName} will be added to the new one.` }, onBannerAction) : null,
      title,
      areaField("f-desc", "Description", f.description, "e.g. The new payment form in checkout, for the web team. Saved cards are out of scope.", (v) => (f.description = v), "What is this doc about? Who is it for? What is out of scope?"),
      issue,
      info,
      isNew ? sections : null,
    ),
    h(
      "footer",
      { class: "screen-footer home" },
      footerRow(
        secondaryBtn("Cancel", { onClick: () => closeForm(isNew ? "new-doc-btn" : undefined) }),
        primaryBtn(isNew ? "Create doc" : "Save changes", { id: "form-submit", onClick: submitForm, disabled: !!blocked, title: blocked || undefined }),
      ),
    ),
  );
  view.onkeydown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".scrim")) return;
    e.preventDefault();
    closeForm(isNew ? "new-doc-btn" : undefined);
  };
  return view;
}

// ---------- Companion (handoff 05 §3): one screen that follows the canvas selection ----------
const cmd = (c: CompanionCmd) => send({ type: "companion", cmd: c });
const TITLE_HELP = "Left empty, the note gets a default title.";
const NOTE_PLACEHOLDER = "Write it down before you forget it…";
const newTitle = () => nextTitle([...S.co.notes, ...S.co.canvas].map((n) => n.title));
const selKey = (s: CompanionSel) => ("note" in s ? s.note.id : "id" in s ? s.id : s.kind);
const tabBar = (active: Tab) => tabs(active, listed().length, S.docs.length, switchTab);
const noticeBanner = () => (S.notice ? banner({ ...S.notice, dismiss: "dismissNotice" }, (a) => (a === "dismissNotice" ? ((S.notice = null), render()) : onBannerAction(a))) : null);

/** Title + Note, the same ids in every state, so focus survives a state change (e.g. frame → annotation). */
function noteFields(v: { title: string; text: string }, o: { placeholder?: string; noteHelp?: string; error?: string; onTitle: (v: string) => void; onText: (v: string) => void; onBlur?: () => void }): HTMLElement[] {
  const title = field({ id: "c-title", label: "Title", optional: true, value: v.title, placeholder: newTitle(), help: TITLE_HELP, onInput: o.onTitle, onCommit: o.onBlur });
  const text = textArea({ id: "c-text", value: v.text, placeholder: o.placeholder ?? NOTE_PLACEHOLDER, height: 76, describedBy: [o.error && "c-text-err", o.noteHelp && "c-text-help"].filter(Boolean).join(" ") || undefined, onInput: o.onText });
  text.setAttribute("aria-required", "true");
  if (o.error) text.setAttribute("aria-invalid", "true");
  if (o.onBlur) text.onblur = o.onBlur;
  return [
    title,
    h(
      "div",
      { class: "field" },
      h("label", { for: "c-text" }, "Note", h("span", { class: "req", "aria-hidden": "true" }, "*")),
      text,
      o.error ? h("div", { class: "field-error", id: "c-text-err", role: "alert" }, icon("error", 14, 2), o.error) : null,
      o.noteHelp ? h("div", { class: "help", id: "c-text-help" }, o.noteHelp) : null,
    ),
  ];
}
const savedToTab = () => h("span", { class: "help" }, "Notes are saved to a separate tab.");

/** New note (C1a, C2, C3). The text stays while the selection changes: write first, then pick the object. */
function noteForm(title: string, primary: () => HTMLElement): HTMLElement {
  return h(
    "section",
    { class: "card co-card", "aria-labelledby": "c-form" },
    sectionHeading(title, "c-form"),
    ...noteFields(S.note, {
      error: S.noteError,
      onTitle: (v) => (S.note.title = v),
      onText: (v) => {
        S.note.text = v;
        const b = primary();
        setDisabled(b, !v.trim() || S.noteBusy);
        b.title = v.trim() ? "" : "Write a note first";
        if (S.noteError && v.trim()) ((S.noteError = ""), render());
      },
    }),
    colorPicker({ id: "c-colour", label: "Colour", selected: S.note.colour, onSelect: (c) => ((S.note.colour = c), render()) }),
    savedToTab(),
  );
}
/** Save (secondary, always on) + the state's primary, disabled until there is a note. */
function noteFooter(save: string, primary: { label: string; icon: IconName; run: (n: NoteDraft) => void }) {
  const go = (run: (n: NoteDraft) => void) => {
    if (S.noteBusy) return;
    if (!S.note.text.trim()) {
      S.noteError = "Write a note first.";
      render();
      return document.getElementById("c-text")?.focus();
    }
    S.noteBusy = true; // until main answers, so a double click adds one note
    run({ ...S.note });
  };
  const empty = !S.note.text.trim();
  const b = primaryBtn(primary.label, { id: "c-primary", iconBefore: primary.icon, disabled: empty || S.noteBusy, title: empty ? "Write a note first" : undefined, onClick: () => go(primary.run) });
  return { b, row: footerRow(secondaryBtn(save, { id: "c-save", onClick: () => go((note) => cmd({ type: "saveNote", note })) }), b) };
}

const callout = (name: string, kind: { label: string; icon: IconName } | null, ...kids: (Node | null)[]) =>
  h(
    "section",
    { class: "card co-card callout", "aria-label": "Selected on canvas" },
    h(
      "div",
      { class: "callout-head" },
      h("div", { class: "callout-t" }, h("span", { class: "label" }, "Selected on canvas"), h("span", { class: "title3" }, name)),
      kind ? h("span", { class: "label kind" }, icon(kind.icon, 12, 2.2), kind.label) : null,
    ),
    ...kids,
  );
const linkedRow = (l: LinkedObject, unlink = false) =>
  h(
    "div",
    { class: "linked" },
    icon("dashed", 16, 1.8),
    h("span", { class: "linked-t" }, h("span", { class: "mono" }, l.name)),
    unlink ? iconBtn("unlink", "Unlink", `Unlink ${l.name}`, () => (document.getElementById("links-toggle")?.focus(), cmd({ type: "unlink", markerId: l.id }))) : null,
  );
const deleteBtn = (onClick: () => void) => secondaryBtn("Delete", { id: "c-delete", iconBefore: "trash", onClick });
const editFooter = (text: string, onDelete: () => void) => [h("div", { class: "edit-foot" }, h("span", { class: "help" }, text), deleteBtn(onDelete))];

// Autosave: the canvas follows a short typing pause, or leaving the field.
let editTimer: ReturnType<typeof setTimeout> | undefined;
let unsaved: CompanionCmd | null = null;
function flushEdit() {
  clearTimeout(editTimer);
  const c = unsaved;
  unsaved = null;
  if (c) cmd(c);
}
function saveSoon(c: CompanionCmd | null) {
  unsaved = c;
  clearTimeout(editTimer);
  if (c) editTimer = setTimeout(flushFrameNote, 500);
}
function editNote(patch: Partial<NoteDraft> & { number?: number }) {
  const s = S.co.sel;
  if (!("note" in s)) return;
  saveSoon({ type: "edit", id: s.note.id, patch: { ...(unsaved?.type === "edit" ? unsaved.patch : {}), ...patch } });
}
/** C6b: nothing is created until there is text; sent once, then the frame arrives back as an annotation. */
function editFrameNote() {
  const s = S.co.sel;
  if (s.kind === "annotation" || s.kind === "note") return editNote({ title: S.edit.title, text: S.edit.text });
  if (s.kind !== "frame" || S.frameSent) return;
  saveSoon(S.edit.text.trim() ? { type: "frameNote", frameId: s.id, title: S.edit.title, text: S.edit.text } : null);
}
function flushFrameNote() {
  if (unsaved?.type === "frameNote") S.frameSent = JSON.stringify([S.edit.title, S.edit.text]);
  flushEdit();
}

/** Fields of the selected note. A field being typed in keeps its text; everything else follows the canvas. */
function loadEdit(prev: CompanionSel, s: CompanionSel) {
  const same = selKey(prev) === selKey(s);
  if (S.frameOpen && prev.kind === "frame" && s.kind === "annotation" && s.links.some((l) => l.id === prev.id)) {
    const typedOn = S.frameSent !== JSON.stringify([S.edit.title, S.edit.text]);
    S.frameOpen = false;
    S.frameSent = "";
    S.edit.number = String(s.number);
    if (typedOn) editNote({ title: S.edit.title, text: S.edit.text }); // typed while the annotation was being made
    return;
  }
  if (!same) {
    S.frameOpen = false;
    S.frameSent = "";
  }
  if (!("note" in s)) {
    if (!same) S.edit = { title: "", text: "", number: "" };
    return;
  }
  const typing = same && document.hasFocus() ? document.activeElement?.id : "";
  const open = same && unsaved?.type === "edit" ? unsaved.patch : {};
  if (typing !== "c-title" && open.title === undefined) S.edit.title = s.note.title;
  if (typing !== "c-text" && open.text === undefined) S.edit.text = s.note.text;
  if (s.kind === "annotation" && typing !== "c-number" && open.number === undefined) S.edit.number = String(s.number);
}

const cancelPick = () => cmd({ type: "pick", mode: null });

function vCompanion() {
  const s = S.co.sel;
  const { body, footer } = companionState(s);
  return h(
    "div",
    { class: "screen" },
    tabBar("companion"),
    h(
      "main",
      { class: "screen-body" },
      heading(1, "Companion"),
      noticeBanner(),
      ...body,
      flowCard(), // in every state, so nobody gets stuck in Auto connect
    ),
    h("footer", { class: "screen-footer" }, ...footer),
  );
}

const flowColour = (id: string, label: string) => colorPicker({ id, label, selected: S.co.prefs.flowColor, onSelect: (c) => setPrefs({ flowColor: c }) });
const flowCard = () =>
  h(
    "section",
    { class: "card co-card", "aria-label": "Flow" },
    switchCtl({
      id: "auto-connect",
      label: "Auto connect flow (Shift-click)",
      help: "Click frames one after another to connect them. They are drawn from the last selected frame to the next one.",
      checked: S.co.prefs.autoConnect,
      onChange: (v) => setPrefs({ autoConnect: v }),
    }),
    S.co.prefs.autoConnect ? flowColour("c-flow-colour", "Flow arrow colour") : null,
  );

function companionState(s: CompanionSel): { body: (Node | null)[]; footer: Node[] } {
  const colour = (selected: string, onSelect: (c: string) => void, label = "Colour") => colorPicker({ id: "c-colour", label, selected, onSelect });
  switch (s.kind) {
    case "none":
    case "many": {
      const f = noteFooter("Save note", { label: "Put on canvas", icon: "noteAdd", run: (note) => cmd({ type: "place", note }) });
      const many = s.kind === "many";
      const flow = s.kind === "many" && s.count > 1;
      const add = flow && S.selection?.ids.length ? addBtn(S.selection, S.selection.name) : null;
      return {
        body: [
          S.hintDismissed.has("companion") || S.co.prefs.autoConnect || flow || (!many && !S.hintOpen)
            ? null
            : banner(
                {
                  kind: "info",
                  title: many ? "Several objects selected" : "Nothing selected on canvas",
                  body: many ? "Select one object for more options." : "Select something on the canvas for more options, like flow arrows and annotations.",
                  dismiss: "dismiss",
                },
                () => (dismissHint(), document.getElementById("c-title")?.focus()),
              ),
          noteForm("New note", () => f.b),
          flow
            ? callout(
                `${s.count} objects`,
                null,
                h("div", { class: "btn-row add-row" }, flowBtn(), add),
                h("span", { class: "help" }, FLOW_HELP + (add ? " Add to documentation copies the selection and its annotations into a doc." : "")),
                S.co.prefs.autoConnect ? null : flowColour("c-arrow-colour", "Flow arrow colour"),
              )
            : null,
        ],
        footer: [f.row],
      };
    }
    case "object": {
      const f = noteFooter("Save as note", { label: "Annotate", icon: "pin", run: (note) => cmd({ type: "annotate", note }) });
      const picking = S.co.picking === "arrow";
      const arrow = secondaryBtn("Flow arrow", { id: "c-arrow", iconBefore: "arrow", md: true, onClick: () => (picking ? cancelPick() : cmd({ type: "pick", mode: { type: "arrow", id: s.id } })) });
      arrow.setAttribute("aria-pressed", String(picking));
      const frame = secondaryBtn("Frame", { id: "c-frame", iconBefore: "dashed", md: true, title: "Puts a coloured border around the object, without a number", onClick: () => cmd({ type: "frame", colour: S.note.colour }) });
      const add = !picking && S.selection?.ids.length ? addBtn(S.selection, s.name) : null;
      const box = callout(
        s.name,
        null,
        h("div", { class: "btn-row pair" }, arrow, frame),
        add,
        h(
          "span",
          { class: "help" },
          picking ? "Click the frame the flow goes to. The arrow is drawn automatically." : "Frame adds a coloured border, without a number." + (add ? " Add to documentation copies the frame and its annotations into a doc." : ""),
        ),
        picking && !S.co.prefs.autoConnect ? flowColour("c-arrow-colour", "Flow arrow colour") : null,
      );
      return { body: [noteForm("New annotation", () => f.b), box], footer: [f.row] };
    }
    case "annotation":
    case "note": {
      const ann = s.kind === "annotation" ? s : null;
      const pickingLink = S.co.picking === "link";
      const linkHint = pickingLink ? h("span", { class: "help", role: "status" }, "Click the object on the canvas to link it. Press Escape to cancel.") : null;
      const pickLink = () => (pickingLink ? cancelPick() : (flushEdit(), cmd({ type: "pick", mode: { type: "link", id: s.note.id } })));
      const number = h("input", { id: "c-number", class: "mono", value: S.edit.number, inputmode: "numeric", autocomplete: "off" });
      number.oninput = () => {
        S.edit.number = number.value = number.value.replace(/\D/g, "").slice(0, 3);
        if (Number(S.edit.number)) editNote({ number: Number(S.edit.number) });
      };
      number.onblur = flushEdit;
      const remove = () => (saveSoon(null), cmd({ type: "deleteNotes", ids: [s.note.id] }));
      const body: (Node | null)[] = [
        callout(
          ann ? `Annotation ${ann.number}` : s.note.title || "Note",
          ann ? { label: "Annotation", icon: "kindAnnotation" } : { label: "Note", icon: "kindNote" },
          ...noteFields(S.edit, {
            onTitle: (v) => ((S.edit.title = v), editNote({ title: v })),
            onText: (v) => ((S.edit.text = v), editNote({ text: v })),
            onBlur: flushEdit,
          }),
          h(
            "div",
            { class: "colour-row" },
            colour(s.note.colour, (c) => ((s.note.colour = c), editNote({ colour: c }), flushEdit(), render())),
            ann ? h("div", { class: "field number" }, h("label", { for: "c-number" }, "Number"), number) : null,
          ),
          savedToTab(),
        ),
      ];
      if (!ann) {
        const annotate = primaryBtn("Annotate object", { id: "c-primary", iconBefore: "link", onClick: pickLink });
        annotate.setAttribute("aria-pressed", String(pickingLink));
        return { body, footer: [h("div", { class: "note-foot" }, linkHint ?? h("span", { class: "help" }, "Saves as you type. You can also edit the note on the canvas."), footerRow(deleteBtn(remove), annotate))] };
      }
      body.push(
        listHeading({ id: "links-toggle", text: "Linked to", count: ann.links.length, open: S.linksOpen, controls: "c-links", onToggle: () => ((S.linksOpen = !S.linksOpen), render()) }),
        S.linksOpen
          ? h(
              "div",
              { id: "c-links", class: "linked-list" },
              ...ann.links.map((l) => linkedRow(l, true)),
              h("button", { type: "button", id: "c-link-more", class: "ghost blue", "aria-pressed": String(pickingLink), onclick: pickLink }, icon("plus", 16, 2), "Link another object"),
              linkHint,
            )
          : null,
      );
      return { body, footer: editFooter("Saves as you type. You can also edit it on the canvas.", remove) };
    }
    case "frame":
      return {
        body: [
          callout(
            `Frame on ${s.around.name}`,
            { label: "Frame", icon: "dashed" },
            ...(S.frameOpen
              ? noteFields(S.edit, {
                  placeholder: "What should people know about this object?",
                  noteHelp: "The annotation is only added once you type a note. Leave it empty and the frame stays a frame.",
                  onTitle: (v) => ((S.edit.title = v), editFrameNote()),
                  onText: (v) => ((S.edit.text = v), editFrameNote()),
                  onBlur: flushFrameNote,
                })
              : []),
            colour(s.colour, (c) => ((s.colour = c), cmd({ type: "colour", id: s.id, colour: c }), render())),
            S.frameOpen
              ? h("button", { type: "button", id: "c-frame-note", class: "ghost blue", onmousedown: (e: Event) => e.preventDefault(), onclick: () => (saveSoon(null), (S.edit = { title: "", text: "", number: "" }), (S.frameOpen = false), render()) }, "Remove note")
              : secondaryBtn("Add a note", { id: "c-frame-note", iconBefore: "pin", md: true, onClick: () => ((S.frameOpen = true), render(), document.getElementById("c-text")?.focus()) }),
          ),
          sectionHeading("Around"),
          linkedRow(s.around),
        ],
        footer: editFooter("Saves as you type. You can also change it on the canvas.", () => (saveSoon(null), cmd({ type: "deleteObject", id: s.id }))),
      };
    case "arrow":
      return {
        body: [callout("Flow arrow", { label: "Flow", icon: "arrow" }, colour(s.colour, (c) => ((s.colour = c), cmd({ type: "colour", id: s.id, colour: c }), render()), "Arrow colour"))],
        footer: editFooter("Saves as you type. You can also change it on the canvas.", () => cmd({ type: "deleteObject", id: s.id })),
      };
  }
}

/** New state from main. Only re-renders where it shows; what is being typed is kept (loadEdit). */
function onCompanionState(next: CompanionState) {
  const prev = S.co.sel;
  if (selKey(prev) !== selKey(next.sel)) flushFrameNote();
  S.co = next;
  loadEdit(prev, next.sel);
  const s = next.sel;
  const shown = S.route === "companion" || S.route === "notes" || S.route === "home";
  if (selKey(prev) !== selKey(s)) {
    if ("note" in s) S.closedGroups.delete(s.kind === "note" ? "placed" : "annotations");
    const name = { none: "Nothing", many: "Several objects", object: "name" in s ? s.name : "", annotation: "number" in s ? `Annotation ${s.number}` : "", note: "note" in s ? s.note.title : "", frame: "Frame", arrow: "Flow arrow" }[s.kind];
    if (shown) announce(`${name} selected`);
  }
  // elsewhere only the tab's count: a re-render could drop what is being typed in Settings
  if (shown) render();
  else document.querySelector("#tab-notes .count")?.replaceChildren(countText(listed().length));
  if (S.route === "notes" && selKey(prev) !== selKey(s)) document.querySelector('.note[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

// ---------- Notes tab (handoff 05 §4) ----------
/** "Remove notes once they are on the canvas": canvas notes leave the list, not the canvas. */
const listed = (): CanvasNote[] => [...S.co.notes, ...(S.co.prefs.removePlaced ? [] : S.co.canvas)];

function vNotes() {
  const { sel, notes, canvas, prefs } = S.co;
  const object = sel.kind === "object" ? sel.name : "";
  const groups = [
    { key: "private", name: "Not on canvas", list: notes as CanvasNote[] },
    { key: "placed", name: "On canvas as note", list: canvas.filter((n) => !n.number) },
    { key: "annotations", name: "Annotations", list: canvas.filter((n) => n.number) },
  ].filter((g) => g.list.length && (g.key === "private" || !prefs.removePlaced));
  // Only notes that aren't on the canvas: one plain list, no group headings.
  const plain = groups.length === 1 && groups[0].key === "private" ? groups[0] : null;
  return h(
    "div",
    { class: "screen" },
    tabBar("notes"),
    h(
      "main",
      { class: "screen-body" },
      h("div", { class: "notes-head" }, h("div", { class: "list-head" }, heading(1, `Notes ${countText(listed().length)}`.trim()), plain ? deleteAllBtn(plain) : null), h("span", { class: "help" }, "Drag a note onto the canvas to place it, or up and down to reorder. Click a placed note to find it on the canvas. Write new ones in Companion.")),
      noticeBanner(),
      S.undo.length
        ? banner({ kind: "info", title: `${plural(S.undo.length, "note")} deleted`, body: "Figma's undo doesn't cover notes that aren't on the canvas.", link: { label: "Undo", action: "undo" }, dismiss: "dismiss" }, (a) => {
            if (a === "undo") cmd({ type: "restoreNotes", notes: S.undo });
            S.undo = [];
            render();
            focusGroup("private");
          })
        : null,
      object ? callout(object, null, h("span", { class: "help" }, "Annotate links a note to it.")) : null,
      ...(plain ? [noteList(plain, object)] : groups.map((g) => noteGroup(g, object))),
      groups.length ? null : h("div", { class: "empty" }, h("p", { class: "empty-title" }, "No notes yet."), h("p", { class: "lead" }, "Write one in Companion, or select an object there to annotate it.")),
    ),
  );
}

type NoteGroup = { key: string; name: string; list: CanvasNote[] };
const noteList = (g: NoteGroup, object: string) => h("ul", { class: "notes", id: "list-" + g.key }, ...g.list.map((x) => noteItem(x, g, object)));
/** the note being dragged inside the list (D7) */
let dragging: { id: string; key: string } | null = null;
/** Move `id` to where `onto` is, within one group, and keep that order. */
function reorder(g: NoteGroup, id: string, onto: string) {
  const ids = g.list.map((n) => n.id);
  const to = ids.indexOf(onto);
  ids.splice(ids.indexOf(id), 1);
  ids.splice(to, 0, id);
  // the group's notes swap places among themselves; the rest of the list stays put
  const sorted = <T extends { id: string }>(l: T[]) => {
    const mine = ids.flatMap((id) => l.filter((x) => x.id === id));
    let k = 0;
    return l.map((x) => (ids.includes(x.id) ? mine[k++] : x));
  };
  S.co = { ...S.co, notes: sorted(S.co.notes), canvas: sorted(S.co.canvas) }; // shows at once; main confirms
  cmd({ type: "reorder", ids });
  render();
}
const deleteAllBtn = (g: NoteGroup) =>
  h("button", { type: "button", id: "all-" + g.key, class: "ghost blue", "aria-label": `Delete all ${g.list.length} ${g.name.toLowerCase()}`, onclick: () => confirmDeleteAll(g) }, "Delete all");
/** The heading is only there while the group is shown. */
const focusGroup = (key: string) => (document.getElementById("grp-" + key) ?? document.getElementById("tab-notes"))?.focus();

function noteGroup(g: NoteGroup, object: string): HTMLElement {
  const open = !S.closedGroups.has(g.key);
  const toggle = () => {
    if (!S.closedGroups.delete(g.key)) S.closedGroups.add(g.key);
    render();
  };
  return h(
    "section",
    { class: "note-group" },
    h(
      "div",
      { class: "note-group-head" },
      listHeading({ id: "grp-" + g.key, text: g.name, count: g.list.length, open, controls: "list-" + g.key, onToggle: toggle }),
      deleteAllBtn(g),
    ),
    open ? noteList(g, object) : null,
  );
}

function deleteNotes(key: string, list: CanvasNote[]) {
  S.undo = key === "private" ? list : [];
  cmd({ type: "deleteNotes", ids: list.map((n) => n.id) });
  focusGroup(key); // the card's own button is about to go
}
function confirmDeleteAll(g: { key: string; list: CanvasNote[] }) {
  const what = plural(g.list.length, g.key === "annotations" ? "annotation" : "note");
  dialog(
    { kind: "warning", title: `Delete ${what}?`, body: g.key === "private" ? "They are removed from your list." : "They are removed from the list and from the canvas, on every page of this file." },
    [{ label: "Cancel", onClick: () => {} }, { label: "Delete", primary: true, onClick: () => deleteNotes(g.key, g.list) }],
    () => focusGroup(g.key),
  );
}

function noteItem(n: CanvasNote, g: NoteGroup, object: string): HTMLElement {
  const key = g.key;
  const name = n.number ? `annotation ${n.number}` : n.title || "note";
  const tools: HTMLElement[] = [];
  const place = () => iconBtn("noteAdd", object ? "Add as note" : "Put on canvas", `Put ${name} on the canvas${object ? " as a note" : ""}`, () => cmd({ type: "place", id: n.id }), "put-" + n.id);
  if (key !== "annotations") {
    if (object) tools.push(h("button", { type: "button", id: "ann-" + n.id, class: "ghost", "aria-label": `Annotate ${object} with ${name}`, onclick: () => cmd({ type: "annotate", id: n.id }) }, icon("pin", 16, 1.8), "Annotate"));
    else tools.push(iconBtn("pin", "Select an object on the canvas first", `Annotate an object with ${name}`, null));
  }
  if (key === "private") object ? tools.push(place()) : tools.unshift(place());
  else tools.push(iconBtn("show", "Show on canvas", `Show ${name} on the canvas`, () => cmd({ type: "show", id: n.id }), "show-" + n.id));
  tools.push(iconBtn("trash", "Delete", `Delete ${name}`, () => deleteNotes(key, [n]), "del-" + n.id));
  const sel = S.co.sel;
  const li = h(
    "li",
    {
      class: "note",
      draggable: "true",
      "aria-current": "note" in sel && sel.note.id === n.id ? "true" : undefined,
      title: key === "private" ? "Drag to reorder, or onto the canvas to place it" : "Click to find it on the canvas, double-click to edit it. Drag to reorder.",
    },
    h("div", { class: "note-head" }, h("span", { class: "title3" }, n.number ? `${n.number} · ${n.title}`.replace(/ · $/, "") : n.title), ...tools),
    h("p", { class: "note-t" }, n.text),
    h("span", { class: "help" }, noteTime(n.createdAt)),
  );
  // D8 (test build): click finds it on the canvas, double-click opens it in Companion for editing. Notes not on the canvas can't be edited.
  const onButton = (e: Event) => !!(e.target as Element).closest("button");
  if (key !== "private") {
    li.onclick = (e) => !onButton(e) && cmd({ type: "show", id: n.id });
    li.ondblclick = (e) => {
      if (onButton(e)) return;
      switchTab("companion");
      setTimeout(() => document.getElementById("c-text")?.focus(), 300); // once the selection has arrived
    };
  }
  // D7: drag within the group to reorder
  li.ondragstart = () => (dragging = { id: n.id, key });
  li.ondragover = (e: DragEvent) => {
    if (!dragging || dragging.key !== key || dragging.id === n.id) return;
    e.preventDefault();
    li.classList.add("drop-target");
  };
  li.ondragleave = () => li.classList.remove("drop-target");
  li.ondrop = (e: DragEvent) => {
    e.preventDefault();
    const d = dragging;
    dragging = null;
    if (d && d.key === key && d.id !== n.id) reorder(g, d.id, n.id);
  };
  // Figma turns this message into its "drop" event at that point of the canvas (Q-C4).
  li.ondragend = (e: DragEvent) => {
    dragging = null;
    if (e.clientX >= 0 && e.clientY >= 0 && e.clientX <= innerWidth && e.clientY <= innerHeight) return; // let go inside the plugin
    parent.postMessage({ pluginDrop: { clientX: e.clientX, clientY: e.clientY, items: [{ type: "application/x-spud-note", data: n.id }] } }, "*");
  };
  return li;
}

// ---------- 23 / 24 / 25 settings ----------
function openSettings() {
  resetSettingsDrafts();
  go("settings");
}

function resetSettingsDrafts() {
  S.set = { link: repoLink(S.file.owner, S.file.repo), branch: S.file.branch, folder: S.file.docsFolder, linkError: "" };
}

function vSettings() {
  return h("div", { class: "screen" }, tabBar("settings"), h("main", { class: "screen-body settings" }, ...settingsBody()));
}

function settingsBody(): Node[] {
  return [heading(1, "Settings"), ...settingsSections()];
}

function settingsSections(): Node[] {
  if (isLocal())
    return [
      banner(
        { kind: "info", title: "Local mode", body: "Docs are not synced. Download them as .md files when you need them.", link: { label: "Set up GitHub", action: "setupGitHub" } },
        onBannerAction,
      ),
      ...documentationSettings(),
      ...companionSettings(),
      openSource(),
    ];
  return [...documentationSettings(), ...companionSettings(), fileSection(), tokenSection(), advancedSection(), openSource()];
}

function setPrefs(p: Partial<CompanionPrefs>) {
  S.co.prefs = { ...S.co.prefs, ...p };
  cmd({ type: "prefs", prefs: S.co.prefs });
  render();
}
function setOptions(o: Partial<CanvasOptions>) {
  S.co.options = { ...S.co.options, ...o };
  cmd({ type: "options", options: S.co.options });
  render();
}
/** D6: the switch is personal, the layout belongs to the file. */
function documentationSettings(): Node[] {
  return [
    h(
      "section",
      { class: "section" },
      sectionHeading("Documentation"),
      h(
        "div",
        { class: "option-card" },
        switchCtl({
          id: "s-copy",
          label: "Copy annotated screens into the doc",
          help: "Each time you annotate something, its screen is also copied into the doc on this page, with the annotation. With several docs, you pick one the first time. Without a doc, Spud makes one.",
          checked: S.co.prefs.copyAnnotated,
          onChange: (v) => setPrefs({ copyAnnotated: v }),
        }),
      ),
      radioCards({
        id: "s-layout",
        label: "Screen layout",
        selected: S.co.options.layout,
        options: [
          { value: "auto", name: "Automatic", desc: "Tall frames get annotations beside them, wide frames below them." },
          { value: "beside", name: "Beside", desc: "Annotations always in a column on the right." },
          { value: "below", name: "Below", desc: "Annotations always in a row under the screen." },
        ],
        onSelect: (layout) => setOptions({ layout }),
      }),
    ),
  ];
}
/** Handoff 05 §8: the switch is personal, numbering and routing belong to the file. */
function companionSettings(): Node[] {
  return [
    h(
      "section",
      { class: "section" },
      sectionHeading("Notes & annotations"),
      h(
        "div",
        { class: "option-card" },
        switchCtl({
          id: "s-remove",
          label: "Remove notes once they are on the canvas",
          help: "Applies to notes added as annotations and as plain notes. They stay on the canvas, only the list entry goes.",
          checked: S.co.prefs.removePlaced,
          onChange: (v) => setPrefs({ removePlaced: v }),
        }),
      ),
      radioCards({
        id: "s-numbering",
        label: "Numbering",
        selected: S.co.options.numbering,
        options: [
          { value: "frame", name: "Per frame", desc: "Starts at 1 on every frame." },
          { value: "page", name: "Per page", desc: "Counts up across the whole page, wherever you annotate." },
          { value: "colour", name: "Per colour", desc: "Each colour counts on its own: yellow 1, 2, 3, green 1, 2…" },
        ],
        onSelect: (numbering) => setOptions({ numbering }),
      }),
      h("span", { class: "help" }, "Changing it renumbers every annotation in this file. Copies inside docs keep their numbers."),
    ),
    h(
      "section",
      { class: "section" },
      sectionHeading("Flow arrows"),
      radioCards({
        id: "s-routing",
        label: "Routing",
        selected: S.co.options.routing,
        options: [
          { value: "direct", name: "Direct", desc: "Straight from A to B. Can cross other frames." },
          { value: "around", name: "Around frames", desc: "Goes around frames, so nothing gets covered." },
        ],
        onSelect: (routing) => setOptions({ routing }),
      }),
    ),
  ];
}

const savedMark = (id: string) => (S.saved === id ? h("span", { class: "saved", "aria-hidden": "true" }, icon("check", 14, 2), "Saved") : null);

function flashSaved(id: string) {
  S.saved = id;
  announce("Saved");
  setTimeout(() => {
    if (S.saved !== id) return;
    S.saved = "";
    render();
  }, 2000);
}

/** Blur re-renders after focus has moved on, so the new focus target is restored. */
const renderSoon = () => setTimeout(render);

function commitLink(v: string) {
  const parsed = parseRepoLink(v);
  S.set.link = v;
  if (!parsed) {
    // Required and must be a repo link: keep the last valid value, don't save.
    const msg = "That doesn't look like a repository link. Use github.com/owner/name.";
    if (S.set.linkError !== msg) ((S.set.linkError = msg), renderSoon());
    return;
  }
  const shown = S.set.link !== repoLink(parsed.owner, parsed.repo) || !!S.set.linkError;
  S.set.linkError = "";
  S.set.link = repoLink(parsed.owner, parsed.repo);
  if (parsed.owner === S.file.owner && parsed.repo === S.file.repo) return void (shown && renderSoon());
  saveFile({ ...S.file, ...parsed });
  afterFileChange("s-link");
}

function commitBranch(v: string) {
  if (v.trim() === S.file.branch) return;
  S.set.branch = v.trim();
  saveFile({ ...S.file, branch: v.trim() });
  afterFileChange("s-branch");
}

function commitFolder(v: string) {
  const f = normalizeFolder(v); // "" = repository root
  S.set.folder = f;
  if (f === S.file.docsFolder) return void (v !== f && renderSoon());
  saveFile({ ...S.file, docsFolder: f });
  afterFileChange("s-folder");
}

function afterFileChange(id: string) {
  flashSaved(id);
  renderSoon();
  void checkFileAccess();
  startBuild("status");
}

/** Q3: the same check as Test connection, in the background, after a shared setting changed. Q2: a missing branch. */
async function checkFileAccess(): Promise<void> {
  S.fileBanners = [];
  S.branchNew = false;
  if (!S.user.token) return;
  const { owner, repo, branch } = S.file;
  const c = client({ owner, repo, token: S.user.token });
  try {
    const info = await c.checkRepo();
    if (info.archived) S.fileBanners = [{ ...archivedBanner, link: { label: "Open GitHub", href: `https://github.com/${owner}/${repo}` } }];
    if (branch && !(await c.branchExists(branch))) S.branchNew = true;
    noteExpiry(c.tokenExpires);
  } catch (e) {
    if (e instanceof GitHubError && e.kind === "auth") S.tokenValid = false;
    S.fileBanners = [errorBanner(e)];
  }
  if (S.route === "settings") render();
}

function fileSection(): Node {
  return h(
    "section",
    { class: "section", "aria-labelledby": "sec-file" },
    sectionHeading("This file", "sec-file"),
    h("p", { class: "lead section-lead" }, "Saved in the Figma file. Changes apply to everyone who opens it."),
    field({ id: "s-link", label: "Repository link", required: true, value: S.set.link, placeholder: "https://github.com/your-name/design-docs", error: S.set.linkError, after: savedMark("s-link"), onInput: (v) => (S.set.link = v), onCommit: commitLink }),
    field({
      id: "s-branch",
      label: "Branch",
      optional: true,
      value: S.set.branch,
      placeholder: "design-docs",
      help: "Empty saves to the repository’s default branch.",
      after: savedMark("s-branch"),
      onInput: (v) => (S.set.branch = v),
      onCommit: commitBranch,
    }),
    S.branchNew ? banner({ kind: "info", title: "Branch will be created", body: `${S.file.branch} does not exist yet. It is created on your first sync.` }, onBannerAction) : null,
    field({
      id: "s-folder",
      label: "Folder",
      optional: true,
      value: S.set.folder,
      placeholder: "docs",
      help: "Empty saves straight into the repository, without a folder.",
      after: savedMark("s-folder"),
      onInput: (v) => (S.set.folder = v),
      onCommit: commitFolder,
    }),
    ...S.fileBanners.map((b) => banner(b, onBannerAction)),
  );
}

function openTokenEdit() {
  if (S.route !== "settings") resetSettingsDrafts();
  S.route = "settings";
  S.tokenEdit = true;
  S.newToken = "";
  S.tokenTest = "untested";
  S.tokenBanner = null;
  render();
  document.getElementById("tok-new")?.focus();
}

function closeTokenEdit() {
  S.tokenEdit = false;
  S.newToken = "";
  S.tokenBanner = null;
  render();
  document.getElementById("tok-replace")?.focus();
}

/** Test the new token against the effective repository; store it only if it works. */
async function saveAndTestToken() {
  S.tokenTest = "testing";
  S.tokenBanner = null;
  render();
  const c = client({ owner: eff().owner, repo: eff().repo, token: S.newToken });
  try {
    const info = await c.checkRepo();
    S.defaultBranch = info.defaultBranch;
    S.defaultBranchOf = `${eff().owner}/${eff().repo}`;
    S.tokenExpires = c.tokenExpires;
    S.tokenValid = true;
    saveUser({ token: S.newToken.trim(), tokenExpires: c.tokenExpires?.toISOString() ?? "" });
    S.tokenTest = "ok";
    announce("Token saved");
    if (S.route === "fileSetUp") {
      S.notice = { kind: "success", title: "Token saved", body: "Stored on this computer only." };
      go("companion");
    } else closeTokenEdit();
    startBuild("status");
  } catch (e) {
    S.tokenTest = "error";
    S.tokenBanner = errorBanner(e);
    render();
  }
}

function tokenSection(): Node {
  const t = S.user.token;
  const editing = S.tokenEdit || !t;
  const exp = S.tokenExpires;
  const days = exp ? daysUntil(exp) : undefined;
  const status =
    S.tokenValid === false
      ? statusLabel("error", "Not accepted")
      : days !== undefined && days <= 7
        ? statusLabel("warning", days === 0 ? "Expired" : "Expires soon")
        : t && S.tokenValid
          ? statusLabel("success", "Valid")
          : null;
  const testing = S.tokenTest === "testing";
  const how = extLink("How do I create a token?", LINKS.guideToken, true);
  const body: Node[] = [];
  if (editing) {
    const test = primaryBtn(testing ? "Testing…" : "Test token", { md: true, busy: testing, disabled: !S.newToken.trim(), onClick: () => void saveAndTestToken() });
    body.push(
      field({
        id: "tok-new",
        label: "New fine-grained token",
        type: "password",
        required: true,
        value: S.newToken,
        placeholder: "github_pat_…",
        help: `Needs Contents: Read and write on ${eff().owner}/${eff().repo}.`,
        onInput: (v) => ((S.newToken = v), setDisabled(test, !v.trim())),
      }),
      h("div", { class: "token-row" }, how, h("div", { class: "btn-row" }, t ? secondaryBtn("Cancel", { md: true, onClick: closeTokenEdit }) : null, test)),
    );
    if (S.tokenBanner) body.push(banner(S.tokenBanner, onBannerAction));
  } else {
    const last = t.slice(-4);
    body.push(
      h("div", { class: "token-mask", role: "img", "aria-label": `Token ending in ${last}` }, h("span", { class: "dots", "aria-hidden": "true" }, "•".repeat(80)), h("span", { class: "last", "aria-hidden": "true" }, last)),
      h("div", { class: "token-row" }, how, secondaryBtn("Replace token", { id: "tok-replace", md: true, iconBefore: "key", onClick: openTokenEdit })),
    );
    if (S.tokenValid === false) body.push(banner(errorBanner(new GitHubError("", "auth")), onBannerAction));
    else {
      const eb = expiryBanner(exp);
      if (eb) body.push(banner({ ...eb, link: { label: "Replace token", action: "replaceToken" } }, onBannerAction));
    }
  }
  const cardEl = h(
    "div",
    { class: "card token-card" },
    h("div", { class: "token-row" }, h("span", { class: "small" }, days !== undefined ? `Expires in ${days} days` : ""), status),
    ...body,
  );
  if (editing && t)
    cardEl.onkeydown = (e: KeyboardEvent) => {
      if (e.key === "Escape") (e.preventDefault(), closeTokenEdit());
    };
  return h("section", { class: "section", "aria-labelledby": "sec-token" }, sectionHeading("Access token", "sec-token"),
    h("p", { class: "lead section-lead" }, "This plugin needs an access token to reach your repository. It is stored on this computer only."),
    cardEl,
  );
}

const ovSaved = () => ({ repo: S.user.repoOverride, branch: S.user.branchOverride, folder: S.user.folderOverride });
const ovDirty = () => {
  const a = ovSaved();
  return S.ov.repo.trim() !== a.repo || S.ov.branch.trim() !== a.branch || normalizeFolder(S.ov.folder) !== a.folder;
};

function toggleOverrides() {
  S.ovOpen = !S.ovOpen;
  if (S.ovOpen) {
    S.ov = ovSaved();
    S.ovError = "";
  }
  render();
}

function saveOverrides() {
  const repo = S.ov.repo.trim();
  const parsed = repo ? parseRepoLink(repo) : null;
  if (repo && !parsed) {
    S.ovError = "That doesn't look like a repository link. Use github.com/owner/name.";
    render();
    document.getElementById("ov-repo")?.focus();
    return;
  }
  S.ovError = "";
  S.ov = { repo: parsed ? `${parsed.owner}/${parsed.repo}` : "", branch: S.ov.branch.trim(), folder: normalizeFolder(S.ov.folder) };
  saveUser({ repoOverride: S.ov.repo, branchOverride: S.ov.branch, folderOverride: S.ov.folder });
  flashSaved("ov-save");
  render();
  startBuild("status");
}

function advancedSection(): Node {
  const panel: Node[] = [];
  if (S.ovOpen) {
    const save = primaryBtn("Save overrides", { id: "ov-save", md: true, disabled: !ovDirty(), onClick: saveOverrides });
    const changed = (k: "repo" | "branch" | "folder") => (v: string) => ((S.ov[k] = v), setDisabled(save, !ovDirty()));
    const fromFile = (v: string) => `Empty uses the file setting: ${v}.`;
    panel.push(
      h(
        "div",
        { class: "disclosure-panel", id: "ov-panel" },
        h(
          "p",
          { class: "lead" },
          "Overrides replace the file settings for you only. You save to your own repository, branch or folder, and your team keeps saving to the file settings. Leave a field empty to use the file setting.",
        ),
        field({ id: "ov-repo", label: "Repository link", optional: true, value: S.ov.repo, error: S.ovError, placeholder: "https://github.com/your-name/my-docs", help: fromFile(`${S.file.owner}/${S.file.repo}`), onInput: changed("repo") }),
        field({ id: "ov-branch", label: "Branch", optional: true, value: S.ov.branch, placeholder: "design-docs", help: fromFile(S.file.branch || S.defaultBranch || "default branch"), onInput: changed("branch") }),
        field({ id: "ov-folder", label: "Folder", optional: true, value: S.ov.folder, placeholder: "docs", help: fromFile(S.file.docsFolder || "repository root"), onInput: changed("folder") }),
        h("div", { class: "token-row" }, h("span", {}, savedMark("ov-save")), save),
      ),
    );
  }
  return h(
    "section",
    { class: "section adv", "aria-labelledby": "sec-adv" },
    sectionHeading("Advanced", "sec-adv"),
    h(
      "div",
      { class: "disclosure" },
      h(
        "button",
        { type: "button", id: "ov-toggle", class: "disclosure-row", "aria-expanded": String(S.ovOpen), "aria-controls": "ov-panel", onclick: toggleOverrides },
        "Personal overrides",
        icon(S.ovOpen ? "chevronUp" : "chevronDown", 16, 1.8),
      ),
      ...panel,
    ),
  );
}

/** End of the Settings page; the link goes to the plugin's own code (LINKS.source). */
function openSource() {
  return h("div", { class: "oss" }, icon("github", 16, 1.7), h("span", { class: "small" }, "This plugin is open source. Want to help?"), extLink("View on GitHub", LINKS.source, true));
}

// ---------- 15 file already set up ----------
function vFileSetUp() {
  const testing = S.tokenTest === "testing";
  const p = guardedPrimary("Save and test token", () => [S.newToken], () => void saveAndTestToken(), { busy: testing });
  const repo = `${S.file.owner}/${S.file.repo}`;
  return h(
    "div",
    { class: "screen" },
    h("div", { class: "tabs-hdr" }, heading(1, "This file is set up")),
    h(
      "main",
      { class: "screen-body" },
      h("p", { class: "lead" }, "Someone already connected this file to GitHub. Your token is personal and stays on this computer, so add yours to start syncing."),
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("span", { class: "label" }, "Saved in this file"), tag("Shared")),
        kv("Repository", repo),
        kv("Branch", S.file.branch || "default"),
        kv("Folder", S.file.docsFolder ? S.file.docsFolder + "/" : "/"),
      ),
      h("div", { class: "card-head" }, h("span", { class: "label" }, "Your token"), S.user.token ? statusWord("done", "On this computer") : statusWord("muted", "Not on this computer")),
      field({
        id: "fs-token",
        label: "Fine-grained token",
        type: "password",
        required: true,
        value: S.newToken,
        placeholder: "github_pat_…",
        help: `Needs Contents: Read and write on ${repo}.`,
        onInput: (v) => {
          S.newToken = v;
          p.update();
        },
      }),
      extLink("How do I create a token?", LINKS.guideToken),
      S.tokenBanner ? banner(S.tokenBanner, onBannerAction) : null,
      banner({ kind: "info", title: "Already have a token?", body: "Add this repository to it on GitHub instead of creating a new one." }, onBannerAction),
    ),
    h(
      "footer",
      { class: "screen-footer" },
      footerRow(
        backBtn(() => {
          go("companion");
          startBuild("status");
        }, "Skip for now"),
        p.b,
      ),
    ),
  );
}

const VIEWS: Record<Route, () => Node> = {
  loading: () => h("div", { class: "screen" }),
  splash: vSplash,
  choice: vChoice,
  account: vAccount,
  repo: vRepo,
  token: vToken,
  branch: vBranch,
  home: vHome,
  companion: vCompanion,
  notes: vNotes,
  settings: vSettings,
  fileSetUp: vFileSetUp,
  docForm: vDocForm,
};

// ---------- sync side ----------
function desired(): SyncDoc[] {
  return S.built.map((b) => {
    const files: Record<string, string> = {};
    const bytes: Record<string, Uint8Array> = {};
    for (const f of b.files) {
      files[f.path] = f.sha;
      bytes[f.path] = f.bytes;
    }
    return { docId: b.docId, path: b.path, nodeId: b.nodeId, files, bytes };
  });
}

function recomputeDiff(): void {
  S.diff = null;
  if (!S.built.length && !S.remote) return;
  if (!canSync()) return; // without GitHub there is nothing to compare against
  try {
    S.diff = computeDiff({
      docs: desired(),
      manifest: S.remote?.manifest ?? emptyManifest(),
      remote: S.remote?.remote ?? {},
      overwrite: S.overwrite,
      confirmDeletes: false,
      fileKey: S.fileKey,
      fileId: S.fileId,
    });
  } catch (e) {
    S.notice = errorBanner(e);
  }
}

async function fetchRemote(): Promise<void> {
  S.remote = null;
  S.remoteBanner = null;
  S.branchMissing = false;
  if (!canSync()) return;
  const { owner, repo } = eff();
  try {
    if (!S.defaultBranch || S.defaultBranchOf !== `${owner}/${repo}`) {
      S.defaultBranch = "";
      const info = await client({ owner, repo, token: S.user.token }).checkRepo({ write: false });
      S.defaultBranch = info.defaultBranch;
      S.defaultBranchOf = `${owner}/${repo}`;
      if (info.archived) S.remoteBanner = { ...archivedBanner, link: { label: "Open GitHub", href: `https://github.com/${owner}/${repo}` } };
    }
    const c = fileClient();
    if (eff().branch && !(await c.branchExists(eff().branch))) {
      S.branchMissing = true;
    } else {
      S.remote = await loadRemoteState(c, eff().docsFolder);
    }
    noteExpiry(c.tokenExpires);
    S.tokenValid = true;
  } catch (e) {
    if (e instanceof GitHubError && e.kind === "auth") S.tokenValid = false;
    S.remoteBanner = errorBanner(e);
  }
}

function startBuild(why: "status" | "sync" | "zip"): void {
  if (S.busy) return;
  pending = why;
  S.syncing = why === "sync";
  S.busy = why === "zip" ? "Preparing zip…" : "Converting docs…";
  S.refreshing = why === "status";
  if (why !== "status") S.notice = null;
  render();
  send({ type: "build", docsFolder: eff().docsFolder });
}

function refresh() {
  S.notice = null;
  send({ type: "listDocs" });
  startBuild("status");
}

async function onBuilt(docs: BuiltPayload[], fileKey: string | undefined): Promise<void> {
  S.built = docs;
  S.fileKey = fileKey;
  const why = pending;
  pending = null;
  try {
    if (why === "zip") return await downloadZip();
    if (why === "sync") return await doSync();
    if (canSync()) {
      S.busy = "Checking GitHub…";
      render();
      await fetchRemote();
    }
    recomputeDiff();
  } catch (e) {
    S.notice = errorBanner(e);
  } finally {
    S.busy = "";
    S.syncing = false;
    S.refreshing = false;
    render();
    checkStale();
  }
}

function trySync(): void {
  if (S.docs.some((d) => d.duplicate)) {
    S.notice = { kind: "error", title: "Duplicate frames", body: "Some frames have the same doc ID. Assign them new IDs, then sync again." };
    return render();
  }
  startBuild("sync");
}

async function doSync(): Promise<void> {
  const docs = desired();
  const progress = (t: string) => {
    S.busy = t;
    render();
  };
  const c = fileClient();
  const folder = eff().docsFolder;
  S.syncErrors.clear();
  try {
    if (eff().branch && !(await c.branchExists(eff().branch))) {
      progress("Creating branch…");
      if (!S.defaultBranch) S.defaultBranch = (await c.checkRepo({ write: false })).defaultBranch;
      await c.createBranch(S.defaultBranch);
    }
    let outcome = await runSync({ client: c, docsFolder: folder, docs, overwrite: S.overwrite, fileKey: S.fileKey, fileId: S.fileId, deletes: "ask", onProgress: progress });
    if (outcome.kind === "needs-confirmation") {
      const files = outcome.diff.pendingDeletes.map((d) => d.path);
      const choice = await confirmDeletes(files);
      if (choice === "cancel") {
        S.notice = { kind: "info", title: "Sync cancelled", body: "Nothing was changed." };
        await fetchRemote();
        recomputeDiff();
        return;
      }
      outcome = await runSync({ client: c, docsFolder: folder, docs, overwrite: S.overwrite, fileKey: S.fileKey, fileId: S.fileId, deletes: choice, onProgress: progress });
    }
    const skipped = outcome.diff.docs.filter((d) => d.status === "conflict").length;
    const skippedNote = skipped ? ` ${plural(skipped, "doc")} with GitHub edits ${skipped === 1 ? "was" : "were"} skipped.` : "";
    if (outcome.kind === "committed") {
      const done = outcome.diff.docs.filter((d) => d.status === "new" || d.status === "changed");
      const docsDone = done.length;
      const title = docsDone ? `${plural(docsDone, "doc")} synced` : `${plural(outcome.diff.counts.removed, "file")} removed`;
      // One doc: its file. Several (or only removals): the docs folder.
      const onePath = docsDone === 1 ? S.built.find((b) => b.docId === done[0].docId)?.path : undefined;
      const base = `https://github.com/${eff().owner}/${eff().repo}`;
      const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
      const href = onePath ? `${base}/blob/${enc(syncBranch())}/${enc(onePath)}` : `${base}/tree/${enc(syncBranch())}${folder ? "/" + enc(folder) : ""}`;
      S.notice = { kind: "success", title, body: `Saved to ${syncBranch()} just now.${skippedNote}`, link: { label: "View on GitHub", href } };
      S.overwrite.clear();
    } else if (outcome.kind === "up-to-date") {
      S.notice = { kind: "success", title: "Up to date", body: `Nothing to sync. No commit was made.${skippedNote}` };
    }
  } catch (e) {
    S.notice = errorBanner(e);
    // One commit for all docs, so a failure hits every doc that had something to write.
    const pendingIds = S.diff ? S.diff.docs.filter((d) => d.status === "new" || d.status === "changed").map((d) => d.docId) : docs.map((d) => d.docId);
    for (const id of pendingIds) S.syncErrors.set(id, S.notice);
  }
  progress("Refreshing status…");
  await fetchRemote();
  recomputeDiff();
}

function confirmDeletes(files: string[]): Promise<"cancel" | "no" | "yes"> {
  return new Promise((resolve) =>
    dialog(
      {
        kind: "warning",
        title: `${plural(files.length, "file")} will be deleted`,
        body: h("div", {}, h("p", {}, "Their frames no longer exist. You confirm before sync removes them."), h("ul", { class: "files" }, ...files.map((p) => h("li", {}, p)))),
      },
      [
        { label: "Cancel sync", onClick: () => resolve("cancel") },
        { label: "Keep files", onClick: () => resolve("no") },
        { label: `Delete ${plural(files.length, "file")}`, primary: true, onClick: () => resolve("yes") },
      ],
    ),
  );
}

function confirmOverwrite(d: DocInfo, files: string[]): Promise<void> {
  return new Promise((resolve) =>
    dialog(
      {
        kind: "warning",
        title: "Overwrite GitHub edits?",
        body: h("div", {}, h("p", {}, `On the next sync, Figma’s version of “${d.name}” replaces these files:`), h("ul", { class: "files" }, ...files.map((p) => h("li", {}, p)))),
      },
      [
        { label: "Cancel", onClick: () => resolve() },
        {
          label: "Overwrite on next sync",
          primary: true,
          onClick: () => {
            S.overwrite.add(d.docId);
            recomputeDiff();
            render();
            resolve();
          },
        },
      ],
    ),
  );
}

async function downloadZip(): Promise<void> {
  const entries: Record<string, Uint8Array> = {};
  for (const b of S.built) for (const f of b.files) entries[f.path] = f.bytes;
  if (!Object.keys(entries).length) {
    S.notice = { kind: "info", title: "Nothing to download", body: "Create a doc first." };
    return;
  }
  const zip = zipSync(entries, { level: 6 });
  const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // after the download has started
  const a = h("a", { href: url, download: "spud-docs.zip" });
  document.body.append(a);
  a.click();
  a.remove();
  const md = S.built.length;
  S.notice = { kind: "success", title: "Download ready", body: `Your .zip with ${plural(md, "Markdown file")} is ready.` };
}

// ---------- wiring ----------
let initialDocs = true;
window.onmessage = (ev: MessageEvent) => {
  const m = ev.data?.pluginMessage as MainToUI | undefined;
  if (!m) return;
  switch (m.type) {
    case "config":
      S.file = { ...DEFAULT_FILE_CONFIG, ...m.file };
      S.user = { ...DEFAULT_USER_CONFIG, ...m.user };
      S.fileId = m.fileId;
      S.tokenExpires = S.user.tokenExpires ? new Date(S.user.tokenExpires) : undefined;
      resetSettingsDrafts();
      return entryCheck();
    case "docs": {
      S.docs = m.docs;
      const sig = (xs: { docId: string; relPath: string }[]) => xs.map((x) => x.docId + "|" + x.relPath).sort().join(",");
      const changed = sig(S.docs.filter((d) => !d.duplicate)) !== sig(S.built);
      if (initialDocs) initialDocs = false;
      else if (!S.busy && (S.route === "home" || S.route === "settings" || S.route === "docForm")) {
        if (changed) startBuild("status");
        else recomputeDiff();
      } else if (!S.busy && changed) S.docsStale = true; // built again when the Docs tab opens
      document.querySelector("#tab-docs .count")?.replaceChildren(countText(S.docs.length));
      if (S.route === "home") render();
      return;
    }
    case "selection":
      S.selection = m.selection;
      if (S.route === "home" || S.route === "companion") render();
      return;
    case "companion":
      return onCompanionState(m.state);
    case "announce":
      S.noteBusy = false;
      if (m.clear) S.note = { ...S.note, title: "", text: "" }; // the colour stays
      if (m.note) S.notice = { kind: "info", title: m.note, body: m.text };
      announce(m.text);
      if (S.route === "companion" || S.route === "notes" || S.route === "home") render();
      if (m.docs) ((S.docsStale = true), checkStale());
      if (m.pickDocFor) {
        const { id, pageId } = m.pickDocFor;
        pickDoc(S.docs.filter((d) => !d.duplicate && d.pageId === pageId), pageId, (docId) => cmd({ type: "copyAnnotated", docId, id }));
      }
      return;
    case "progress":
      S.busy = m.text;
      if (S.route === "home") render();
      return;
    case "built":
      void onBuilt(m.docs, m.fileKey);
      return;
    case "error":
      S.noteBusy = false;
      S.frameSent = "";
      if (m.build) {
        S.busy = "";
        S.syncing = false;
        S.refreshing = false;
        pending = null;
      }
      S.notice = { kind: "error", title: "Something went wrong", body: m.message };
      if (S.route === "home" || S.route === "companion" || S.route === "notes") render();
      return;
  }
};

// Drag the bottom-right corner to resize the window (B2). Figma plugins can't pop out into a window of their own.
const grip = document.body.appendChild(h("div", { class: "resize-grip", title: "Drag to resize", "aria-hidden": "true" }));
grip.onpointerdown = (e: PointerEvent) => {
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const start = { x: e.screenX, y: e.screenY, w: innerWidth, h: innerHeight };
  let size = { width: start.w, height: start.h };
  grip.onpointermove = (m: PointerEvent) => {
    size = { width: start.w + m.screenX - start.x, height: start.h + m.screenY - start.y };
    send({ type: "resize", ...size });
  };
  grip.onpointerup = () => {
    grip.onpointermove = grip.onpointerup = null;
    send({ type: "resize", ...size, save: true });
  };
};

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.co.picking) cancelPick();
});

render();
send({ type: "init" });
