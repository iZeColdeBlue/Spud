# Spud – round 3: answers and changes (2026-12-13)

From the coding handover after usability test round 2. Codes in brackets match the Notion triage table. Checked with the automated tests (228) and in the UI harness, which uses a fake canvas. **Not yet run in Figma.**

## Answers to the questions

| # | Question | Answer | Built? |
|---|---|---|---|
| 1 | Whole-code download (A3) | The repository holds the source only. The built plugin (`dist/code.js`, `dist/ui.html`) is not in Git, and `manifest.json` sits in the `spud/` folder, not at the top. So importing a code download fails: the manifest points at files that don't exist. Fix: use the release zip, or run `npm install` and `npm run build` in `spud/` first (the README says so under "For developers"). | No change |
| 2 | Pop-out or resizable window (B2) | Pop-out: no. Figma plugins always live inside the Figma window. Resizable: yes. | **Built.** Drag the bottom-right corner. Spud remembers the size per person. |
| 3 | Confirm on the last onboarding screen (A6) | Yes. | **Built.** See task 2. |
| 4 | In-plugin walkthrough (A9) | Possible, but it is a new feature: a sequence of 4–5 cards over the plugin, about a day with design. With the v1 rule, a feature document is the better choice. | No |
| 5 | Skeleton or loading steps (B10) | Both are possible. The slow parts are the first open (Figma loads every page) and the doc status check (convert, then ask GitHub). Spud already sends step texts ("Converting 2/5: …", "Checking GitHub…", "Uploading …"), so a loading screen with steps is cheap. A skeleton for the doc list is about half a day. | No |
| 6 | Colour meanings as types (C2) | Possible: a meaning per colour in Settings, saved in the file, shown as the colour's name in the picker and exported with each annotation. About a day. It is a new feature, so it waits. | No |
| 7 | Widescreen and portrait sections (E4) | Supported. There is one Screen section type. It lays itself out by the frame's shape: portrait screens get their annotations beside them, wide screens below them. The section tag says PORTRAIT or LANDSCAPE. The Settings choice was broken for existing docs (task 5, fixed). | Fixed (C4) |
| 8 | Several links one after another (F4, F5) | Links: Enter added them, but there was no button. Additional information: it used a separate card per item. | **Built.** See task 16. |
| 9 | Doc sections as targets (F13) | Yes. | **Built** with task 14: a flow goes into the doc's Flow section. |
| 10 | Colours lost in Markdown (G3) | A Markdown limit, not a bug. Markdown has no syntax for text colour. HTML with a colour style would work in some viewers, but GitHub removes it. Bold, italic, code, links and lists are kept. | Document it |
| 11 | Images in the local export (G4) | The zip has the images, and the links are right: `docs/name.md` points at `assets/name/<id>.png` in the same `docs` folder. Tests cover this. So it is most likely not a path bug in Spud. The likely cause is that the `.md` file was opened without its `assets` folder next to it (previewed inside the zip, copied alone, or uploaded alone). To confirm, I need a tester's zip and the app they opened it in. A fix that keeps Markdown: tell people to unzip the whole folder. A second option is to embed the images in the file in the local export, but that makes very large files. | Needs the tester's zip |

## Tasks

