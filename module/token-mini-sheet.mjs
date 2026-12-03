import { ABILITY_KEYS, abilityLabel } from "./advancement.mjs";
import { isAvailableSkill } from "./default-skills.mjs";
import { legacyMixedPolishEnabled } from "./legacy-mixed-scope.mjs";
import { isPartyCharacter } from "./party-character-view.mjs";

export function miniSheetActor(token, viewer = game.user) {
  const actor = token?.actor;
  if (!viewer || !token?.visible || token.isPreview || !["character", "npc"].includes(actor?.type)) return null;
  if (!viewer.isGM && token.document?.hidden) return null;
  if (viewer.isGM || actor.testUserPermission(viewer, "OBSERVER")) return actor;
  return isPartyCharacter(token.document?.baseActor ?? actor, viewer) ? actor : null;
}

function appendRollRow(container, { name, rating, ability, itemId }, canRoll) {
  const row = document.createElement(canRoll ? "button" : "span");
  row.className = "rg-mini-test";
  if (canRoll) {
    row.type = "button";
    if (ability) row.dataset.ability = ability;
    else row.dataset.itemId = itemId;
  }
  const label = document.createElement("span");
  label.textContent = name;
  const dice = document.createElement("b");
  dice.textContent = `${rating}D`;
  row.append(label, dice);
  container.append(row);
}

function fillMiniSheet(panel, token, actor) {
  panel.replaceChildren();
  const title = document.createElement("h2");
  title.textContent = token.name || actor.name;
  panel.append(title);
  const drives = document.createElement("dl");
  for (const [key, label] of [["belief", "Belief"], ["goal", "Goal"], ["instinct", "Instinct"]]) {
    const text = String(actor.system[key] ?? "").trim();
    if (!text) continue;
    const term = document.createElement("dt");
    term.textContent = label;
    const value = document.createElement("dd");
    value.textContent = text;
    drives.append(term, value);
  }
  const traits = actor.items.filter(item => item.type === "trait");
  if (traits.length) {
    const term = document.createElement("dt");
    term.textContent = "Traits";
    const value = document.createElement("dd");
    value.textContent = traits.map(item => `${item.name} ${item.system.rating ?? 1}`).join(" · ");
    drives.append(term, value);
  }
  if (drives.children.length) panel.append(drives);

  const abilities = document.createElement("div");
  abilities.className = "rg-mini-abilities";
  const canRoll = actor.isOwner;
  for (const ability of ABILITY_KEYS) {
    const stat = actor.system.attributes?.[ability];
    if (stat) appendRollRow(abilities, { name: abilityLabel(ability), rating: stat.value ?? 0, ability }, canRoll);
  }
  panel.append(abilities);

  const skills = actor.items.filter(item => item.type === "role" && Number(item.system.rating) > 0 && isAvailableSkill(item.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (skills.length) {
    const skillList = document.createElement("div");
    skillList.className = "rg-mini-skills";
    skillList.setAttribute("aria-label", "Trained Skills");
    for (const skill of skills) appendRollRow(skillList, { name: skill.name, rating: skill.system.rating, itemId: skill.id }, canRoll);
    panel.append(skillList);
  }
}

export function installTokenMiniSheet() {
  let shifted = false;
  let hovered = null;
  let shown = null;
  let panel = null;
  let hoverPanel = false;
  let closeTimer;
  let pointer = { x: 0, y: 0 };
  let anchor = pointer;

  const close = () => {
    clearTimeout(closeTimer);
    shown = null;
    hoverPanel = false;
    panel?.remove();
    panel = null;
  };
  const scheduleClose = () => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!hoverPanel && hovered !== shown) close();
    }, 250);
  };
  const position = () => {
    const margin = 8;
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const x = anchor.x + width + margin * 2 > innerWidth ? anchor.x - width - margin : anchor.x + margin;
    panel.style.left = `${Math.max(margin, Math.min(x, innerWidth - width - margin))}px`;
    panel.style.top = `${Math.max(margin, Math.min(anchor.y - 12, innerHeight - height - margin))}px`;
  };
  const refresh = () => {
    if (!panel) return;
    const actor = miniSheetActor(shown);
    if (!actor || !legacyMixedPolishEnabled()) return close();
    fillMiniSheet(panel, shown, actor);
    position();
  };

  const show = token => {
    if (!shifted || !legacyMixedPolishEnabled()) return;
    const actor = miniSheetActor(token);
    if (!actor) return;
    clearTimeout(closeTimer);
    if (shown === token) return;
    close();
    shown = token;
    anchor = pointer;
    panel = document.createElement("aside");
    panel.className = "rg-token-mini-sheet";
    panel.setAttribute("aria-label", "Token mini sheet");
    panel.addEventListener("pointerenter", () => { hoverPanel = true; clearTimeout(closeTimer); });
    panel.addEventListener("pointerleave", () => { hoverPanel = false; scheduleClose(); });
    panel.addEventListener("click", event => {
      const target = event.target.closest("button.rg-mini-test");
      const activeActor = target && miniSheetActor(shown);
      if (!activeActor?.isOwner) return;
      const sheet = activeActor.sheet;
      if (!sheet?.isEditable) return;
      event.preventDefault();
      event.stopPropagation();
      const action = target.dataset.ability ? sheet.constructor._rollAbility : sheet.constructor._rollRole;
      if (!action) return;
      close();
      void Promise.resolve(action.call(sheet, event, target)).catch(error => {
        console.error("Realm Guard | Could not open roll from token mini sheet", error);
        ui.notifications.error("Could not open the roll.");
      });
    });
    fillMiniSheet(panel, token, actor);
    document.body.append(panel);
    position();
  };

  Hooks.on("hoverToken", (token, entered) => {
    if (entered) {
      hovered = token;
      show(token);
    } else if (hovered === token) {
      hovered = null;
      if (shown) scheduleClose();
    }
  });
  Hooks.on("canvasTearDown", () => { hovered = null; close(); });
  Hooks.on("updateToken", token => { if (shown?.document === token) refresh(); });
  Hooks.on("deleteToken", token => { if (shown?.document === token) close(); });
  Hooks.on("updateActor", actor => {
    if (shown?.actor?.uuid === actor.uuid || shown?.document?.baseActor?.uuid === actor.uuid) refresh();
  });
  for (const event of ["createItem", "updateItem", "deleteItem"]) {
    Hooks.on(event, item => {
      if (shown?.actor?.uuid === item.parent?.uuid && ["role", "trait"].includes(item.type)) refresh();
    });
  }
  Hooks.on("updateUser", refresh);
  Hooks.on("userConnected", refresh);
  window.addEventListener("pointermove", event => { pointer = { x: event.clientX, y: event.clientY }; }, { capture: true, passive: true });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") close();
    if (event.key !== "Shift" || event.repeat) return;
    shifted = true;
    show(hovered);
  }, true);
  window.addEventListener("keyup", event => {
    if (event.key !== "Shift" || event.shiftKey) return;
    shifted = false;
    close();
  }, true);
  window.addEventListener("blur", () => { shifted = false; hovered = null; close(); });
  window.addEventListener("resize", () => { if (panel) position(); });
}
