# Private Character Notes

Private Notes is optional. With the ordinary installation the Notes tab is hidden from other players, but the text can still be included in Actor data. Private Notes separates the text from Actor data. The server checks the existing Foundry login before granting the GM or character owner access.

## Activate your existing startup

1. Close Foundry and open your installed `Data/systems/realm-guard` folder. For manual installation, `system.json` must be directly inside that folder. Install Node.js 22 or later for Foundry 13.351 or Node.js 24 or later for Foundry 14.371.
2. Run the activator for the host operating system.

   - **Windows.** Double-click **Activate Private Notes.cmd**. Use the path to your existing `.lnk` shortcut. If you currently open Foundry directly from its executable, create a shortcut to it first.
   - **macOS.** Open **Activate Private Notes.command** in Terminal. Use an existing executable `.command` or `.sh` script used to start Foundry. The Foundry installation field accepts the `.app` bundle. The standard application icon itself is not a startup script.
   - **Linux.** Open **Activate Private Notes.sh** in a terminal. If your file manager opens it in an editor, run `sh "./Activate Private Notes.sh"` from the installed system folder. Use an existing executable `.sh` startup script. If a service launches that script, it can continue using the same path.

3. Choose **Activate**. Enter the startup file, Foundry installation folder and world ID. Confirm the displayed world and local address. The activator saves the original startup with the suffix `.realm-guard-original` and configures the existing shortcut or script to open that world. It uses the port from Foundry's `Config/options.json` or 30000 by default. This mode listens on localhost and is intended for sessions accessed on the host computer.
4. Open the same shortcut or script and sign in to the address shown. The first private startup backs up the world before migration. Check **Character → Notes** as GM and save a test note as its owner with **Save Notes**. On another player's account, check that the sheet is readable and has no **Notes** tab.

## Update or restore startup

1. Before a Foundry update, confirm that the exact target build is supported and back up the world together with its Notes JSON file.
2. After the update, use your usual shortcut or script and check an existing note as GM. If the startup is still configured and the new build is supported, no further activation is needed.
3. If startup was reset to the original, run the activator and choose **Restore**, then **Activate**. If an updater replaced the file with a different version, **Restore** stops to preserve it. Keep the old `.realm-guard-original` backup elsewhere before activating the new startup file.
4. To revert to standard startup, run the activator and choose **Restore**. The private data stays in `Config/realm-guard-private-notes`. A previously migrated world can still open through standard Foundry, but viewing or editing its private Notes requires starting the server with Private Notes enabled again.

## Backups and transfer

Startup configured by the activator creates its initial world backup under `Backups/realm-guard-private-notes`. Back up both the world and its matching JSON file under `Config/realm-guard-private-notes` to restore later edits. Keep the backup private.

Private Notes are stored separately from ordinary Actor data. Duplicating a character or importing a character from a compendium gives the new character its own Notes. A full GM can open archived Notes on world-compendium characters. Tome's current campaign transfer does not include the private store.
