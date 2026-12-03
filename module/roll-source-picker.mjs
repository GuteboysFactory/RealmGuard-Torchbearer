export function matchingRollSources(choices, query) {
  const normalize = value => String(value).normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
  const prefix = normalize(query);
  return prefix ? choices.filter(choice => normalize(choice.name).startsWith(prefix)) : [];
}

export function rollSourcePickerHtml(actors) {
  const esc = foundry.utils.escapeHTML;
  const preferred = actors.find(actor => actor.id === game.user.character?.id) ?? actors[0];
  return `<fieldset class="rg-roll-source-picker">
      ${actors.length > 1 ? `<label>Character<select name="sourceActor">${actors.map(actor => `<option value="${esc(actor.id)}"${actor === preferred ? " selected" : ""}>${esc(actor.name)}</option>`).join("")}</select></label>` : ""}
      <label>Skill or Ability<input type="search" name="sourceQuery" placeholder="Type to search…" autocomplete="off"></label>
      <input type="hidden" name="sourceId">
      <div class="rg-roll-source-results" role="group" aria-label="Matching tests"></div>
      <p role="status"></p>
    </fieldset>`;
}

export function bindRollSourcePicker(picker, actors, choicesFor, submit, onSelection = () => {}) {
  const preferred = actors.find(actor => actor.id === game.user.character?.id) ?? actors[0];
  const search = picker.querySelector("[name=sourceQuery]");
  const actorSelect = picker.querySelector("[name=sourceActor]");
  const selection = picker.querySelector("[name=sourceId]");
  const results = picker.querySelector(".rg-roll-source-results");
  const status = picker.querySelector("[role=status]");
  const populate = () => {
    selection.value = "";
    submit.disabled = true;
    onSelection(null);
    const actor = actors.find(candidate => candidate.id === (actorSelect?.value ?? preferred.id));
    const matches = matchingRollSources(choicesFor(actor), search.value);
    status.textContent = search.value.trim() && !matches.length ? "No matching Skills or Abilities." : "";
    results.replaceChildren(...matches.map(choice => {
      const button = document.createElement("button");
      button.type = "button";
      const rating = Number(choice.rating ?? choice.system?.rating ?? 0);
      const ability = choice.type === "ability" || choice.kind === "ability" || choice.id === "@nature";
      button.textContent = `${choice.name} · ${rating || ability ? `${rating}D` : "Beginner's Luck"}`;
      button.onclick = () => {
        selection.value = choice.id;
        search.value = choice.name;
        status.textContent = `Selected: ${choice.name}`;
        results.replaceChildren();
        submit.disabled = false;
        onSelection({ actor, source: choice });
        submit.focus();
      };
      return button;
    }));
  };
  search.oninput = populate;
  search.onkeydown = event => {
    if (event.key === "ArrowDown" || event.key === "Enter" && !selection.value) {
      event.preventDefault();
      results.querySelector("button")?.focus();
    }
  };
  if (actorSelect) actorSelect.onchange = () => { search.value = ""; populate(); };
  populate();
  search.focus();
}

export async function chooseRollSource(actors, choicesFor, { title = "Choose Skill / Ability", label = "Continue" } = {}) {
  if (!actors.length) return null;
  const preferred = actors.find(actor => actor.id === game.user.character?.id) ?? actors[0];
  return foundry.applications.api.DialogV2.wait({
    window: { title, resizable: true }, modal: false, rejectClose: false,
    content: rollSourcePickerHtml(actors),
    render: (_event, dialog) => {
      const picker = dialog.element.querySelector(".rg-roll-source-picker");
      const submit = dialog.element.querySelector('[data-action="continue"],[data-dialog-action="continue"]');
      bindRollSourcePicker(picker, actors, choicesFor, submit);
    },
    buttons: [
      { action: "continue", label, default: true, callback: (_event, button) => {
        const { sourceActor, sourceId } = button.form.elements;
        const actor = actors.find(candidate => candidate.id === (sourceActor?.value ?? preferred.id));
        const source = actor && choicesFor(actor).find(choice => choice.id === sourceId.value);
        return source ? { actor, source } : null;
      } },
      { action: "cancel", label: "Cancel", callback: () => null }
    ]
  });
}
