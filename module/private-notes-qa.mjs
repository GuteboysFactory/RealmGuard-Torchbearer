const PRIVATE_NOTES_SETTING = "privateCharacterNotesEnabled";

export function privateCharacterNotesEnabled() {
  return game.settings.get("realm-guard", PRIVATE_NOTES_SETTING) === true;
}

Hooks.once("init", () => {
  game.settings.register("realm-guard", PRIVATE_NOTES_SETTING, {
    scope: "world", config: false, type: Boolean, default: false
  });
});

Hooks.on("renderApplicationV2", app => {
  const panel = app.element?.querySelector("[data-rg-private-notes]");
  if (!panel || app.actor?.type !== "character" || !app.actor.isOwner) return;
  const field = panel.querySelector("textarea");
  const save = panel.querySelector("[data-save]");
  const status = panel.querySelector("[role=status]");
  const character = app.actor.isToken ? app.actor.token?.baseActor : app.actor;
  if (!character || !character.isOwner) {
    status.textContent = "Open the world character to use private Notes.";
    return;
  }
  if (character.pack && !game.user?.hasRole("GAMEMASTER")) {
    status.textContent = "Only the Gamemaster can open archived Notes.";
    return;
  }

  const url = new URL(foundry.utils.getRoute("realm-guard-private-notes/" + character.id), location.href);
  if (character.pack) url.searchParams.set("pack", character.pack);
  let revision;
  let loading = false;

  async function request(method, body) {
    const response = await fetch(url, {
      method, credentials: "same-origin", cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    });
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      throw Error(details?.error ?? "Private Notes are unavailable. Start this world using its Private Notes startup.");
    }
    return response.json();
  }

  async function load() {
    if (revision !== undefined || loading) return;
    loading = true;
    status.textContent = "Loading…";
    try {
      const result = await request("GET");
      field.value = result.text;
      revision = result.revision;
      status.textContent = "";
      field.disabled = !app.isEditable;
      save.disabled = !app.isEditable;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loading = false;
    }
  }
  app.element.querySelector("[data-rg-character-tab=notes]")?.addEventListener("click", load);
  if (app._rgCharacterTab === "notes") void load();
  field.addEventListener("change", event => event.stopPropagation());
  save.addEventListener("click", async () => {
    save.disabled = true;
    const text = field.value;
    try {
      const result = await request("PUT", { text, revision });
      revision = result.revision;
      status.textContent = "Saved.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
});
