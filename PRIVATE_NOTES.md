# Private Character Notes

With the ordinary installation, Character Notes stay where they are, and the GM and character owners can keep using them. The optional local launcher in the same system package adds private storage on Windows with Foundry 13.351 and 14.371. With this enabled, a character’s owners and GM can read and save private Notes using their normal Foundry login. Read-only observers can browse the sheet.

## Start the local server

1. Install Realm Guard normally. For manual ZIP installation, extract the contents into `Data/systems/realm-guard` so that `system.json` is directly in that folder.
2. Close the Foundry instance listening on port 30000.
3. Run **Starta Notes QA.cmd** from the installed Realm Guard folder. Select the local Realm Guard world if prompted, then open http://127.0.0.1:30000/join.

The launcher needs Node.js and the installed Foundry app. For a different installation directory or Node executable, run `qa-server/Start-Notes-QA.ps1` with `-FoundryApp` and `-Node`. This launcher binds to localhost. After a world has enabled private storage, it continues to use the private Notes panel. Start that world with the launcher to read and edit its private Notes. If you already migrated a world using the QA launcher, start it with the new launcher once to register the private storage mode.

## Backups and transfer

The launcher creates a world backup in `Backups/realm-guard-qa` before the initial migration. Back up both the world and its matching JSON file under `Config/realm-guard-private-notes` to restore later edits. Keep the backup private.

Private Notes are stored separately from ordinary Actor data. Duplicating a character or importing a character from a compendium gives the new character its own Notes. A full GM can open archived Notes on world-compendium characters. Tome's current campaign transfer does not include the private store.
