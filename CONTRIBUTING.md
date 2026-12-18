# Contributing to Spud

Thanks for helping! Spud is a small project built during a master's thesis. 
Everyone is welcome, designers, developers and anyone who wants to contribute, and you don't need to write code, any contribution helps.

> [!IMPORTANT]
> By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

**Contents**
- [Ground rules](#ground-rules)
- [How issues move: labels](#how-issues-move-labels)
- [Things anyone can do](#things-anyone-can-do)
- [For designers](#for-designers)
- [For developers](#for-developers)


## Ground rules

| You want to … | Do this |
|---|---|
| Report something broken | Open a **[Bug report](https://github.com/iZeColdeBlue/Spud/issues/new?template=bug.yml)**. Explain what doesn't work.|
| Suggest a quick idea | Open a **[Feature request](https://github.com/iZeColdeBlue/Spud/issues/new?template=feature-request.yml)**. A few sentences and why you need it are enough. |
| Pitch a worked-out concept or design | Open a **[Proposal](https://github.com/iZeColdeBlue/Spud/issues/new?template=proposal.yml)** with screens and a user story. |
| Fix a typo or a small bug | Open a pull request directly. No issue needed. |
| Ask a question | Reach out on [LinkedIn](https://www.linkedin.com/in/schnurrerjakob/). |

Contributions go through pull requests.

## Things anyone can do

If you don't have the time to make a bigger contribution or don't feel confident enough, there are some more simple ways that you can still support to this project:
1. **Report bugs** - Something doesn't work as it should? Something is not working? Great, that you found it! Tell us so we can fix it!
2. **Give feedback** - You use the plugin and you (don't) enjoy using it? tell us what works for you or what doesn't!
3. **Ask/Vote for new features** - Spud can't do something you would need? Open an issue and ask for a new feature.
4. **Tell others about this project** - Spread the word, the more people know about Spud and the more people use it, more people might help to make Spud better.
5. **Be an active community member** - Even if you don't have the time to work on a concept or code a feature, you can still advocate for the things you want to see next.


## For designers

Spud is a tool for designers, so design input matters as much as code. You can contribute concepts, UI
changes, copy, icons or whole flows, without touching code.

### What you get

- **The Spud Figma file** with all components and variables (colours, spacing, type) used in the plugin.
  Duplicate it and build your own screens from the same parts. [`Design System Files`](https://github.com/iZeColdeBlue/Spud/tree/develop/design)
- **The design tokens** in [`design/handover/tokens/`](design/handover/tokens/) (`tokens.css` and `tokens.json`).
  These are the same values the plugin's code uses.
- **The `CLAUDE.md` used to design Spud.** It holds the design rules and instructions given to Claude while
  designing. Use it with Claude (or another AI tool) to explore ideas in the Spud style. [`Design System Files`](https://github.com/iZeColdeBlue/Spud/tree/develop/design)
- **Past handovers** in [`design/documents/`](design/documents/). Each `handover-NN/` folder shows how a design went from
  screens to code: `HANDOFF.md` (the spec), `PROMPT.md` (the instruction for Claude Code), `screens/`.
  The `*-decisions.md` files record what was decided and why.

### How to contribute a design

1. Find an issue labelled `concept needed`, or open a **Proposal** for your own idea.
2. Duplicate the Figma file and design your solution with its components and variables.
3. Post your screens, a Figma link, and a short explanation in the issue. If possible, include a user story:
   *"As a …, I want to …, so that …"*.
4. We discuss it in the issue. When it is agreed, it gets the `ready for dev` label. (Currently the project is still in early stages and most decisions will be made by the maintainer.)
5. Optional, if you want to go further: write a handover like the ones in [`design/`](design/)
   (a `HANDOFF.md` spec plus screens) and open a pull request that adds it as `design/handover-NN/`.
   A developer, or Claude Code, can then build from it.

### Share your process

We'd love to see how you got there, not only the result. If you used AI tools, add your own `CLAUDE.md` or
prompt files to your proposal. And since Spud writes docs from Figma frames: try documenting your design
process with Spud itself and link the Markdown it produces.


## For developers

### Set up

You need Node.js and the Figma desktop app.

```bash
git clone https://github.com/iZeColdeBlue/Spud.git
cd Spud/spud
npm install
npm run build      # writes dist/code.js and dist/ui.html
npm run check      # typecheck + tests
```

In Figma: **Actions → Plugins & widgets → Import from manifest…** and pick `spud/manifest.json`.
Run `npm run build` again after every change, then re-open the plugin.

`npm run harness:ui` serves the plugin UI on `http://localhost:4173` with a fake canvas and a fake GitHub,
so you can work on the UI without Figma.

### How the code is organised

```
Figma nodes ──extract──▶ DocModel (JSON) ──render──▶ Markdown files ──sync──▶ GitHub
 src/extract/            src/types.ts      src/render/                src/sync/
```

```
spud/
  manifest.json      Figma manifest
  src/extract/       the only code that talks to Figma (figmaHost.ts does the Figma I/O)
  src/render/        DocModel → Markdown + images
  src/sync/          diff, manifest and the GitHub client (one commit per sync)
  src/companion/     notes, annotations and flow arrows
  src/ui/            the plugin window
  src/main.ts        plugin main thread (orchestration only)
  tests/             unit tests and simulated end-to-end tests (fake GitHub)
design/              design handovers and decisions, not part of the plugin
```

One rule a test enforces: only `src/extract/` may use the `figma` global. `render` and `sync` stay plain
TypeScript so they can be tested without Figma. More detail is in [`spud/README.md`](spud/README.md).

### Pull requests

1. Branch off `develop`.
2. Keep the PR to one topic. Link the issue it closes (`Closes #12`).
3. Run `npm run check` before you push. New logic gets a test.
4. Write a clear description: what changed, why, and how you tested it. Add screenshots for anything
   visible. The pull request template guides you.
5. If you changed what the user sees, say if you tested it in Figma or only in the UI harness.


## How issues move: labels

Every new issue starts with `triage`. From there:

```
triage ─┬─ bug ─────────────────────────────────────────────▶ ready for dev ─▶ PR ─▶ closed
        └─ feature request / proposal ─▶ concept needed ─▶ evaluation needed ─▶ ready for dev ─▶ PR ─▶ closed
```

| Label | Meaning |
|---|---|
| `triage` | New. Nobody has looked at it yet. |
| `bug` | Something is broken. |
| `feature request` | A feature request or something you want Spud to do but it can't do it yet. |
| `proposal` | A worked-out concept, usually with screens. |
| `concept needed` | The idea is good, but it needs design work before anyone can build it. Designers, this is your label. |
| `evaluation needed` | A concept exists. The maintainer checks if it fits Spud and how big it is. |
| `ready` | Agreed. Anyone can pick it up. Comment on the issue so nobody does the same work twice. |
| `good first issue` | Small and well defined. A good place to start. |
| `wontfix` | Doesn't fit Spud right now. The issue explains why. |

