import { legacyMixedPolishEnabled, resourceStorageMaximum } from "./legacy-mixed-scope.mjs";

const pendingChecks = new Set();

export function playerCheckCount(user) {
  const actor = user?.character;
  if (user?.isGM || actor?.type !== "character") return null;
  const value = Number(actor.system?.resources?.checks?.value ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function renderPlayerChecks() {
  if (!legacyMixedPolishEnabled()) return;
  for (const row of document.querySelectorAll("#players .players-list > .player[data-user-id]")) {
    const user = game.users.get(row.dataset.userId);
    const value = playerCheckCount(user);
    let controls = row.querySelector(".rg-player-checks");
    if (value === null) {
      controls?.remove();
      continue;
    }
    const canAdjust = Boolean(game.user?.isGM && user.character.isOwner);
    if (!controls || controls.classList.contains("can-adjust") !== canAdjust) {
      controls?.remove();
      controls = document.createElement("span");
      controls.className = "rg-player-checks";
      controls.classList.toggle("can-adjust", canAdjust);
      const badge = document.createElement("span");
      badge.className = "rg-player-check-count";
      controls.append(badge);
      if (canAdjust) {
        controls.prepend(checkButton(row.dataset.userId, -1));
        controls.append(checkButton(row.dataset.userId, 1));
      }
      row.append(controls);
    }
    const badge = controls.querySelector(".rg-player-check-count");
    badge.textContent = String(value);
    badge.title = `${user.character.name} · ${value} Checks`;
    badge.setAttribute("aria-label", `${value} Checks`);
    const pending = pendingChecks.has(user.character.id);
    for (const button of controls.querySelectorAll("button")) {
      const add = button.dataset.rgCheckAdjust === "1";
      const label = `${add ? "Add one Check to" : "Remove one Check from"} ${user.character.name}`;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.disabled = pending || (add ? value >= resourceStorageMaximum(user.character, "checks") : value <= 0);
    }
  }
}

function checkButton(userId, delta) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.rgCheckAdjust = String(delta);
  button.textContent = delta < 0 ? "−" : "+";
  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    if (!game.user?.isGM || !legacyMixedPolishEnabled()) return;
    const user = game.users.get(userId);
    const actor = user?.character;
    const current = playerCheckCount(user);
    if (current === null || !actor.isOwner || pendingChecks.has(actor.id)) return;
    if (delta < 0 ? current <= 0 : current >= resourceStorageMaximum(actor, "checks")) return;
    pendingChecks.add(actor.id);
    renderPlayerChecks();
    try {
      await actor.update({ "system.resources.checks.value": current + delta });
    } catch (error) {
      console.error("Realm Guard | Could not adjust Checks from the player list", error);
      ui.notifications.error("Could not adjust Checks.");
    } finally {
      pendingChecks.delete(actor.id);
      renderPlayerChecks();
    }
  });
  return button;
}

export function installPlayerChecks() {
  Hooks.once("ready", renderPlayerChecks);
  Hooks.on("renderPlayers", renderPlayerChecks);
  Hooks.on("updateUser", renderPlayerChecks);
  Hooks.on("deleteActor", renderPlayerChecks);
  Hooks.on("updateActor", actor => {
    if (actor.type === "character" && game.users.some(user => user.character?.id === actor.id)) renderPlayerChecks();
  });
}
