// Message protocol between the plugin main thread (extract) and the UI iframe (network + sync).
// No Figma dependency.
import type { Note, Numbering, Routing } from "./companion/notes";
import type { SectionType } from "./types";

/** Per Figma file, shared with everyone who opens it (figma.root plugin data). Never holds the token. */
export type FileConfig = {
  /** "" = nothing set up yet */
  mode: "" | "github" | "local";
  owner: string;
  repo: string;
  /** "" = the repo's default branch */
  branch: string;
  /** "" = the repository root */
  docsFolder: string;
};

/** "docs" is only the onboarding default; an empty folder saved later means the repository root. */
export const DEFAULT_FILE_CONFIG: FileConfig = { mode: "", owner: "", repo: "", branch: "", docsFolder: "docs" };

/** Per user, this computer only (figma.clientStorage). */
export type UserConfig = {
  /** fine-grained PAT; one per user, shared across files */
  token: string;
  /** ISO date the token expires (from GitHub's response header); "" = unknown. Shared across files like the token. */
  tokenExpires: string;
  /** personal overrides for this file; "" = use the file value. repoOverride is "owner/repo". */
  repoOverride: string;
  branchOverride: string;
  folderOverride: string;
  /** screen 19 was dismissed for this file */
  noticeDismissed: boolean;
  /** "Edit your docs freely" was dismissed for this file (handoff 05 §6.5) */
  docTipDismissed: boolean;
  /** "No repository connected" was dismissed for this file */
  noRepoDismissed: boolean;
};

export const DEFAULT_USER_CONFIG: UserConfig = {
  token: "",
  tokenExpires: "",
  repoOverride: "",
  branchOverride: "",
  folderOverride: "",
  noticeDismissed: false,
  docTipDismissed: false,
  noRepoDismissed: false,
};

export type DocInfo = {
  docId: string;
  nodeId: string;
  name: string;
  page: string;
  pageId: string;
  /** what it is built from; all 0 for a marked frame without sections */
  counts: { sections: number; screens: number; notes: number };
  /** path relative to the docs folder */
  relPath: string;
  /** another frame with the same docId exists and this one looks like the copy */
  duplicate: boolean;
  /** title layer of a New-doc frame, else the frame name */
  title: string;
  details: DocDetails;
};

/** HANDOFF-04 §7: read from the doc frame's tagged layers, or from `docDetails` plugin data (Mark-as-doc docs). */
export type DocDetails = {
  description: string;
  /** Q-D6: several issues, one table row each; no validation */
  issues: string[];
  /** Additional information (handoff 05 §6.5): each one is a Text section */
  info: InfoItem[];
};
/** `id`: its Text section, once it exists. `text`: Markdown as typed ("1. …", "- …"); real Figma lists on the canvas (Q-D1). */
export type InfoItem = { id?: string; title: string; text: string };
export const EMPTY_DETAILS: DocDetails = { description: "", issues: [], info: [] };

/** `add`: objects that go into the new doc right away (Add to documentation in a file without docs). */
export type NewDoc = DocDetails & { title: string; sections: SectionType[]; add: string[] };
/** What New doc starts with, and the doc Spud makes by itself (F1). */
export const DEFAULT_SECTIONS: SectionType[] = ["table", "screen", "notes"];

export type SelectionInfo = {
  /** what Add to documentation can copy; empty = not offered (arrows, docs, things inside a doc) */
  ids: string[];
  pageId: string;
  name: string;
  /** markable as a Doc (single FRAME/SECTION/COMPONENT, not already a Doc, not inside one) */
  markable: boolean;
  docId?: string;
  /** everything selected is inside a doc frame (so not markable) */
  inDoc?: boolean;
} | null;

/** Companion (handoff 05): per person, all files (clientStorage). */
export type CompanionPrefs = {
  /** last used flow arrow colour, an ANNOTATION_COLORS name */
  flowColor: string;
  /** Settings: take a note off the Notes list once it is on the canvas (Q-J7: per person) */
  removePlaced: boolean;
  /** Settings: annotating something also copies its screen into the doc on this page */
  copyAnnotated: boolean;
  /** the "Nothing selected on canvas" hint was shown; true by default, so nothing shows before the prefs are loaded */
  hintSeen: boolean;
  /** Shift-clicking objects draws arrows between them; stays on until the person turns it off */
  autoConnect: boolean;
};
export const DEFAULT_COMPANION_PREFS: CompanionPrefs = { flowColor: "Grey", removePlaced: false, copyAnnotated: false, hintSeen: true, autoConnect: false };

/** Per Figma file, shared: two people with different settings would otherwise redraw each other's arrows. */
export type CanvasOptions = { numbering: Numbering; routing: Routing; /** where a Screen section's annotations go */ layout: ScreenLayout };
export type ScreenLayout = "auto" | "beside" | "below";
export const DEFAULT_CANVAS_OPTIONS: CanvasOptions = { numbering: "frame", routing: "around", layout: "auto" };