| # | Task | What changed |
|---|---|---|
| 1 | GitHub setup note (A5) | Repository step: an info banner says the repository needs a first commit (a README) and how to add one. Token step: a banner says what the token needs: only that repository, and Contents set to Read and write. |
| 2 | Confirmation step (A6) | Step 4 "Confirm information" is gone. Setup has 3 steps. The token screen's button is now **Test connection & finish**. It tests, shows "Everything works", then opens Spud. The repository link is checked on the repository step. "Set up a branch (optional)" moved to the token screen. |
| 3 | Renumber on setting change (C1) | Changing Numbering renumbers every annotation in the file, on the canvas too: in reading order of their frames, then by their old number. Settings says so. |
| 4 | Neutral default colour (C3) | New first colour **Grey** (#2B2F36), the default for notes, annotations and arrows. |
| 5 | Position setting bug (C4) | The Screen layout setting only applied to screens added later. Now changing it also lays out the screens already in docs. |
| 6 | Canvas number reset (C12) | Cause: while someone typed a new number on a tab, the half-typed value (for example empty) made Spud write the old number back. Spud now leaves a number alone while it is being typed and only rewrites tabs that show a different number. Numbers typed while the plugin is closed also survive the component rebuild. |
| 7 | Duplicate numbers (C17) | Proposal, not built (see below). |
| 8 | Component description (C6) | Both component sets ("Annotation card", "Annotation outline") have a description: how they are meant to be used, that the numbered tab can be moved (Tab property) and renumbered on the canvas, and not to detach them. |
| 9 | Notes empty state (D3) | "No notes yet." with a hint, same style as the Docs empty state. |
| 10 | Notes look different (D6) | Cards have a new **Kind** variant. Notes use a light, muted version of their colour. Annotations keep the full colour. A note that becomes an annotation switches by itself. |
| 11 | Reorder notes (D7) | Drag a note up or down within its group. The order is saved per person and file. New notes appear at the top. |
| 12 | Click and double click (D8) | Test build. Click a placed note or annotation: Spud selects it on the canvas and zooms to it. Double click: also opens it in Companion with the text field focused. |
| 13 | Flow arrows (E1) | 8 px instead of 2 px. Existing 2 px arrows are thickened, other widths set by hand stay. |
| 14 | Flow rule (E2, E3, E5) | A screen counts as connected if any object on it has an arrow. Adding a connected screen adds its whole flow to the doc's Flow section (an empty one is reused, else a new one is made), in arrow order. It contains copies of the screens and new arrows between them, no annotations. Every annotated screen of the flow also gets its own Screen section. The Flow section exports as **one image with the arrows**. Before, it exported one image per screen, without arrows. |
| 15 | Auto-create a default doc (F1) | With "Copy annotated screens into the doc" on and no doc on the page, annotating makes a doc from the New doc template (Table, Screens, Notes), named after the page, and copies the screen into it. |
| 16 | Additional information (F4, F5) | Links: an **Add** button next to the field. Additional information: one Title + Note form with **Add**. Each item goes into a list shown like a note (title and text), and the form clears. Anything still in the fields counts as added on Create or Save. |
| 17 | Sync status bug (G1) | Cause: GitHub lets browsers cache its answers for 60 seconds. The status check right after a sync read the old branch, so docs looked "not synced". Spud now never uses cached GitHub answers. |
| 18 | "Download all" (G2) | Hidden while there are no docs. |

## C17: duplicate numbers, proposal

With numbering per frame, every frame starts at 1, so lists that collect all annotations show several "1"s.

- **Notes tab (recommended):** group the Annotations list by screen, with the screen's name as a small heading. Numbers are then unique within each group.
- **Export:** under each screen image the numbers are already unique. They only repeat in the "Annotations" table at the end (annotations outside any screen image). Add a "Screen" column there.
- Alternative: numbers with the screen in front ("2.1"). Clear, but the tabs on the canvas get longer.

## Side effects and deviations

- **Everyone has to update.** The annotation components are rebuilt once (new Grey colour, Kind variant, descriptions). An older Spud would rebuild them back, and the two versions would keep swapping them.
- People who already used Spud keep their last arrow colour (it is saved per person), so for them the arrow default is not Grey until they pick it. Notes from older versions without a colour stay Yellow.
- Renumbering skips copies inside docs. They are snapshots and keep their numbers. This replaces Q-J8 ("only new annotations").
- Click and double click do nothing on notes that aren't on the canvas: they have nothing to find, and no edit form.
- Arrows of a flow in a doc are normal Spud arrows on the page, not inside the doc frame. They follow when the doc moves. Flow screens are scaled down to at most 640 px high.
- An annotated screen in a flow appears twice in the doc: in the Flow section without annotations, and in its own Screen section with them.
- Additional information items in the form are read-only, with Remove. To change one, edit it on the canvas, or remove it and add it again.
- The Folder field left onboarding. It is "docs" until changed in Settings.
- A doc made by Spud itself (task 15) is not selected or zoomed to, so the canvas stays where you were annotating.
- The UI end-to-end script (`scripts/ui-e2e.mjs`) wasn't run: Playwright isn't installed on this machine.

## Please check in Figma

1. Onboarding with a real repository and token, including an empty repository (should show GitHub's error).
2. Resize the window, close and reopen it: the size should stay.
3. Type a new number into an annotation tab and into the card.
4. Switch Numbering and Screen layout in Settings with a doc that has screens.
5. Add a screen from a flow to a doc, then sync: one image with arrows.
6. Sync, and check the status right after: it should say synced.
