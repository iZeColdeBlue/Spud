# Spud (short for Spec Buddy)

Spud is a Figma plugin for writing documentation and specs right next to your designs. You mark a frame on the
canvas as a **Doc**. Spud turns it into Markdown and syncs it to a GitHub repository, so developers find the
spec in their repo, and you keep writing in Figma.

> [!NOTE]
> If you want to suggest changes, request a feature or report a bug, please see the contribution guidelines first.

## Install for users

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

## Insrtall for developers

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
