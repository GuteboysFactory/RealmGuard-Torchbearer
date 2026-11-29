# 1.13.17 – Player sheet access and local private Notes

- Players can browse **Character**, **Skills**, and **Inventory & Gear** on another character’s read-only sheet.
- The NPC sheet includes **Player Access**, which opens Foundry’s ownership dialog. Set **Observer** for selected players to let them read the sheet.
- In a new Legacy Mixed world, GM Dock, **D6s**, and **Custom Roll** initialize on the first login.
- D6s and Custom Roll use the current Foundry chat mode API. Map marker hover and starter-compendium loading were checked on Foundry 13.351 and 14.371.
- NPC obstacle rolls generate the Ob for the player’s response. The NPC’s roll itself needs no Ob.

## Private Character Notes

Standard Foundry startup keeps existing Character Notes available and editable. The optional **Starta Notes QA.cmd** launcher is included in the same ZIP and enables private storage for a local world on Windows with Foundry 13.351 or 14.371. It uses the existing Foundry login and listens on localhost, port 30000. Once a world has enabled private storage, use that launcher to open its private Notes.

When the launcher first migrates old Notes, it backs up the selected world. Back up `Config/realm-guard-private-notes` alongside the world after migration. Tome's campaign ZIP does not include this private store. See `PRIVATE_NOTES.md` in the system ZIP for setup and backup details.
