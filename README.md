# Spud (short for Spec Buddy)

Spud is a Figma plugin for writing documentation and specs right next to your designs. You mark a frame on the
canvas as a **Doc**. Spud turns it into Markdown and syncs it to a GitHub repository, so developers find the
spec in their repo, and you keep writing in Figma.

> [!NOTE]
> Spud is an early version, built as part of a master's thesis. Expect rough edges and changes between versions.
> Currently syncing files is only possible to a GitHub Repository, but further export options might be added in the next version.

## For designers

You can help without code or Git. Pick an [open design task](https://github.com/iZeColdeBlue/Spud/issues?q=is%3Aopen+label%3A%22concept+needed%22), or read [how to contribute a design](CONTRIBUTING.md#for-designers). Tasks are called "issues" on GitHub: each one is a post you can comment on. Colors and components are in the [design files](design/).


## Gateway

| |  |  
|---|---|
|**[Latest release](https://github.com/iZeColdeBlue/Spud/releases/latest)**| Download the newest version of Spud (zip file)|
|**[CONTRIBUTING.md](CONTRIBUTING.md)**| How to suggest changes, request features or report bugs|
|**[Install guide](#Install-for-Figma)**|Step by step instructions, how to install Spud in Figma|
|**[Issues](https://github.com/iZeColdeBlue/Spud/issues)**|See what's being worked on|
|**[What changed and why](design/documents/Spud%20Changelog%20%28v0.2%29.pdf)**|Key design changes from v0.1 to v0.2|


## When to use Spud

**Good fit:**
- Design handovers: developers find the spec in the repository, next to the code.
- Teams that want design docs versioned in Git.
- Annotating screens while you design, without leaving Figma.
- Writing specs, user flows and before/after comparisons from existing frames.

**Not a good fit (yet):**
- Two-way editing. Sync goes from Figma to GitHub only. Edits on GitHub don't come back into Figma.
- Rich layouts in Markdown. Tables and nested lists inside text frames are flattened, and text colour is lost.
- Pixel-perfect specs. Spud exports images, not measurements or code.
- The browser version of Figma. Spud needs the Figma desktop app for now.


## Features

| Feature | What it does |
|---|---|
| 📝 **Docs from frames** | Mark any frame as a Doc, or start from a template with **New doc**. Spud converts it to a Markdown file. |
| 🧩 **Section templates** | Build a doc from ready-made sections: Table, Screens, Flow, Before and after, Notes, Text. |
| 🗒️ **Companion: notes** | Write notes while you design. Keep them in the plugin, or drag them onto the canvas. |
| 🔢 **Companion: annotations** | Link a note to an object. Spud places a numbered card next to it and keeps the numbers in order. |
| ➡️ **Flow arrows** | Connect screens with arrows that route around other frames. Select screens in order and **Create flow**. |
| 📥 **Add to documentation** | Copy a screen with its annotations, or a whole flow, into a doc in one click. |
| 🔄 **GitHub sync** | One click commits every changed doc to your repository, with its images. Only changed files are touched. |
| 🛡️ **Conflict safety** | Spud never overwrites edits made on GitHub, or files it didn't write, without asking you. |
| 💾 **Local mode** | No GitHub? Download all docs as a `.zip` of Markdown files and images. |
| 👥 **Shared files** | Repository, branch and folder are saved in the Figma file, so the whole team syncs to the same place. |


## Install for Figma

You need the **Figma desktop app**. Development plugins do not run in the browser.

1. Go to the [Releases page](https://github.com/iZeColdeBlue/Spud/releases) and download `Spud-v0.2.zip`
   from the latest release.
   <img width="1600" height="1000" alt="install-01-download" src="https://github.com/user-attachments/assets/c1d97185-986f-468f-9790-d6de68d4dfe3" />

2. Unzip it. You get a `Spud` folder with `manifest.json` and a `dist` folder inside.
   <img width="1600" height="1000" alt="install-02-unzip" src="https://github.com/user-attachments/assets/c9d5b91c-5652-4699-af26-cebbeba391f5" />

3. Open any file in Figma.
   <img width="1600" height="1000" alt="install-03-open-file" src="https://github.com/user-attachments/assets/cf0482ff-411a-47d7-ac0a-de6d6c45f386" />

4. In the toolbar, click **Actions** → **Plugins & widgets**. At the very bottom, click **Import from manifest…**
   <img width="1600" height="1000" alt="install-04-import-actions" src="https://github.com/user-attachments/assets/d0e9888b-7dcd-472e-b25a-59e606c30766" />
   <img width="1600" height="1000" alt="install-04b-import-menu" src="https://github.com/user-attachments/assets/e6eca15b-1ab0-4ab1-891b-7b7853c4e5b3" />

5. In the file dialog, open the unzipped `Spud` folder and select **`manifest.json`**.
   <img width="1600" height="1000" alt="install-05-select-manifest" src="https://github.com/user-attachments/assets/35caca30-11fa-4096-ac88-0ffcaf84b9d3" />

6. Spud is now saved in Figma. Open it like any other plugin
   <img width="1600" height="1000" alt="install-06-run" src="https://github.com/user-attachments/assets/4fbfc9e5-300f-42bb-a66b-de3008b69f42" />


Keep the `Spud` folder where it is. Figma loads the plugin from there, so moving or deleting it breaks the
plugin.


**Updating:** if you share Figma files with others, everyone should update Spud before anyone opens a shared
file with the new version. Older versions can't see the updated annotations and would sync docs without them.


## Install for development

The plugin source lives in [`spud/`](spud/README.md). The release zip contains the built files; if you
clone the code instead, build it first:

```bash
cd spud
npm install
npm run build      # writes dist/code.js and dist/ui.html
npm run check      # typecheck + tests
```

Then import `spud/manifest.json` as in step 4 above.

Design material (mockups, handovers, design decisions) lives in [`design/`](design/). It is not part of the plugin and is left out of ZIP downloads.


## Get involved

Bug reports, ideas, translations, new concepts, pull requests are welcome! Please refer to [CONTRIBUTING.md](https://github.com/iZeColdeBlue/Spud?tab=contributing-ov-file#).


## Privacy

- Spud has no server and no tracking. It only connects to `api.github.com`.
- Spud uses a fine-grained token to access your GitHub repositories, this token is stored on your computer only (Figma's client storage). 
- Repository, branch and folder are saved in the Figma file, so everyone with access to the file can see them.

## Contributors
### Testers
[Florian Prassé](https://www.florianprassee.at/); [Sara Waldenberger](https://www.linkedin.com/in/sara-waldenberger-6345231a7/); [Arinze Clinton](https://www.linkedin.com/in/arinzeclinton/); [Kate Pysanka](https://www.linkedin.com/in/kate-pysanka/); [Veronika Poštrak](https://www.linkedin.com/in/veronikapostrak/); [Genovefa Zourkou](https://www.linkedin.com/in/genovefa-zourkou/)


## Get in touch
Do you need more guidance? Want to give feedback or share ideas directly, contact me on LinkedIn [@JakobSchnurrer](https://www.linkedin.com/in/schnurrerjakob/)
