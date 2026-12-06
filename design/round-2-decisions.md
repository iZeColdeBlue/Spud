# Spud – round 2 decisions (2026-12-06)

These are the decisions made after round 2. They come from the answers to the round 2 questions and Jakob's review of the round 2 changes. Each row says where the feature stands, so the feature table can be updated.

**Status values:** *Done* (built in round 2) · *Test build* (built only so it can be tried, not designed) · *Decided, later* (agreed, not built yet) · *Needs concept* (a design or concept is needed first) · *Maybe later* (possible, not planned) · *Dropped* (left out for now).

## Feature table

| Feature | Status | Decision |
|---|---|---|
| Field placeholders and help texts | Done | No field is prefilled. The placeholder is always an example. What goes into a field is explained in the help text below it. |
| Flow arrow colour | Done | Arrows use the same six colours as annotations, with the same colour picker. The default is Yellow, the same as for annotations. |
| Connect any object | Done | Any objects can be connected with flow arrows, not only frames, in the order they are selected. |
| Annotation numbering | Needs concept | Numbering is being rethought as a whole. The per frame / per page / per colour setting (round 2, item 2.10) is on hold. |
| Annotation settings | Decided, later | Settings for annotations go in the Settings tab, in a new group called **Annotations**. |
| Editing annotations | Needs concept | Clicking an annotation on the canvas loads its title, text and colour into the Annotation card, where they can be edited and written back. This changes how the card works (create vs. edit), so it needs a concept first. Technically possible (about a day). Numbers are assigned automatically, so they can't be edited until numbering is redesigned. |
| Quick notes linked to a screen | Decided, later | A note can be linked to a frame. When that frame is selected, its notes are highlighted. On the note, the existing "Annotated" marker becomes a **Linked** marker. Clicking it jumps to the linked frame. Technically small to medium. |
| Arrow routing | Decided, later | Next step: **smarter exit sides**, so an arrow leaves and enters the two connected objects on the best side. Small. |
| Arrow routing around all screens | Maybe later | Elbow arrows that go around every screen on the page. About 2–4 days. Arrows are redrawn on every move, so it could be slow on large pages. |
| Export connected screens as one image | Test build | Built for testing only (see below). Very large flows could be a problem, so the image is scaled down to at most 4096 px on its longest side. |
| Figma comments | Dropped | The Plugin API can't read comments. Only Figma's REST API can, and that would need a second token (a Figma token) for every user, extra network access and the file key, which published plugins can't get. |
| PDF export | Dropped | Skipped for now. Possible later as a PDF of the doc frame. Risk: if the PDF changes on every export, every sync would make a commit. |
| Native Figma annotations (Dev Mode) | Maybe later | The plugin can read Figma's own annotations on nodes, so they could be turned into Spud annotations. Not planned yet. |
| Drag and drop from the plugin to the canvas | Maybe later | Possible: Figma tells the plugin where something was dropped. Not planned yet. |
| Branch list in the connection test | Maybe later | Possible with the existing token. Low priority. |
| One-click install | Maybe later | A development plugin can only be installed with "Import plugin from manifest". One click needs publishing: private to an organisation (Organization or Enterprise plan) or public in the Community (with review). |

## Test build: export connected screens as one image

In the Companion tab, the Flow card has a temporary button **Export flow as image (test)**.

1. Select one or more objects that are connected with flow arrows.
2. Click the button. Spud collects the selected objects, everything connected to them by arrows (also through other objects) and the arrows between them.
3. It downloads them as one PNG (`spud-flow.png`). If the flow is larger than 4096 px, the image is scaled down, and the message in the plugin says by how much.

**Known limits of the test:**
- Annotation outlines aren't drawn on the image.
- A Figma section can't be part of the export (Figma can't group sections), so a flow that includes a section fails with an error.
- The image isn't added to a doc yet. If it works, the next step is to decide how it gets into a doc.

The button is not designed and has to be removed or redesigned before release.
