# Private Notes QA · 1.14.0-qa.42

1. Close the local test server and install the ZIP contents into its `Data/systems/realm-guard` folder. Check that Setup → Game Systems shows **1.14.0-qa.42**.
2. Back up the test world and, if it already uses Private Notes, its matching Notes JSON file. Use a test shortcut or test startup script with the appropriate host activator.
3. Start the configured world through that same shortcut or startup script. Check the local address, then open an existing character's **Character → Notes** as GM.
4. Save a test note as the character owner. Sign in as a different player and check that the sheet is readable without its Notes tab. Restart through the same shortcut or script and check that the saved note persists.
5. Run the activator again and choose **Restore**. Verify that it restores the original startup. Notes data remains in `Config/realm-guard-private-notes`. Activate again and confirm that the saved note is accessible.
