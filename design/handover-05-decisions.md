# Handoff 05, plugin v0.2: answers and deviations (2026-12-07)

For the pull request. Checked with automated tests and in the UI harness, which uses a fake canvas. Not yet run in Figma.

## Questions for Jakob

| Question | Answer | Source |
|---|---|---|
| Q-J1 Link to the canvas object | Show icon button, no "Added as note" link | Jakob |
| Q-J2 Count in the Notes tab | All notes in the list | As proposed |
| Q-J3 Duplicate numbers | Allowed, no warning | Jakob |
| Q-J4 Card deleted by hand on the canvas | The note goes back to "Not on canvas". Delete in the plugin removes both. | Jakob |
| Q-J5 Several objects selected | Same as nothing selected, with a "Select one object" banner | As proposed |
| Q-J6 Auto connect | Stays on until the person turns it off, also on other tabs and after reopening. No banner (changed 2026-12-08). | Jakob |
| Q-J7 Remove notes once placed | Saved per person | As proposed |
| Q-J8 Changed numbering setting | Only applies to new annotations | As proposed |
| Q-J9 Quick notes in Docs | Nothing to do, Docs has no such section any more | Found in the code |
| Q-J10 Add to documentation without a doc | Opens New doc first, then adds the selection | As assumed in the handoff |
| Q-J13 Section tags on the canvas | Visible, never exported | As assumed in the handoff |
| Q-J14 Notes added to a doc | Copied, the original stays | As assumed in the handoff |
| Notes that are not on the canvas | Stay private per person, not shared as Q-C1 in the handoff says | Jakob |
| Q-J12 Copied screens | Snapshots. Adding a frame again adds a second copy | Jakob |
| Q-J15 Annotation made on a copy inside a doc | Stays in the doc, the original screen is untouched | Jakob |
| Q-J11 Several frames and Add to documentation | One Screen section each, not one Flow section | Jakob |

## Questions for the coding agent

- **Q-C1 Where notes are stored:** privately, per person and per file, in Figma's client storage (Jakob: keep all notes private). The list is not shared. Cards on the canvas are visible to everyone in the file.
- **Q-C2 Several annotations on one object:** outlines are nested 10 px apart, with their number tabs on different sides.
- **Q-C3 Arrows around frames:** yes. An arrow is redrawn when one of its two objects moves while the plugin is open. Another frame moving into its path does not redraw it. With more than 40 frames in the way, it falls back to a simple elbow, which may cross some of them.
- **Q-C4 Drag and drop onto the canvas:** built with Figma's plugin drop event. Not tried in Figma yet.
- **Q-C5 Changes made while the plugin is closed:** the whole file is read again on open, so texts, colours, numbers and deletions are picked up.
- **Q-C6 Copying into a doc and the order of notes:** the frame is cloned and its markers are redrawn on the clone, linked to the matching objects inside it. Notes sections are exported top to bottom, then left to right.

## Docs revamp: deviations and side effects

- Copies made by Add to documentation can be edited, but the Notes tab doesn't list them. Deleting the originals leaves the docs alone.
- The Companion tab offers Add to documentation for one selected object. For notes, annotations and several frames, use the Docs tab.
- "Copy annotated screens into the doc" keeps using the copy it already made and only adds the new annotation. If the screen has changed since, it makes a new copy. On a page without a doc it does nothing.
- The doc picked for automatic copying is remembered per page until the plugin closes.
- Screen layout is saved in the file, so everyone in it shares it. The automatic copy switch is per person.
- Flow sections are filled by hand, and you draw the arrows yourself. The export lists the screens in order, without arrows.
- The annotation column is 432 px wide instead of 360, so the cards fit. Wide screens are scaled down to fit the doc.
- Exported images now also show the coloured borders made with Frame.
- Section headings such as "Links" are exported. An information item with only a title stays on the canvas as a guide and isn't exported.
- Remove in Edit details deletes that Text section on the canvas.
- Docs that already have several related issues keep them.
- Old What and Why texts appear as Additional information items.

## Companion and Notes: deviations and side effects

- Numbering and routing are saved in the file, so everyone in it shares them.
- Numbers no longer close up after a deletion, so gaps can appear.
- The canvas and the export keep two digits (01). The plugin shows 1.
- An empty title becomes "Note NN". For new annotations, that title also appears in the exported doc.
- An annotation linked to several objects is exported once, at the first of them in the doc.
- Deleting an annotated object turns its card into a plain note. Before, the card was deleted.
- A card deleted by hand always returns to its author's list, also if a teammate deleted it. Annotations from before this version belong to whoever opens the file first.
- The arrow state (C7) has no note form. The board shows one, but without a save button.
- Deleting notes that are not on the canvas shows an Undo banner, because Figma's undo does not cover them.
- "Export flow as image (test)" and "Connect" for several objects are removed. They are not on the boards.
- A flow arrow can go to any object. In Figma a single click selects the outer frame; Cmd-click selects objects inside it.
- Dragging a note that is already placed moves its card, on the current page only.
- The plugin opens on the Companion tab (changed 2026-12-08).
- A duplicated Figma file shares its private notes list with the original. Cards placed in one copy normally stay out of the other copy's list. They can still show up there if both files have the same name, or if the copy was made while the plugin stayed open in the original.
- Everyone has to update the plugin before anyone opens a shared file with this version: older versions no longer see the converted annotations and would sync docs without them.
- The first open of a file converts old annotations and rebuilds the "Annotation components" page.