export type NoteDraft = { title: string; text: string; colour: string };
/** On the canvas; `number` only for annotations. */
export type CanvasNote = Note & { number?: number };
/** `id`: the marker or frame around the object. */
export type LinkedObject = { id: string; name: string };
/** What is selected on the canvas, as Companion sees it (handoff 05 §3.1). */
export type CompanionSel =
  | { kind: "none" }
  /** `count`: without notes, arrows and the like */
  | { kind: "many"; count: number }
  | { kind: "object"; id: string; name: string }
  | { kind: "annotation"; note: Note; number: number; links: LinkedObject[] }
  | { kind: "note"; note: Note }
  | { kind: "frame"; id: string; colour: string; around: LinkedObject }
  | { kind: "arrow"; id: string; colour: string };

export type CompanionState = {
  prefs: CompanionPrefs;
  options: CanvasOptions;
  /** not on the canvas: private to this person */
  notes: Note[];
  canvas: CanvasNote[];
  /** while picking: the object or note the pick started from */
  sel: CompanionSel;
  picking: "arrow" | "link" | null;
};

export type CompanionCmd =
  | { type: "prefs"; prefs: CompanionPrefs }
  | { type: "options"; options: CanvasOptions }
  /** arrows from each selected object to the next */
  | { type: "flow" }
  /** wait for a click on the canvas; id = the arrow's first object, or the note to link */
  | { type: "pick"; mode: { type: "arrow" | "link"; id: string } | null }
  | { type: "saveNote"; note: NoteDraft }
  | { type: "restoreNotes"; notes: Note[] }
  /** an existing note (id) or a new one; `at` = drop point */
  | { type: "place"; id?: string; note?: NoteDraft; at?: { x: number; y: number } }
  /** on the selected object */
  | { type: "annotate"; id?: string; note?: NoteDraft }
  | { type: "frame"; colour: string }
  /** a frame gets a note and becomes an annotation */
  | { type: "frameNote"; frameId: string; title: string; text: string }
  | { type: "edit"; id: string; patch: Partial<NoteDraft> & { number?: number } }
  /** a frame or an arrow */
  | { type: "colour"; id: string; colour: string }
  | { type: "unlink"; markerId: string }
  | { type: "deleteNotes"; ids: string[] }
  | { type: "deleteObject"; id: string }
  | { type: "addToDoc"; docId: string; ids: string[] }
  /** Copy annotated screens: the doc picked for this page (pickDocFor) */
  | { type: "copyAnnotated"; docId: string; id: string }
  | { type: "show"; id: string }
  /** the Notes list in the order the person dragged it to (D7): these ids first, in this order */
  | { type: "reorder"; ids: string[] };

export type BuiltPayload = {
  docId: string;
  title: string;
  relPath: string;
  path: string;
  nodeId: string;
  markdown: string;
  files: { path: string; bytes: Uint8Array; sha: string }[];
  warnings: string[];
};

export type UIToMain =
  | { type: "init" }
  | { type: "saveFileConfig"; config: FileConfig }
  | { type: "saveUserConfig"; config: UserConfig }
  | { type: "listDocs" }
  | { type: "mark" }
  | { type: "reId"; docId: string }
  | { type: "newDoc"; doc: NewDoc }
  /** removed: Text sections whose item was removed in the form */
  | { type: "saveDetails"; docId: string; title: string; details: DocDetails; removed: string[] }
  | { type: "focus"; docId: string }
  /** docsFolder: the effective folder (personal override or file value) */
  | { type: "build"; docsFolder: string }
  | { type: "companion"; cmd: CompanionCmd }
  /** the window was dragged bigger or smaller; `save` once the drag ends (B2) */
  | { type: "resize"; width: number; height: number; save?: boolean };

export type ReplyExtras = {
  /** show it as a banner too ("already has an arrow"), with this title */
  note?: string;
  /** the note form was used: empty it */
  clear?: boolean;
  /** a doc changed, so its sync status has to be checked again */
  docs?: boolean;
  /** annotation whose screen should be copied, but this page has several docs: ask which one */
  pickDocFor?: { id: string; pageId: string };
  /** annotation whose screen should be copied, but this page has no doc: make one first (F1) */
  makeDoc?: { id: string; title: string };
};
export type MainToUI =
  /** fileId: stable per-file id (figma.fileKey is not available to public plugins) */
  | { type: "config"; file: FileConfig; user: UserConfig; fileId: string }
  | { type: "docs"; docs: DocInfo[]; fileKey?: string }
  | { type: "selection"; selection: SelectionInfo }
  | { type: "companion"; state: CompanionState }
  /** result of a canvas action, for the aria-live region */
  | ({ type: "announce"; text: string } & ReplyExtras)
  | { type: "built"; docs: BuiltPayload[]; fileKey?: string }
  | { type: "progress"; text: string }
  /** `build`: the failed request was a conversion, so the UI should stop waiting for "built". */
  | { type: "error"; message: string; build?: boolean };
