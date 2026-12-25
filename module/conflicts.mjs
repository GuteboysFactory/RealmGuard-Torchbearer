import { snapshotActors, actorChanges, restoreChanges, validateUndoSeries } from './roll-undo.mjs';
import { reconcileDisposition } from './conflict-playtest.mjs';
import { chooseConflictRoster, CONFLICT_ROSTER_KEY } from "./conflict-roster.mjs";
import { RealmGuardActorSheet } from "../sheets/actor-sheet.mjs";
import { RealmGuardActor } from "./documents.mjs";
import { isAvailableSkill } from "./default-skills.mjs";
import { legacyMixedPolishEnabled } from "./legacy-mixed-scope.mjs";
import { chooseRollSource } from "./roll-source-picker.mjs";
import { installConflictEngine as baselineInstall, openConflictWindow as baselineOpen, validateRangerSequence as baselineSequence } from "./baseline-1.13.1/conflicts.mjs";
import { diceFacesHtml } from "./dice-ui.mjs";
import { compactRollCard, rollCardDiceHistory, rollCardFold, rollCardResult } from "./roll-card.mjs";
import { registerGmDockTool } from "./gm-dock.mjs";
import { tokenPowerOptionViews } from "./tokens-of-power.mjs";
import { talentOptionViews, resolveTalentUse, commitTalentUse, talentEffectSummary } from "./talents.mjs";
import { recordAbilityTest, recordHelperSkillTest, ADVANCEMENT_SOUND } from "./advancement.mjs";
import { traitPositiveStatus } from "./traits.mjs";
import { evaluateM5ConflictToolLiveHandoff } from "./m5-conflict-live-handoff.mjs";
import { evaluateM6ConflictResolutionLiveHandoff } from "./m6-conflict-live-handoff.mjs";
import { resolveConflictActor, inspectConflictActorResolution } from "./conflict-actor-resolver.mjs";
import { applyExchangeToolScope } from "./core/m6-conflict-tool-scope.mjs";
import { m6ApplyPostResolutionState, m6AdvanceAfterActionState, m6ApplyManeuverState, m6FinishConflictState } from "./core/m6-conflict-runtime.mjs";
import { evaluateM6ConflictStateLiveHandoff } from "./m6-conflict-state-handoff.mjs";
import { createTeamworkSession, teamworkEntries, finishTeamworkSession } from "./teamwork.mjs";
import { getActiveM10BGearInventoryConflictPolicy, familyConflictActionSkills, familyConflictDispositionPlan, familyWeaponActionPlan } from "./m10b-gear-inventory-conflict.mjs";
import { getActiveM10BSessionCirclesProgressionPolicy, familyEnmityDispositionPlan } from "./m10b-session-circles-progression.mjs";
import { buildM8RelationshipSheetView } from "./m8-social-network-service.mjs";
import { activeConflictParticipants, dispositionAllocationPending, validateDispositionAllocation, captureConflictView, restoreConflictView, createTemporaryOpposition, collapseConflictHelp } from "./conflict-polish.mjs";
import { beginRollChat, claimActorRoll, releaseActorRoll, spendRollResource } from "./roll-chat.mjs";

const SYSTEM_ID = "realm-guard";
const PUBLIC_SETTING = "conflictState";
const PRIVATE_SETTING = "conflictPrivateState";
const SOCKET_CHANNEL = "system.realm-guard";
const WINDOW_ID = "rg-conflict-window";
const ACTIONS = ["attack", "defend", "feint", "maneuver"];
const ACTION_LABELS = { attack: "Attack", defend: "Defend", feint: "Feint", maneuver: "Maneuver" };
const ACTION_ICONS = {
  attack: "fa-solid fa-khanda",
  defend: "fa-solid fa-shield-halved",
  feint: "fa-solid fa-masks-theater",
  maneuver: "fa-solid fa-route"
};

const ACTION_GUIDE = {
  attack: {
    summary: "Direct pressure against the opponent's goal.",
    good: "Best for reducing enemy Disposition.",
    drawback: "Defend and Maneuver can oppose it."
  },
  defend: {
    summary: "Protect your position and recover lost ground.",
    good: "Best for preserving or restoring Disposition.",
    drawback: "Feint bypasses Defend."
  },
  feint: {
    summary: "Trick or misdirect the opposition.",
    good: "Best for exploiting an opponent who Defends.",
    drawback: "Attack trumps Feint."
  },
  maneuver: {
    summary: "Create a tactical opening instead of pressing directly.",
    good: "Best for Impede, Gain Position or Disarm effects.",
    drawback: "Often contests Attack or Defend before it pays off."
  }
};

export const CONFLICT_TYPES = {
  argument: { label: "Argument", disposition: { skills: ["Persuader"], base: "will" } },
  chase: { label: "Chase", disposition: { skills: ["Scout"], base: "health" } },
  fight: { label: "Fight", disposition: { skills: ["Fighter"], base: "health" } },
  fightCreature: { label: "Fight Creature", disposition: { skills: ["Hunter"], base: "health" } },
  journey: { label: "Journey", disposition: { skills: ["Pathfinder"], base: "health" } },
  negotiation: { label: "Negotiation", disposition: { skills: ["Haggler"], base: "will" } },
  speech: { label: "Speech", disposition: { skills: ["Orator"], base: "will" } },
  war: { label: "War", disposition: { skills: ["Militarist", "Lore Master"], base: "will" } },
  other: { label: "Other", disposition: { skills: [], base: "health" } }
};

// Realm Guard v1.6 takes precedence. Journey/War entries explicitly inherit the
// Mouse Guard descriptions for the cells where Realm Guard says "See MG".
export const CONFLICT_ACTION_SKILLS = {
  argument: {
    attack: ["Persuader"], defend: ["Persuader"],
    feint: ["Persuader", "Manipulator"], maneuver: ["Persuader", "Manipulator"]
  },
  chase: { attack: ["Scout"], defend: ["Pathfinder"], feint: ["Pathfinder"], maneuver: ["Scout"] },
  fight: { attack: ["Fighter"], defend: ["Fighter"], feint: ["Fighter"], maneuver: ["Fighter"] },
  fightCreature: {
    attack: ["Hunter", "Fighter"], defend: ["Hunter", "Animal Handler"],
    feint: ["Hunter"], maneuver: ["Animal Handler", "Lore Master"]
  },
  negotiation: { attack: ["Haggler"], defend: ["Haggler"], feint: ["Manipulator"], maneuver: ["Manipulator"] },
  journey: {
    attack: ["Pathfinder"], defend: ["Survivalist", "Weather Watcher"],
    feint: ["Pathfinder"], maneuver: ["Survivalist", "Weather Watcher"]
  },
  speech: { attack: ["Orator"], defend: ["Orator"], feint: ["Orator", "Manipulator"], maneuver: ["Orator", "Manipulator"] },
  war: {
    attack: ["Militarist", "Lore Master"], defend: ["Militarist", "Orator", "Administrator"],
    feint: ["Militarist", "Administrator"], maneuver: ["Militarist", "Lore Master"]
  },
  other: { attack: ["*"], defend: ["*"], feint: ["*"], maneuver: ["*"] }
};

export const ACTION_INTERACTION = {
  attack: { attack: "independent", defend: "versus", feint: "independent", maneuver: "versus" },
  defend: { attack: "versus", defend: "independent", feint: "trumped", maneuver: "versus" },
  feint: { attack: "trumped", defend: "independent", feint: "versus", maneuver: "independent" },
  maneuver: { attack: "versus", defend: "versus", feint: "independent", maneuver: "independent" }
};

const draftPlans = new Map();
const weaponDrafts = new Map();
const lockedPlanCache = new Map();
const CONFLICT_WEAPON_NAMES = new Set(["axe", "bow", "halberd", "whip", "hook and line", "knife", "shield", "sling", "spear", "staff", "sword"]);
const PHYSICAL_BEGINNER_SKILLS = new Set(["armorer","animal handler","boatcrafter","brewer","carpenter","fighter","glazier","harvester","hunter","laborer","miller","potter","rider","scout","smith","stonemason","survivalist"]);
const MENTAL_BEGINNER_SKILLS = new Set(["administrator","alchemist","apiarist","archivist","baker","cartographer","cook","manipulator","manipulater","haggler","healer","herdsman","instructor","lore master","militarist","orator","pathfinder","persuader","scientist","weather watcher","weaver"]);
let dismissedConflictId = null;
let dragOffset = null;
let conflictWriteQueue = Promise.resolve();
function serializeConflictWrite(callback) {
  const operation = conflictWriteQueue.then(callback);
  conflictWriteQueue = operation.catch(() => {});
  return operation;
}

function esc(value) { return foundry.utils.escapeHTML(String(value ?? "")); }
function clone(value) { return foundry.utils.deepClone(value); }
function actionLabel(action) { return ACTION_LABELS[action] ?? action; }
function gmParticipants(state) { return state.gm?.participantIds ?? [state.gm?.actorId].filter(Boolean); }
function conflictSideNames(state,side){
  const ids=side==='gm'?gmParticipants(state):state.ranger?.participantIds??[];
  const temporary=[...(state.gm?.temporaryOpponents??[]),state.gm?.temporaryOpposition].filter(Boolean);
  return [...new Set(ids)].map(id=>temporary.find(row=>row.id===id)?.name??resolveConflictActor(id)?.name).filter(Boolean).join(', ')||(side==='gm'?'Opposition':'Rangers');
}
function conflictWinnerName(state){
  const winner=state.outcome?.winner;
  return winner==='gm'||winner==='ranger'?conflictSideNames(state,winner):`Tie · ${conflictSideNames(state,'gm')} / ${conflictSideNames(state,'ranger')}`;
}
function gmActingId(state) { return currentPair(state)?.gmActorId ?? state.gm.actorId; }
function actorById(id) {
  const state = currentState();
  const temporary = state?.gm?.temporaryOpponents?.find(row => row.id === id) ?? state?.gm?.temporaryOpposition;
  if (temporary?.id !== id) return resolveConflictActor(id);
  const actor = createTemporaryOpposition(temporary);
  Object.setPrototypeOf(actor, RealmGuardActor.prototype);
  actor.getFlag = (_namespace, key) => temporary[key];
  actor.setFlag = async (_namespace, key, value) => {
    if (!game.user?.isGM) throw new Error("Only the GM may edit temporary opposition.");
    const next = clone(currentState());
    const target = next.gm.temporaryOpponents?.find(row => row.id === id) ?? next.gm.temporaryOpposition;
    target[key] = value;
    if (next.gm.temporaryOpposition?.id === id) next.gm.temporaryOpposition[key] = value;
    await setPublicState(next);
  };
  return actor;
}
function activeConflictPolicy() {
  try { return getActiveM10BGearInventoryConflictPolicy(); }
  catch (_error) {
    return Object.freeze({
      profileId: "realm-guard-legacy-mixed",
      familySemantics: false,
      inventory: Object.freeze({ placementAuthority: true }),
      conflict: Object.freeze({ unarmedDefaultDice: -1 }),
      presentation: Object.freeze({ ratedWises: false, mg1eTraitSemantics: false, showTalents: true, showTokensOfPower: true })
    });
  }
}
function isFamilyConflictProfile() { return activeConflictPolicy().familySemantics === true; }
function profileUnarmedDice() { return Number(activeConflictPolicy().conflict?.unarmedDefaultDice ?? -1); }

function currentState() {
  try {
    const raw = game.settings.get(SYSTEM_ID, PUBLIC_SETTING);
    return raw ? JSON.parse(raw) : null;
  } catch (_err) { return null; }
}
function privateState() {
  try {
    const raw = game.settings.get(SYSTEM_ID, PRIVATE_SETTING);
    return raw ? JSON.parse(raw) : {};
  } catch (_err) { return {}; }
}
async function setPrivateState(value) {
  await game.settings.set(SYSTEM_ID, PRIVATE_SETTING, JSON.stringify(value ?? {}));
}
async function setPublicState(value, { checkpoint = true } = {}) {
  if (!game.user?.isGM) throw new Error("Realm Guard: only the GM may write Conflict state.");
  if(value)value.stateRevision=Number(currentState()?.stateRevision??0)+1;
  if (checkpoint) await recordConflictCheckpoint(value);
  else if (checkpointState?.id === value.id) checkpointState = clone(value);
  if(value)value.stepRevision=Number(privateState().stepHistory?.length??0);
  await game.settings.set(SYSTEM_ID, PUBLIC_SETTING, value ? JSON.stringify(value) : "");
}
function isActive(state) { return Boolean(state?.active && state?.id); }
function canBackConflict(state,user=game.user){return Boolean(user?.isGM||[...(state?.ranger?.participantIds??[]),...gmParticipants(state??{})].some(id=>game.actors.get(id)?.testUserPermission(user,CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)));}
function isParticipantOwner(state) {
  if (!state || game.user?.isGM) return Boolean(game.user?.isGM);
  return (state.ranger?.participantIds ?? []).some(id => actorById(id)?.isOwner);
}
function canCaptainControl(state) {
  if (game.user?.isGM) return true;
  return Boolean(actorById(state?.ranger?.captainId)?.isOwner);
}
function canControlSide(state,side,user=game.user){if(side==="ranger")return Boolean(user?.isGM||actorById(state.ranger.captainId)?.testUserPermission(user,CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));if(!state.gm.captainId)return Boolean(user?.isGM);return Boolean(actorById(state.gm.captainId)?.testUserPermission(user,CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));}
function canPlanSide(state,side){if(side==="gm"&&state.gm.captainId)return !game.user?.isGM&&canControlSide(state,side);return side==="gm"?Boolean(game.user?.isGM):!game.user?.isGM&&canCaptainControl(state);}
function canSideRoll(state, side) {
  if (dispositionAllocationPending(state)) return false;
  if (side === "gm") return activeConflictParticipants(state, "gm").includes(gmActingId(state))
    && Boolean(game.user?.isGM || state.gm.captainId && actorById(gmActingId(state))?.isOwner);
  const pair = state?.revealed?.find(r => Number(r.index) === Number(state.currentIndex));
  const actor = actorById(pair?.rangerActorId);
  if (!activeConflictParticipants(state).includes(pair?.rangerActorId)) return false;
  return Boolean(game.user?.isGM || actor?.isOwner);
}
function stageLabel(stage) {
  return ({
    allocation: "Distribute team Disposition", equipment: "Equipment", goals: "Goals & Stakes", disposition: "Starting Disposition", gmPlan: "GM Planning", rangerPlan: "Ranger Planning",
    ready: "Actions Locked", action: "Resolve Action", maneuver: "Maneuver Choice",
    compromise: "Compromise", complete: "Complete"
  })[stage] ?? String(stage ?? "Conflict");
}
function conflictTypeLabel(type) { return CONFLICT_TYPES[type]?.label ?? type; }
function conditionActive(actor, name) {
  const n = String(name).trim().toLowerCase();
  return actor?.items?.some(i => i.type === "condition" && i.system.active && String(i.name).trim().toLowerCase() === n);
}
function findRole(actor, names = []) {
  const wanted = names.map(n => String(n).toLowerCase());
  return actor?.items?.filter(i => i.type === "role" && isAvailableSkill(i.name) && wanted.includes(String(i.name).toLowerCase()))
    .sort((a, b) => Number(b.system.rating ?? 0) - Number(a.system.rating ?? 0))[0] ?? null;
}
function allTrainedRoles(actor) {
  return actor?.items?.filter(i => i.type === "role" && isAvailableSkill(i.name) && Number(i.system.rating ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name)) ?? [];
}

function dedupeRoleChoices(choices = []) {
  const byName = new Map();
  for (const choice of choices) {
    const key = String(choice?.name ?? "").trim().toLowerCase();
    if (!key) continue;
    const current = byName.get(key);
    if (!current || Number(choice.rating ?? 0) > Number(current.rating ?? 0)) byName.set(key, choice);
  }
  return [...byName.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
function beginnerAbilityKey(actor, source, fallback = "will") {
  const item = source?.id && source.id !== "@nature" ? actor?.items?.get?.(source.id) : null;
  const stored = String(item?.system?.beginnerAbility ?? source?.beginnerAbility ?? "").toLowerCase();
  if (["will", "health"].includes(stored)) return stored;
  const name = String(source?.name ?? item?.name ?? "").trim().toLowerCase();
  if (PHYSICAL_BEGINNER_SKILLS.has(name)) return "health";
  if (MENTAL_BEGINNER_SKILLS.has(name)) return "will";
  return ["will", "health"].includes(String(fallback).toLowerCase()) ? String(fallback).toLowerCase() : "will";
}
function activeDispositionPenaltyNames(actors = [], baseKey = "health") {
  const penalties = new Set();
  for (const actor of actors.filter(Boolean)) {
    if (conditionActive(actor, "Tired")) penalties.add("Tired");
    if (conditionActive(actor, "Hungry & Thirsty")) penalties.add("Hungry & Thirsty");
    if (String(baseKey) === "will" && conditionActive(actor, "Angry")) penalties.add("Angry");
  }
  return [...penalties];
}
function enmityDispositionBonus(state, side) {
  if (side !== "gm" || !["argument","speech"].includes(String(state?.type ?? ""))) return { successes: 0, rangerIds: [] };
  const opponent = actorById(state?.gm?.actorId);
  if (!opponent) return { successes: 0, rangerIds: [] };
  const opponentUuid = String(opponent.uuid ?? (opponent.id ? `Actor.${opponent.id}` : ""));
  const policy = getActiveM10BSessionCirclesProgressionPolicy();
  if (!policy.circles.enmityClause) return { successes: 0, rangerIds: [] };

  const matched = [];
  for (const rangerId of state?.ranger?.participantIds ?? []) {
    const ranger = actorById(rangerId);
    if (!ranger) continue;
    const view = buildM8RelationshipSheetView(ranger);
    const hostileEnemy = (view.relationships ?? []).some(relationship => {
      const linkedUuid = String(relationship?.person?.actorLink?.uuid ?? "");
      if (!linkedUuid || linkedUuid !== opponentUuid) return false;
      const plan = familyEnmityDispositionPlan({
        relationshipRole: relationship?.role,
        relationshipStatus: relationship?.status,
        conflictType: state.type,
        againstRelationshipOwner: true
      }, policy);
      return plan.active && Number(plan.dispositionSuccess ?? 0) > 0;
    });
    if (hostileEnemy) matched.push(String(ranger.id));
  }
  return { successes: matched.length ? Number(policy.circles.enmityArgumentSpeechDispositionSuccess ?? 3) : 0, rangerIds: matched };
}

function dispositionPenaltyForSide(state, side, baseKey) {
  const actors = side === "ranger"
    ? (state.ranger?.participantIds ?? []).map(actorById)
    : [actorById(state.gm?.actorId)];
  const names = activeDispositionPenaltyNames(actors, baseKey);
  return { value: names.length, names };
}
function equippedGear(actor) {
  return actor?.items?.filter(i => i.type === "gear" && ["hand", "worn", "belt", "pocket", "slot"].includes(String(i.system.inventory?.mode ?? ""))) ?? [];
}
function normalizedGearName(item) { return String(item?.name ?? "").trim().toLowerCase(); }
function heldConflictWeapons(actor, state, side) {
  const disabled = new Set(state?.effects?.[side]?.disabledGearIds ?? []);
  return actor?.items?.filter(i =>
    i.type === "gear"
    && (!activeConflictPolicy().inventory.placementAuthority || String(i.system.inventory?.mode ?? "") === "hand")
    && !disabled.has(i.id)
    && CONFLICT_WEAPON_NAMES.has(normalizedGearName(i))
  ) ?? [];
}
function savedConflictTools(actor, state) {
  const raw = actor?.getFlag?.(SYSTEM_ID, "conflictTools");
  return (Array.isArray(raw) ? raw : []).filter(tool => {
    if (!tool || !tool.id || !tool.name) return false;
    if (tool.temporaryConflictId && tool.temporaryConflictId !== state?.id) return false;
    const types = Array.isArray(tool.conflictTypes) ? tool.conflictTypes : [tool.conflictType || "*"];
    return types.includes("*") || types.includes(state?.type);
  });
}
function availableConflictWeapons(actor, state, side) {
  const disabledTools = new Set(state.effects?.[side]?.disabledGearIds ?? []);
  const tools = savedConflictTools(actor, state).filter(tool => !disabledTools.has(tool.id) && !disabledTools.has(`tool:${tool.id}`) && !disabledTools.has(`${actor.id}:tool:${tool.id}`)).map(tool => ({ id: `tool:${tool.id}`, name: tool.name, kind: "tool", tool }));
  // Physical held weapons belong to Fight-style conflicts only. Other conflicts use
  // their own Conflict Weapons/Tools (saved or improvised) instead of leaking swords into every list.
  const disabled = new Set(state.effects?.[side]?.disabledGearIds ?? []);
  const gear = (actor?.items ?? []).filter(item => item.type === "gear" && !disabled.has(item.id) && !disabled.has(`gear:${item.id}`) && !disabled.has(`${actor.id}:gear:${item.id}`)).map(item => ({ id: `gear:${item.id}`, name: item.name, kind: "gear", item }));
  return [...tools, ...gear].sort((a,b) => a.name.localeCompare(b.name));
}
function selectedConflictWeapon(actor, state, side, explicitWeaponId = null) {
  const weapons = availableConflictWeapons(actor, state, side);
  const explicit = explicitWeaponId !== null && explicitWeaponId !== undefined;
  const selectedId = explicit ? String(explicitWeaponId || "") : String(state?.weaponIds?.[actor?.id] ?? "");
  return weapons.find(i => i.id === selectedId) ?? null;
}
function weaponDraftFor(actor, state, side) {
  if (!actor) return "";
  const all = weaponDrafts.get(state.id) ?? {};
  const weapons = availableConflictWeapons(actor, state, side);
  const requested = state?.stage === "equipment"
    ? state.equipmentDrafts?.[actor.id] ?? state.weaponIds?.[actor.id] ?? ""
    : all[actor.id] ?? state?.weaponIds?.[actor.id] ?? "";
  if (weapons.some(w => w.id === requested)) return requested;
  return "";
}
function setWeaponDraft(state, actorId, weaponId) {
  const all = { ...(weaponDrafts.get(state.id) ?? {}) };
  all[actorId] = weaponId || "";
  weaponDrafts.set(state.id, all);
}
function validateWeaponId(actor, state, side, weaponId) {
  if (!weaponId) return "";
  return availableConflictWeapons(actor, state, side).some(w => w.id === weaponId) ? weaponId : "";
}
async function saveConflictTool(actor, tool) {
  const current = actor?.getFlag?.(SYSTEM_ID, "conflictTools");
  const tools = Array.isArray(current) ? clone(current) : [];
  const idx = tools.findIndex(existing => existing.id === tool.id);
  if (idx >= 0) tools[idx] = tool; else tools.push(tool);
  await actor.setFlag(SYSTEM_ID, "conflictTools", tools);
  return tool;
}
async function cleanupTemporaryConflictTools(state) {
  if (!game.user?.isGM || !state?.id) return;
  const ids = [...new Set([...gmParticipants(state), ...(state.ranger?.participantIds ?? [])].filter(Boolean))];
  for (const id of ids) {
    const actor = actorById(id); if (!actor) continue;
    const current = actor.getFlag?.(SYSTEM_ID, "conflictTools");
    if (!Array.isArray(current)) continue;
    const kept = current.filter(tool => tool?.temporaryConflictId !== state.id);
    if (kept.length !== current.length) await actor.setFlag(SYSTEM_ID, "conflictTools", kept);
  }
}
async function openCustomConflictTool(actor, state, side) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) return ui.notifications.warn("Realm Guard: You may only create Conflict Weapons/Tools on Actors you own.");
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Realm Guard · Custom Conflict Weapon / Tool · ${actor.name}`, resizable: true }, modal: false, rejectClose: false,
    content: `<div class="rg-conflict-tool-editor" data-temporary-opponent="${Boolean(actor.temporaryOpposition)}"><h3>Custom Conflict Weapon / Tool</h3><p>Create an improvised tool for this conflict, or save it permanently on the Actor.</p><label>Inventory item (optional)<select name="inventoryId"><option value="">Custom concept / no inventory item</option>${(actor.items ?? []).filter(item => item.type === "gear").map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join("")}</select></label><label>Name <input name="name" placeholder="Evidence, travel boots, superior position…"></label><label>Applies to action <select name="action"><option value="any">Any action</option>${ACTIONS.map(action => `<option value="${action}">${actionLabel(action)}</option>`).join("")}</select></label><label>Effect <select name="effect"><option value="dice">Dice modifier (+D / −D)</option><option value="success">Success modifier (+s / −s)</option><option value="none">Special / text only</option></select></label><label>Value <input type="number" name="value" min="-6" max="6" value="1"></label><label>Requirement <input name="requirement" placeholder="You must have evidence / proper equipment / roleplay…"></label><label>Special <textarea name="special" rows="3" placeholder="Optional precedence, expend-on-use or other table note"></textarea></label><label class="rg-conflict-inline-choice"><input type="checkbox" name="permanent"> Save permanently on ${esc(actor.name)}</label><small>Temporary tools are automatically removed when this Conflict ends or is aborted.</small></div>`,
    buttons: [{ action: "save", label: "Create Tool", icon: "fa-solid fa-plus", default: true, callback: (_e,b) => ({ name: String(b.form?.elements?.name?.value ?? "").trim() || actor.items.get(b.form?.elements?.inventoryId?.value)?.name || "", inventoryId: b.form?.elements?.inventoryId?.value || null, action: String(b.form?.elements?.action?.value ?? "any"), effect: String(b.form?.elements?.effect?.value ?? "none"), value: Number(b.form?.elements?.value?.value ?? 0), requirement: String(b.form?.elements?.requirement?.value ?? "").trim(), special: String(b.form?.elements?.special?.value ?? "").trim(), permanent: Boolean(b.form?.elements?.permanent?.checked) }) }, { action: "cancel", label: "Cancel", callback: () => null }]
  });
  if (!result) return null;
  if (!result.name) return ui.notifications.warn("Realm Guard: Give the Conflict Weapon / Tool a name.");
  const tool = { id: foundry.utils.randomID(), name: result.name, inventoryId: result.inventoryId || null, conflictTypes: [state.type], action: ACTIONS.includes(result.action) ? result.action : "any", effect: ["dice","success","none"].includes(result.effect) ? result.effect : "none", value: Math.max(-6, Math.min(6, Number(result.value ?? 0))), requirement: result.requirement, special: result.special, createdAt: Date.now(), temporaryConflictId: !actor.temporaryOpposition && result.permanent ? "" : state.id };
  await saveConflictTool(actor, tool);
  const id = `tool:${tool.id}`;
  if (state.stage !== "equipment") setWeaponDraft(state, actor.id, id);
  ui.notifications.info(`Realm Guard: ${tool.name} ${result.permanent ? "saved to" : "created for"} ${actor.name}.`);
  return id;
}

function enabledGear(actor, state, side) {
  const disabled = new Set(state?.effects?.[side]?.disabledGearIds ?? []);
  return equippedGear(actor).filter(item => !disabled.has(item.id));
}
function hasGearNamed(actor, state, side, names) {
  const wanted = new Set(names.map(n => String(n).toLowerCase()));
  return enabledGear(actor, state, side).some(i => wanted.has(normalizedGearName(i)));
}

export function interactionMode(ownAction, opponentAction, { ownMissile = false, opponentMissile = false } = {}) {
  if (ownAction === "attack" && opponentAction === "attack" && (ownMissile || opponentMissile)) return "versus";
  return ACTION_INTERACTION?.[ownAction]?.[opponentAction] ?? "independent";
}

export function validateRangerSequence(plan, participantIds, historicalCounts = {}, lastActorId = null) {
  if (!legacyMixedPolishEnabled()) return baselineSequence(plan, participantIds, historicalCounts, lastActorId);
  if (!Array.isArray(plan) || plan.length !== 3) return { ok: false, reason: "Choose exactly three Ranger actions." };
  const team = [...new Set(participantIds ?? [])];
  if (!team.length) return { ok: false, reason: "The conflict needs at least one Ranger." };
  const counts = Object.fromEntries(team.map(id => [id, Math.max(0, Number(historicalCounts?.[id] ?? 0))]));
  let previous = lastActorId || null;
  for (let index = 0; index < plan.length; index += 1) {
    const actorId = plan[index]?.actorId;
    if (!team.includes(actorId)) return { ok: false, reason: `Action ${index + 1} must be assigned to a participating Ranger.` };
    if (team.length > 1 && actorId === previous) return { ok: false, reason: "A Ranger cannot take two actions in a row." };
    const currentCount = counts[actorId] ?? 0;
    counts[actorId] = currentCount + 1;
    previous = actorId;
  }
  return { ok: true, counts, lastActorId: previous };
}

export function compromiseGrade(start, current) {
  const s = Math.max(0, Number(start ?? 0));
  const c = Math.max(0, Number(current ?? 0));
  if (!s || c >= s) return "none";
  const lost = s - c;
  if (lost * 2 < s) return "minor";
  if (lost * 2 === s) return "compromise";
  return "major";
}

function makeSideState() {
  return {
    disposition: { start: 0, current: 0, rolled: false, roll: null, method: "calculated" },
    nextDice: 0,
    disabledGearIds: [],
    swordAction: ""
  };
}

function canAllocateDisposition(state, user = game.user, side = "ranger") {
  if (side === "gm") return Boolean(user?.isGM);
  return Boolean(user?.isGM || state.ranger.participantIds.some(id => actorById(id)?.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)));
}
function individualDispositionHtml(state, side = "ranger") {
  const team = state[side];
  const ids = team.participantIds ?? [];
  if (ids.length < 2) return "";
  const allocation = team.individualDisposition;
  const label = side === "gm" ? "Opposition" : "Player";
  const rows = allocation
    ? ids.map(id => {
      const row = allocation[id];
      return `<span class="${row?.current ? "" : "is-out"}">${esc(actorById(id)?.name ?? id)}: <b>${row?.current ?? 0}/${row?.start ?? 0}</b>${row?.current ? "" : " · OUT"}</span>`;
    }).join("")
    : "<span>Divide the shared points between the participants.</span>";
  const canEdit = canAllocateDisposition(state, game.user, side) && !allocation && team.disposition.rolled
    && state.stage !== "complete" && !state.rolls?.gm && !state.rolls?.ranger;
  return `<section class="rg-individual-disposition"><b>${label} team Disposition</b>${rows}${dispositionAllocationPending(state, side) ? "<strong>Distribute the team points before continuing.</strong>" : ""}${canEdit ? `<button type="button" data-conflict-action="allocate-disposition" data-side="${side}">Distribute / adjust team points</button>` : ""}</section>`;
}
async function editIndividualDisposition(state, side = "ranger") {
  const team = state[side];
  const ids = team.participantIds ?? [];
  const total = team.disposition;
  if (team.individualDisposition || !canAllocateDisposition(state, game.user, side) || ids.length < 2 || !total.rolled || state.rolls?.gm || state.rolls?.ranger) return;
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: side === "gm" ? "Distribute Opposition Disposition" : "Distribute the player's team Disposition", resizable: true },
    position: { width: 560 }, modal: false, rejectClose: false,
    content: `<div class="rg-disposition-allocation"><p>Divide the team's ${total.current} points between the participants.</p>${ids.map(id => `<fieldset><legend>${esc(actorById(id)?.name ?? id)}</legend><label>Points<input name="current_${id}" type="number" min="0" step="1" value="0"></label></fieldset>`).join("")}<p data-allocation-total role="status"></p></div>`,
    render: (_event, dialog) => {
      const root = dialog.element?.querySelector(".rg-disposition-allocation");
      if (!root) return;
      const update = () => {
        const assigned = [...root.querySelectorAll('[name^="current_"]')].reduce((n, input) => n + Number(input.value || 0), 0);
        root.querySelector("[data-allocation-total]").textContent = `Assigned ${assigned} / ${total.current} points`;
      };
      root.addEventListener("input", update);
      update();
    },
    buttons: [
      { action: "save", label: "Apply Distribution", default: true, callback: (_event, button) => Object.fromEntries(ids.map(id => {
        const current = Number(button.form.elements[`current_${id}`].value);
        return [id, { start: current, current }];
      })) },
      { action: "cancel", label: "Cancel", callback: () => null }
    ]
  });
  if (!result) return;
  if (!validateDispositionAllocation(state, result, side)) return ui.notifications.warn("The whole, non-negative point values must match the team total.");
  const payload = { side, allocation: result, start: total.start, current: total.current, exchange: state.exchange, revision: Number(state.allocationRevision ?? 0) };
  if (isPrimaryConflictGm()) return applyDispositionAllocation(payload, state, game.user);
  game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: "submitAllocation", conflictId: state.id, senderId: game.user.id, payload });
}
async function applyDispositionAllocation(payload,state,sender) {
  return serializeConflictWrite(async()=>{
    const side = payload?.side ?? "ranger";
    if (!["ranger", "gm"].includes(side)) return;
    const latest = currentState();
    const team = latest?.[side];
    if (!game.user?.isGM || latest?.id !== state.id || !canAllocateDisposition(latest, sender, side) || latest.stage === "complete"
      || (team.participantIds?.length ?? 0) < 2 || latest.rolls?.gm || latest.rolls?.ranger) return;
    if(team.individualDisposition && latest.stage!=="allocation") return;
    const total=team.disposition;
    if(!total.rolled||payload.start!==total.start||payload.current!==total.current||payload.exchange!==latest.exchange||payload.revision!==Number(latest.allocationRevision??0)||!validateDispositionAllocation(latest,payload.allocation,side))return ui.notifications.warn("Conflict points changed. Open the distribution again.");
    const next=clone(latest);next[side].individualDisposition=payload.allocation;next.allocationRevision=Number(next.allocationRevision??0)+1;
    if(next.stage==="allocation")next.stage=afterDispositionStage(next);
    next.log.push(`${side === "gm" ? "Opposition" : "Player team"} distributed its shared Disposition.`);await setPublicState(next);
  });
}
function afterDispositionStage(state) {
  return dispositionAllocationPending(state)?"allocation":state.equipmentRequired?"equipment":"gmPlan";
}

function skillOverrideHtml(state) {
  if (!game.user?.isGM || state.stage !== "action") return "";
  return `<div class="rg-conflict-controls">${["gm", "ranger"].filter(side => !state.rolls?.[side]).map(side => `<button data-conflict-action="skill-override" data-side="${side}">GM Skill exception · ${side === "gm" ? "Opposition" : "Ranger"}</button>`).join("")}${!state.rolls?.ranger && !activeConflictParticipants(state).includes(currentPair(state)?.rangerActorId) ? '<button data-conflict-action="reassign-ranger">Reassign exhausted Ranger</button>' : ""}</div>`;
}

function conflictCorrectionHtml(state) {
  if (!game.user?.isGM) return "";
  if (state.stage === "action" && state.reopenedForCorrection) return '<div class="rg-conflict-controls"><button data-conflict-action="correct-roll" data-side="gm">Correct Opposition successes</button><button data-conflict-action="correct-roll" data-side="ranger">Correct Ranger successes</button><button data-conflict-action="resolve-correction">Resolve corrected action</button></div>';
  if (["compromise", "complete"].includes(state.stage)) return '<div class="rg-conflict-controls"><button data-conflict-action="undo-resolution">Undo previous step</button><small>Back restores the previous step, including its recorded character changes.</small></div>';
  return "";
}

async function undoConflictResolution(state) {
  return undoConflictStep(state);
}
async function correctConflictRoll(side, state) {
  if (!canReviewConflictRoll(state, side)) return;
  const original = state.rolls?.[side];
  if (!original) {
    const successes = await foundry.applications.api.DialogV2.wait({
      window: { title: "Record table roll", resizable: true }, modal: false, rejectClose: false,
      content: '<label>Successes<input name="successes" type="number" step="1" min="0" value="0"></label><p>Enter the successes from a roll made at the table. No resource costs or Learning will be recorded for this entry.</p>',
      buttons: [
        { action: "save", label: "Record Successes", callback: (_event, button) => button.form.elements.successes.valueAsNumber },
        { action: "cancel", label: "Cancel", callback: () => null }
      ]
    });
    if (!Number.isInteger(successes) || successes < 0) return;
    const pair = currentPair(state);
    const actorId = side === "gm" ? gmActingId(state) : pair.rangerActorId;
    const action = side === "gm" ? pair.gmAction : pair.rangerAction;
    const weaponId = side === "gm" ? pair.gmWeaponId : pair.rangerWeaponId;
    const gear = gearActionModifiers(actorById(actorId), action, state, side, weaponId);
    return gmApplyActionRoll({ side, exchange: state.exchange, actionIndex: state.currentIndex, roll: {
      actorId, successes, faces: [], skillName: "Table roll", manualEntry: true,
      conditionalSuccess: Number(gear.conditionalSuccess ?? 0), successPenalty: Number(gear.successPenalty ?? 0)
    } }, state);
  }
  const successes = await foundry.applications.api.DialogV2.wait({ window: { title: "GM correction · rolled successes", resizable: true }, content: `<label>Corrected successes<input name="successes" type="number" step="1" min="0" value="${Number(state.rolls[side].successes)}"></label><p>Original dice and resource spending are retained. This is a manual ruling, not a new roll.</p>`, modal: false, rejectClose: false, buttons: [{ action: "save", label: "Apply Correction", callback: (_e,b) => Number(b.form.elements.successes.value) }, { action: "cancel", label: "Cancel", callback: () => null }] });
  if (successes === null || !Number.isInteger(successes) || successes < 0) return;
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state.id || !canReviewConflictRoll(latest, side) || latest.currentIndex !== state.currentIndex || latest.exchange !== state.exchange
      || !latest.rolls?.[side] || latest.rolls[side].successes !== original.successes || latest.rolls[side].chatMessageId !== original.chatMessageId) return;
    const next = clone(latest); next.rolls[side].successes = successes; next.rolls[side].manualCorrection = true;
    next.log.push(`GM corrected ${side} successes to ${successes}.`); await setPublicState(next);
  });
}

function canReviewConflictRoll(state, side) {
  if (!game.user?.isGM || !state || state.stage !== "action" || !["gm", "ranger"].includes(side)) return false;
  const pair = currentPair(state);
  if (!pair || state.rolls?.[side]?.trumped || pair.tiePending) return false;
  return Boolean(state.reopenedForCorrection && state.rolls?.[side] || state.reviewActions && ownsConflictPlans(state) && canSideRoll(state, side));
}

function reviewActionHtml(state) {
  if (!state.reviewActions || state.stage !== "action" || !currentPair(state)) return "";
  const ready = state.rolls?.gm && state.rolls?.ranger;
  if ((!ready && !game.user?.isGM) || currentPair(state).tiePending || state.reopenedForCorrection) return "";
  if (!game.user?.isGM || !ownsConflictPlans(state)) return '<div class="rg-conflict-controls waiting">Waiting for the GM to confirm the action.</div>';
  const correctionButtons = ["gm", "ranger"].filter(side => canReviewConflictRoll(state, side)).map(side =>
    `<button type="button" data-conflict-action="correct-roll" data-side="${side}">${state.rolls?.[side] ? "Correct" : "Record table roll"} · ${side === "gm" ? "Opposition" : "Ranger"}</button>`
  ).join("");
  return `<div class="rg-conflict-controls">${correctionButtons}${ready ? '<button type="button" class="rg-conflict-primary" data-conflict-action="confirm-result">Confirm action result</button>' : ""}</div>`;
}

async function editConflictSkillOverride(side, state) {
  if (!game.user?.isGM || state.stage !== "action" || !["gm", "ranger"].includes(side) || state.rolls?.[side]) return;
  const actor = actorById(side === "gm" ? gmActingId(state) : currentPair(state)?.rangerActorId);
  if (!actor) return;
  const options = actor.items.filter(item => item.type === "role" && isAvailableSkill(item.name)).map(item => `<option value="${item.id}">${esc(item.name)} · ${Number(item.system.rating ?? 0)}D</option>`).join("");
  const selected = await foundry.applications.api.DialogV2.wait({ window: { title: "GM Skill Exception · current action", resizable: true }, content: `<p>Allow a Skill outside the normal conflict list for this action only. The normal rating and Beginner's Luck rules still apply.</p><label>Skill<select name="skillId"><option value="">Use profile defaults</option>${options}</select></label>`, modal: false, rejectClose: false,
    buttons: [{ action: "save", label: "Apply Exception", default: true, callback: (_e,b) => b.form.elements.skillId.value }, { action: "cancel", label: "Cancel", callback: () => null }]
  });
  if (selected === null) return;
  const latest = currentState();
  if (latest?.id !== state.id || latest.stage !== "action" || latest.currentIndex !== state.currentIndex || latest.exchange !== state.exchange || latest.rolls?.[side]) return;
  const next = clone(latest); next.skillOverrides ??= {}; next.skillOverrides[storyModifierKey(state, side)] = selected;
  next.log.push(`GM ${side} Skill exception: ${selected ? actor.items.get(selected)?.name : "profile defaults"}.`);
  await setPublicState(next);
}

async function reopenConflict(state) {
  if (!game.user?.isGM || state.stage !== "complete") return;
  if (currentState()?.id !== state.id || currentState()?.stage !== "complete") return;
  const saved = privateState();
  if (saved.conflictId !== state.id || !saved.reopenState) return ui.notifications.warn("Realm Guard: No completion checkpoint is available for this conflict.");
  const restored = clone(saved.reopenState);
  for (const [actorId, tools] of Object.entries(saved.reopenTools ?? {})) {
    const actor = actorById(actorId); if (!actor?.setFlag) continue;
    const current = actor.getFlag?.(SYSTEM_ID, "conflictTools") ?? [];
    await actor.setFlag(SYSTEM_ID, "conflictTools", [...current, ...tools.filter(tool => !current.some(existing => existing.id === tool.id))]);
  }
  restored.log.push("GM reopened the completed conflict. Previously spent resources and recorded tests are retained.");
  await setPublicState(restored);
  await conflictChat({ content: `<p><b>${esc(restored.name)} reopened by the GM.</b> The previous completion is superseded; outcome review is open again.</p>` });
}

async function reassignExhaustedRanger(state) {
  if (!game.user?.isGM || state.stage !== "action" || state.rolls?.ranger || state.rolls?.gm || dispositionAllocationPending(state)) return;
  const ids = activeConflictParticipants(state);
  const replacement = await foundry.applications.api.DialogV2.wait({ window: { title: "Assign active Ranger", resizable: true }, content: `<select name="actorId">${ids.map(id => `<option value="${id}">${esc(actorById(id)?.name ?? id)}</option>`).join("")}</select>`, modal: false, rejectClose: false, buttons: [{ action: "assign", label: "Assign", callback: (_e,b) => b.form.elements.actorId.value }, { action: "cancel", label: "Cancel", callback: () => null }] });
  const latest = currentState();
  if (!replacement || !ids.includes(replacement) || latest?.id !== state.id || latest.exchange !== state.exchange || latest.currentIndex !== state.currentIndex || latest.rolls?.ranger || latest.rolls?.gm) return;
  const next = clone(latest); const pair = currentPair(next);
  pair.rangerActorId = replacement; pair.rangerWeaponId = weaponDraftFor(actorById(replacement), next, "ranger");
  delete next.skillOverrides?.[storyModifierKey(next, "ranger")];
  await setPublicState(next);
}

async function startConflictDialog() {
  if (!game.user?.isGM) return;
  const existing = currentState();
  if (isActive(existing)) {
    dismissedConflictId = null;
    renderConflictWindow(existing, { force: true });
    return;
  }

  const result = await chooseConflictRoster(CONFLICT_TYPES);
  if (!result) return;
  // Old callers may still provide a single opponent; new setup always returns lists.
  const temporaryOpponents = result.temporaryOpponents ?? (result.opponentId === "@temporary" ? [{ id: foundry.utils.randomID(), name: result.temporaryName, rating: result.temporaryRating }] : []);
  const opponentIds = result.opponentIds ?? [temporaryOpponents[0]?.id ?? result.opponentId];
  if (!result.participantIds?.length || !opponentIds.length || opponentIds.some(id => !id || result.participantIds.includes(id) || !game.actors.get(id) && !temporaryOpponents.some(row => row.id === id))) return ui.notifications.warn("Select valid, distinct participants on both sides.");
  if (!result.participantIds.includes(result.captainId)) return ui.notifications.warn("Choose a participating captain.");
  if (temporaryOpponents.some(row => !row.name || !Number.isInteger(row.rating) || row.rating < 1 || row.rating > 30)) return ui.notifications.warn("Temporary opponent pools must be whole numbers from 1 to 30.");
  await game.settings.set(SYSTEM_ID, CONFLICT_ROSTER_KEY, { initialized: true, actorIds: result.participantIds });
  const id = foundry.utils.randomID();
  const temporaryOpposition = temporaryOpponents.find(row => row.id === opponentIds[0]) ?? null;
  const state = {
    id, active: true, name: result.name, type: result.type, stage: "goals", exchange: 1, currentIndex: 0, reviewActions: true,
    createdBy: game.user.id, createdAt: Date.now(), otherBaseKey: result.otherBaseKey || "health",
    ranger: { participantIds: result.participantIds, captainId: result.captainId, goal: "", goalReady: false, ...makeSideState() },
    gm: { captainId: result.oppositionCaptainId ?? null, actorId: opponentIds[0], participantIds: opponentIds, dispositionAllocationRequired: opponentIds.length > 1, temporaryOpponents, temporaryOpposition, goal: "", goalReady: false, ...makeSideState() },
    locks: { gm: false, ranger: false },
    revealed: [], rolls: { gm: null, ranger: null },
    effects: { ranger: { nextDice: 0, disabledGearIds: [], swordActions: {} }, gm: { nextDice: 0, disabledGearIds: [], swordActions: {} } },
    actionCounts: Object.fromEntries(result.participantIds.map(actorId => [actorId, 0])), lastRangerActorId: null,
    loreMasterActions: {}, weaponIds: {}, gmRollModifiers: {}, equipmentRequired: true, dispositionAllocationRequired: result.participantIds.length > 1, allocationRevision: 0, equipmentLocks: { gm: false, ranger: false },
    outcome: null, compromise: null, log: []
  };
  await setPrivateState({ conflictId: id, gmPlan: [], rangerPlan: [] });
  lockedPlanCache.set(id, { gmPlan: [], rangerPlan: [] });
  dismissedConflictId = null;
  await setPublicState(state);
  renderConflictWindow(state, { force: true });
}

function conflictCard(action, side, { small = false, faceDown = false, selected = false, index = null } = {}) {
  const cls = ["rg-conflict-card", "rg-illustrated-conflict-card", `rg-${side}-card`, small ? "small" : "", faceDown ? "face-down" : "", selected ? "selected" : ""].filter(Boolean).join(" ");
  const art = faceDown ? `${side}-back` : action;
  const label = faceDown ? `${side === "gm" ? "Opposition" : "Ranger"} card · face down` : actionLabel(action);
  return `<div class="${cls}" ${index !== null ? `data-slot-index="${index}"` : ""}><img src="systems/realm-guard/assets/ui/conflict-cards/${esc(art)}.jpg" alt="${esc(label)}"></div>`;
}

function dispositionBar(side, data) {
  const start = Math.max(0, Number(data?.start ?? 0));
  const current = Math.max(0, Number(data?.current ?? 0));
  const pct = start ? Math.max(0, Math.min(100, Math.round((current / start) * 100))) : 0;
  return `<div class="rg-disposition rg-disposition-${side}" ${game.user?.isGM ? `role="button" tabindex="0" data-edit-disposition="${side}" title="GM: correct Disposition"` : ""}><div class="rg-disposition-head"><b>${side === "gm" ? "GM / Opposition" : "Rangers"}</b><strong>${data?.rolled ? `${current} / ${start}` : "Not rolled"}</strong></div><div class="rg-disposition-track"><span style="width:${pct}%"></span></div></div>`;
}

function ownsConflictPlans(state) {
  const keeper = state.planKeeper;
  return !keeper || (keeper.userId === game.user?.id && keeper.clientId === dispositionClientId());
}
function storedConflictPlans(state) {
  const saved = privateState();
  const cached = lockedPlanCache.get(state.id);
  const matches = data => data?.conflictId === state.id && (data.exchange == null || data.exchange === state.exchange)
    && (data.planningRevision == null ? !state.planKeeper : data.planningRevision === Number(state.planningRevision ?? 0));
  if (matches(saved)) return saved;
  return matches(cached) ? cached : {};
}
async function saveConflictPlan(state, side, plan) {
  const key = side === "gm" ? "gmPlan" : "rangerPlan";
  const old = storedConflictPlans(state);
  const plans = { conflictId: state.id, exchange: state.exchange, planningRevision: Number(state.planningRevision ?? 0), gmPlan: old.gmPlan ?? [], rangerPlan: old.rangerPlan ?? [], [key]: plan };
  await setPrivateState({ ...privateState(), ...plans });
  lockedPlanCache.set(state.id, clone(plans));
}
function conflictPlanIntent(intent, state, payload = {}) {
  game.socket.emit(SOCKET_CHANNEL, {
    type: "conflict-intent", intent, conflictId: state.id, senderId: game.user.id,
    payload: { ...payload, exchange: state.exchange, revision: Number(state.planningRevision ?? 0), actionIndex: state.currentIndex }
  });
}
function planFor(side, state) {
  const stored = draftPlans.get(state.id);
  const draft = stored?.exchange === Number(state.exchange) && stored?.revision === Number(state.planningRevision ?? 0) ? stored[side] : null;
  if (Array.isArray(draft) && draft.length) return draft;
  const privateData = game.user?.isGM && ownsConflictPlans(state) ? storedConflictPlans(state) : {};
  if (game.user?.isGM) return side === "gm" ? (privateData.gmPlan ?? []) : (privateData.rangerPlan ?? []);
  return [];
}
function setDraft(side, state, plan) {
  const d = draftPlans.get(state.id) ?? { gm: [], ranger: [] };
  d[side] = plan; d.exchange = Number(state.exchange); d.revision = Number(state.planningRevision ?? 0);
  draftPlans.set(state.id, d);
}
function conflictUnarmedLabel() {
  return "Choose equipment…";
}
function previousConflictUnarmedLabel() {
  return profileUnarmedDice() === 0 ? "Unarmed / no tool" : `Unarmed · ${profileUnarmedDice()}D`;
}
function conflictUnarmedRuleText() {
  return profileUnarmedDice() === 0
    ? "MG1E-family: no universal unarmed / no-tool penalty."
    : `No valid tool = Unarmed ${profileUnarmedDice()}D.`;
}
function conflictUnarmedWarningText() { return "Choose a participant to use their declared equipment."; }

function planWeaponName(actor, state, side, weaponId) {
  if (!actor) return conflictUnarmedLabel();
  return selectedConflictWeapon(actor, state, side, weaponId)?.name ?? conflictUnarmedLabel();
}
function planWeaponSummary(actor, state, side) {
  const selectedId = weaponDraftFor(actor, state, side);
  const name = planWeaponName(actor, state, side, selectedId);
  return `<div class="rg-plan-weapon rg-plan-weapon-locked" data-rg-help="This Actor's Conflict Weapon / Tool is declared once for the entire three-Action Exchange. Change it in the Exchange Weapon / Tool section before locking the cards." data-rg-help-title="Exchange Weapon / Tool"><span>Exchange Weapon / Tool</span><b>${esc(name)}</b></div>`;
}
function planSlotHtml(side, state, index, planEntry, { editable = false } = {}) {
  const ownSideView = canPlanSide(state,side);
  editable = editable && ownSideView;
  const locked = Boolean(state.locks?.[side]);
  const revealed = state.revealed?.find(r => r.index === index);
  if (revealed) {
    const action = side === "gm" ? revealed.gmAction : revealed.rangerAction;
    const actor = side === "ranger" ? actorById(revealed.rangerActorId) : actorById(revealed.gmActorId || state.gm.actorId);
    const weaponId = side === "gm" ? revealed.gmWeaponId : revealed.rangerWeaponId;
    return `<div class="rg-plan-slot revealed"><span class="rg-plan-no">${index + 1}</span>${conflictCard(action, side, { small: true })}<div class="rg-plan-summary"><b>${esc(actor?.name ?? "")}</b><span>${esc(planWeaponName(actor, state, side, weaponId))}</span></div></div>`;
  }
  if (locked) {
    if (!state.reviewActions && ownSideView && planEntry?.action) {
      const actor = side === "ranger" ? actorById(planEntry.actorId) : actorById(planEntry.actorId || state.gm.actorId);
      return `<div class="rg-plan-slot locked own-plan"><span class="rg-plan-no">${index + 1}</span>${conflictCard(planEntry.action, side, { small: true })}<div class="rg-plan-summary"><b>${esc(actor?.name ?? "Locked")}</b><span>${esc(planWeaponName(actor, state, side, state?.weaponIds?.[actor?.id] ?? planEntry.weaponId))}</span></div></div>`;
    }
    return `<div class="rg-plan-slot locked"><span class="rg-plan-no">${index + 1}</span>${conflictCard("attack", side, { small: true, faceDown: true })}<div class="rg-plan-summary"><b>PLAN LOCKED</b><span>Hidden until reveal</span></div></div>`;
  }
  if (!editable) return `<div class="rg-plan-slot waiting"><span class="rg-plan-no">${index + 1}</span>${conflictCard("attack", side, { small: true, faceDown: true })}<div class="rg-plan-summary"><b>WAITING</b><span>Other side is planning</span></div></div>`;

  const action = planEntry?.action;
  if (!action) {
    return `<div class="rg-plan-slot editable is-empty" data-plan-slot="${index}"><span class="rg-plan-no">${index + 1}</span><div class="rg-plan-empty-state"><i class="fa-regular fa-square-plus"></i><b>Choose an Action</b><span>Pick Attack, Defend, Feint or Maneuver above.</span></div></div>`;
  }

  const actorId = side === "ranger" ? (planEntry?.actorId || (activeConflictParticipants(state).length === 1 ? activeConflictParticipants(state)[0] : "")) : (planEntry?.actorId || (activeConflictParticipants(state, "gm").length === 1 ? activeConflictParticipants(state, "gm")[0] : ""));
  const actor = actorById(actorId);
  const ids = activeConflictParticipants(state, side);
  const actorSelect = ids.length === 1 ? `<div class="rg-plan-field"><span>Acting participant</span><b>${esc(actorById(ids[0])?.name ?? ids[0])}</b></div>` : `<label class="rg-plan-field"><span>Acting participant</span><select class="rg-plan-actor" data-plan-actor="${index}" data-plan-side="${side}"><option value="" ${!actorId ? "selected" : ""}>Choose participant…</option>${ids.map(id => `<option value="${id}" ${actorId === id ? "selected" : ""}>${esc(actorById(id)?.name ?? id)}</option>`).join("")}</select></label>`;
  const defaultWeaponId = weaponDraftFor(actor, state, side);
  const canCreate = actor && (game.user?.isGM || actor.isOwner);
  const custom = canCreate ? `<button type="button" class="rg-plan-custom-tool" data-conflict-custom-tool-actor="${actor.id}" data-side="${side}" title="Create a custom or improvised Conflict Weapon / Tool"><i class="fa-solid fa-plus"></i> Custom Tool</button>` : "";
  const weaponName = planWeaponName(actor, state, side, defaultWeaponId);
  const unarmed = !defaultWeaponId || weaponName.startsWith("Unarmed");
  return `<div class="rg-plan-slot editable has-action ${unarmed ? "is-unarmed" : ""}" data-plan-slot="${index}"><span class="rg-plan-no">${index + 1}</span><div class="rg-plan-action-head">${conflictCard(action, side, { small: true })}<div><b>${esc(actionLabel(action))}</b><span>Action ${index + 1}</span></div></div><div class="rg-plan-fields">${actorSelect}${planWeaponSummary(actor, state, side)}${unarmed ? `<div class="rg-plan-unarmed"><i class="fa-solid fa-triangle-exclamation"></i><span>${esc(conflictUnarmedWarningText())}</span></div>` : ""}</div><button type="button" class="rg-plan-clear" data-clear-plan="${index}" title="Clear this planned Action"><i class="fa-solid fa-xmark"></i></button></div>`;
}

function weaponPlannerHtml(side, state, editable) {
  if (!editable) return "";
  const actorIds = side === "gm" ? [state.gm.actorId] : (state.ranger.participantIds ?? []);
  const rows = actorIds.map(actorId => {
    const actor = actorById(actorId); if (!actor) return "";
    const weapons = availableConflictWeapons(actor, state, side);
    const selected = weaponDraftFor(actor, state, side);
    const canCreate = game.user?.isGM || actor.isOwner;
    return `<div class="rg-conflict-weapon-row rg-conflict-weapon-edit"><b>${esc(actor.name)}</b><select data-conflict-weapon-actor="${actorId}"><option value="" ${!selected ? "selected" : ""}>${esc(conflictUnarmedLabel())}</option>${weapons.map(w => `<option value="${w.id}" ${selected === w.id ? "selected" : ""}>${esc(w.name)}${w.kind === "tool" ? " · Conflict Tool" : " · Gear"}</option>`).join("")}</select>${canCreate ? `<button type="button" data-conflict-custom-tool-actor="${actorId}" data-side="${side}" title="Create a custom/improvised Conflict Weapon or Tool"><i class="fa-solid fa-plus"></i> Custom</button>` : ""}</div>`;
  }).join("");
  return `<section class="rg-conflict-weapon-defaults rg-conflict-exchange-tools"><div class="rg-plan-step-head"><div><b><i class="fa-solid fa-wand-sparkles"></i> Exchange Weapon / Tool</b><span>Declare one Weapon / Tool per Actor for this three-Action Exchange.</span></div></div><div class="rg-conflict-weapons"><small class="rg-conflict-weapon-rule"><b>Locked for the Exchange:</b> an Actor uses this same Weapon / Tool on every Action they take in these three cards. A different Weapon / Tool may be declared when the next Exchange begins. ${esc(conflictUnarmedRuleText())}</small>${rows}</div></section>`;
}

function conflictActionGuideHtml() {
  return `<details class="rg-conflict-action-guide" aria-label="Conflict action guide"><summary><i class="fa-solid fa-circle-info"></i><b>Action Guide</b><span>What do Attack, Defend, Feint and Maneuver do?</span></summary><div class="rg-conflict-action-guide-grid">${ACTIONS.map(action => {
      const guide = ACTION_GUIDE[action];
      return `<article class="rg-conflict-action-guide-item rg-guide-${esc(action)}"><header><i class="${ACTION_ICONS[action]}"></i><b>${esc(actionLabel(action))}</b></header><p>${esc(guide.summary)}</p><small><strong>Good for:</strong> ${esc(guide.good)} <strong>Watch out:</strong> ${esc(guide.drawback)}</small></article>`;
    }).join("")}</div></details>`;
}

function planActionChoice(action, side) {
  const id = `rg-${side}-card-info-${action}`;
  const guide = ACTION_GUIDE[action];
  return `<div class="rg-plan-card-choice">
    <button type="button" class="rg-plan-action-choice rg-${side}-choice" data-action-card="${action}" aria-label="${esc(actionLabel(action))}" aria-describedby="${id}">${conflictCard(action, side)}</button>
    <details class="rg-plan-card-info" data-view-key="${id}"><summary aria-label="About ${esc(actionLabel(action))}" aria-controls="${id}">ⓘ</summary></details>
    <div class="rg-plan-card-note" id="${id}"><b>${esc(guide.summary)}</b> ${esc(guide.good)} ${esc(guide.drawback)}</div>
  </div>`;
}

function cardPlannerHtml(side, state, editable) {
  const ownSideView = canPlanSide(state,side);
  const plan = ownSideView ? planFor(side, state) : [];
  const filled = [0,1,2].filter(i => plan[i]?.action).length;
  return `<div class="rg-card-planner ${editable ? "editable" : "readonly"}">
    ${editable ? `<div class="rg-plan-step-head"><div><b>Choose three Actions</b><span>Declare each Actor’s Exchange Weapon / Tool above, then choose the three Actions and assign the acting Ranger.</span></div><strong>${filled}/3</strong></div><div class="rg-card-deck">${ACTIONS.map(action => planActionChoice(action, side)).join("")}</div>` : ""}
    <div class="rg-plan-row">${[0,1,2].map(i => planSlotHtml(side, state, i, plan[i], { editable })).join("")}</div>
  </div>`;
}

function currentPair(state) { return state.revealed?.find(r => Number(r.index) === Number(state.currentIndex)) ?? null; }
function interactionBadge(mode) {
  const label = mode === "versus" ? "VERSUS" : mode === "trumped" ? "TRUMPED" : "INDEPENDENT";
  return `<span class="rg-interaction ${mode}">${label}</span>`;
}
function currentActionHtml(state) {
  const pair = currentPair(state);
  if (!pair) return "";
  const gmActor = actorById(gmActingId(state));
  const rangerActor = actorById(pair.rangerActorId);
  const gmMode = pair.gmMode ?? interactionMode(pair.gmAction, pair.rangerAction, { ownMissile: sideHasMissile(gmActor, state, "gm", pair.gmWeaponId), opponentMissile: sideHasMissile(rangerActor, state, "ranger", pair.rangerWeaponId) });
  const rangerMode = pair.rangerMode ?? interactionMode(pair.rangerAction, pair.gmAction, { ownMissile: sideHasMissile(rangerActor, state, "ranger", pair.rangerWeaponId), opponentMissile: sideHasMissile(gmActor, state, "gm", pair.gmWeaponId) });
  const gmRoll = state.rolls?.gm;
  const rangerRoll = state.rolls?.ranger;
  const gmCan = canSideRoll(state, "gm") && gmMode !== "trumped" && !gmRoll && state.stage === "action";
  const rangerCan = canSideRoll(state, "ranger") && rangerMode !== "trumped" && !rangerRoll && state.stage === "action";
  const rollSummary = (roll, mode) => mode === "trumped" ? `<div class="rg-roll-state trumped">No test · action trumped</div>` : roll ? `<div class="rg-roll-state done"><b>${roll.successes}</b> successes <small>${esc(roll.skillName)} · ${diceFacesHtml(roll.faces ?? [])}${roll.tokenPowerName ? ` · Token: ${esc(roll.tokenPowerName)} L${Number(roll.tokenPowerLevel ?? 0)}` : ""}${roll.talentName ? ` · Talent: ${esc(roll.talentName)}${Number(roll.talentDice ?? 0) ? ` +${Number(roll.talentDice)}D` : ""}` : ""}</small></div>` : `<div class="rg-roll-state waiting">Waiting for roll</div>`;
  return `<section class="rg-current-action">
    <header><span>ACTION ${state.currentIndex + 1} · EXCHANGE ${state.exchange}</span><b>${interactionBadge(gmMode)} / ${interactionBadge(rangerMode)}</b></header>
    <div class="rg-action-versus-grid">
      <div class="rg-action-side gm"><h4>${esc(gmActor?.name ?? "Opposition")}</h4>${conflictCard(pair.gmAction, "gm")}<div class="rg-action-tool"><i class="fa-solid fa-wand-sparkles"></i> ${esc(planWeaponName(gmActor, state, "gm", pair.gmWeaponId))}</div>${interactionBadge(gmMode)}${rollSummary(gmRoll, gmMode)}${game.user?.isGM ? `<button type="button" class="rg-conflict-story-modifier" data-conflict-action="story-modifier" data-side="gm"><i class="fa-solid fa-sliders"></i> GM Modifier</button>` : ""}${gmCan ? `<button type="button" class="rg-conflict-primary gm" data-conflict-action="roll" data-side="gm" data-rg-help="Roll the revealed GM / Opposition Action using its legal Conflict Skill or Nature source, selected Weapon / Tool and available character resources." data-rg-help-title="Roll GM Action"><i class="fa-solid fa-dice"></i> Roll GM Action</button>` : ""}</div>
      <div class="rg-action-clash"><i class="fa-solid fa-bolt"></i><b>VS</b><small>${gmMode === "versus" ? "Opposed test" : "Resolve by action rules"}</small></div>
      <div class="rg-action-side ranger"><h4>${esc(rangerActor?.name ?? "Ranger")}</h4>${conflictCard(pair.rangerAction, "ranger")}<div class="rg-action-tool"><i class="fa-solid fa-wand-sparkles"></i> ${esc(planWeaponName(rangerActor, state, "ranger", pair.rangerWeaponId))}</div>${interactionBadge(rangerMode)}${rollSummary(rangerRoll, rangerMode)}${game.user?.isGM ? `<button type="button" class="rg-conflict-story-modifier" data-conflict-action="story-modifier" data-side="ranger"><i class="fa-solid fa-sliders"></i> GM Modifier</button>` : ""}${rangerCan ? `<button type="button" class="rg-conflict-primary ranger" data-conflict-action="roll" data-side="ranger" data-rg-help="Roll the revealed Ranger Action using its legal Conflict Skill or Nature source, selected Weapon / Tool, Teamwork and available character resources." data-rg-help-title="Roll Ranger Action"><i class="fa-solid fa-dice"></i> Roll Ranger Action</button>` : ""}</div>
    </div>
    ${pair.resultText ? `<div class="rg-action-result">${pair.resultText}${pair.tiePending && game.user?.isGM ? `<button type="button" class="rg-conflict-primary" data-conflict-action="resolve-tie" data-rg-help="Resolve the pending Versus tie using the conflict tiebreak procedure. Resource spending is committed only when the tie is actually resolved." data-rg-help-title="Resolve Versus Tie"><i class="fa-solid fa-scale-balanced"></i> Resolve Versus Tie</button>` : ""}</div>` : ""}
    ${reviewActionHtml(state)}
  </section>`;
}

function maneuverHtml(state) {
  const pending = state.pendingManeuver;
  if (!pending || state.stage !== "maneuver") return "";
  const side = pending.side;
  const actor = side === "gm" ? actorById(gmActingId(state)) : actorById(currentPair(state)?.rangerActorId);
  const canChoose = side === "gm" ? (game.user?.isGM || state.gm.captainId && actor?.isOwner) : (game.user?.isGM || actor?.isOwner);
  if (!canChoose) return `<div class="rg-maneuver-panel"><b>${esc(actor?.name ?? side)} is choosing a Maneuver effect…</b></div>`;
  const points = Math.max(0, Number(pending.margin ?? 0));
  const choices = [];
  if (points >= 1) choices.push(`<button class="rg-conflict-primary ${side}" data-maneuver-choice="impede" data-rg-help="Spend 1 Maneuver margin to Impede the opponent: the opponent takes −1D on its next action." data-rg-help-title="Maneuver · Impede">Impede · opponent −1D next action</button>`);
  if (points >= 2) choices.push(`<button class="rg-conflict-primary ${side}" data-maneuver-choice="position" data-rg-help="Spend 2 Maneuver margin to Gain Position: your side gains +2D on its next action." data-rg-help-title="Maneuver · Gain Position">Gain Position · +2D next action</button>`);
  if (points >= 3) {
    choices.push(`<button class="rg-conflict-primary ${side}" data-maneuver-choice="disarm" data-rg-help="Spend 3 Maneuver margin to Disarm: disable an opposing weapon or appropriate Gear for the conflict." data-rg-help-title="Maneuver · Disarm">Disarm · disable weapon / gear</button>`);
    choices.push(`<button class="rg-conflict-primary ${side}" data-maneuver-choice="combo" data-rg-help="Spend 3 Maneuver margin to combine Impede and Gain Position: opponent −1D next action and your side +2D next action." data-rg-help-title="Maneuver · Combined Effect">Impede + Gain Position</button>`);
  }
  return `<div class="rg-maneuver-panel"><h4>Maneuver · Margin ${points}</h4><p>Choose the effect for <b>${esc(actor?.name ?? side)}</b>.</p><div class="rg-maneuver-buttons">${choices.join("")}</div></div>`;
}

function compromiseHtml(state) {
  if (state.stage !== "compromise" && state.stage !== "complete") return "";
  const outcome = state.outcome ?? {};
  const winner = conflictWinnerName(state);
  const winnerSide = outcome.winner === "ranger" ? state.ranger : state.gm;
  const grade = outcome.winner === "tie" ? "dangerous tie" : compromiseGrade(winnerSide?.disposition?.start, winnerSide?.disposition?.current);
  const label = ({ none: "No Compromise", minor: "Minor Compromise", compromise: "Compromise", major: "Major Compromise", "dangerous tie": "Conflict Tie" })[grade] ?? grade;
  return `<section class="rg-compromise-panel"><h3>${esc(label)}</h3><p><b>${esc(winner)}</b> ${outcome.winner === "tie" ? "reached 0 disposition in the same action. Both goals are achieved; this is a dangerous outcome." : "won the conflict."}</p>
    ${outcome.winner !== "tie" ? `<p>Winner remaining disposition: <b>${winnerSide.disposition.current}/${winnerSide.disposition.start}</b>. The losing side proposes an appropriate “You win, but…” concession.</p>` : ""}
    ${state.compromise?.text ? `<div class="rg-compromise-text">${esc(state.compromise.text)}</div>` : ""}
    ${game.user?.isGM && state.stage === "compromise" ? `<label>The Compromise<textarea id="rg-conflict-compromise-text" rows="6" placeholder="Record the agreed compromise…">${esc(state.compromise?.text ?? "")}</textarea></label><button type="button" class="rg-conflict-primary" data-conflict-action="finish"><i class="fa-solid fa-flag-checkered"></i> Save Compromise & Close Conflict for Everyone</button>` : state.stage === 'compromise' ? '<p class="rg-compromise-waiting">Agree The Compromise together. The GM is recording the outcome and will close this window for everyone.</p>' : ""}
  </section>`;
}

function conflictGuidanceHtml(state) {
  const pair = currentPair(state);
  if (state.stage === "goals") return `<section class="rg-conflict-guidance current"><b>Step 1 · Goals & Stakes</b><span>Each side writes its Conflict Goal and presses Save. Saving marks that side Ready automatically; when both sides are green, Starting Disposition begins.</span></section>`;
  if (state.stage === "disposition") return `<section class="rg-conflict-guidance"><b>Step 2 · Starting Disposition</b><span>Generate disposition for each side. Calculated, Nature, Fixed and Manual opposition methods are supported.</span></section>`;
  if (state.stage === "gmPlan") return `<section class="rg-conflict-guidance"><b>Step 3 · GM plans secretly</b><span>GM chooses three action cards and locks them. Rangers do not see them.</span></section>`;
  if (state.stage === "rangerPlan") return `<section class="rg-conflict-guidance"><b>Step 4 · Rangers plan secretly</b><span>The Conflict Captain chooses three cards and assigns Rangers. Once both plans are locked, the GM flips one Action at a time.</span></section>`;
  if (state.stage === "ready") return `<section class="rg-conflict-guidance"><b>Ready to reveal</b><span>Reveal one pair. Future cards stay face down.</span></section>`;
  if (state.stage === "action" && pair) {
    const waiting = []; if (!state.rolls?.gm && pair.gmMode !== "trumped") waiting.push("GM / Opposition"); if (!state.rolls?.ranger && pair.rangerMode !== "trumped") waiting.push("Ranger");
    const modeText = pair.gmMode === "versus" || pair.rangerMode === "versus" ? "Versus: both results oppose each other." : "Independent/trumped actions resolve by their Conflict interaction.";
    const status = waiting.length ? `Waiting for: ${waiting.join(" + ")}.`
      : pair.tiePending ? "Waiting for a tiebreak."
        : state.reviewActions || state.reopenedForCorrection ? "Ready for GM review." : "All required rolls are in.";
    return `<section class="rg-conflict-guidance current"><b>Action ${state.currentIndex + 1} · ${esc(actionLabel(pair.gmAction))} vs ${esc(actionLabel(pair.rangerAction))}</b><span>${esc(modeText)} ${esc(status)}</span></section>`;
  }
  if (state.stage === "maneuver") return `<section class="rg-conflict-guidance current"><b>Maneuver result</b><span>Choose the earned Maneuver effect; the Conflict then continues automatically.</span></section>`;
  if (state.stage === "compromise") return `<section class="rg-conflict-guidance current"><b>Conflict resolved</b><span>Agree the final compromise/outcome and finish the Conflict.</span></section>`;
  return "";
}

function conflictHistoryHtml(state) {
  const rows = (state.log ?? []).slice(-16);
  if (!rows.length) return "";
  return `<details class="rg-conflict-history"><summary><i class="fa-solid fa-clock-rotate-left"></i> Exchange history</summary><ol>${rows.map(row => `<li>${esc(row)}</li>`).join("")}</ol></details>`;
}

function controlsHtml(state) {
  if(state.stage==="allocation"&&!dispositionAllocationPending(state)&&canAllocateDisposition(state))return '<div class="rg-conflict-controls"><button type="button" data-conflict-action="allocation-continue">Keep distribution and continue</button></div>';
  if (state.stage === "disposition" && state.gm.disposition.rolled && state.ranger.disposition.rolled) return game.user?.isGM ? '<div class="rg-conflict-controls"><button type="button" data-conflict-action="disposition-continue">Continue · keep both team rolls</button></div>' : "<p>Both team Disposition rolls are complete.</p>";
  if (state.stage === "goals") {
    const gmCan = canControlSide(state,"gm");
    const rangerCan = canCaptainControl(state);
    const gmEdit = gmCan ? `<button class="rg-conflict-primary gm" data-conflict-action="edit-goal" data-side="gm" data-rg-help="Write or edit the GM / Opposition Conflict Goal. Saving the Goal marks this side Ready automatically." data-rg-help-title="GM Conflict Goal"><i class="fa-solid fa-pen"></i> ${state.gm.goal ? "Edit" : "Write"} GM Goal</button>` : "";
    const rangerEdit = rangerCan ? `<button class="rg-conflict-primary ranger" data-conflict-action="edit-goal" data-side="ranger" data-rg-help="Write or edit the Ranger Conflict Goal. Saving the Goal marks the Rangers Ready automatically." data-rg-help-title="Ranger Conflict Goal"><i class="fa-solid fa-pen"></i> ${state.ranger.goal ? "Edit" : "Write"} Ranger Goal</button>` : "";
    const status = `<div class="rg-goal-ready-strip"><span class="${state.gm.goalReady ? "is-ready" : "is-waiting"}"><i class="fa-solid ${state.gm.goalReady ? "fa-circle-check" : "fa-pen"}"></i> GM / Opposition · ${state.gm.goalReady ? "READY" : "WRITE & SAVE"}</span><span class="${state.ranger.goalReady ? "is-ready" : "is-waiting"}"><i class="fa-solid ${state.ranger.goalReady ? "fa-circle-check" : "fa-pen"}"></i> Rangers · ${state.ranger.goalReady ? "READY" : "WRITE & SAVE"}</span></div>`;
    return `<div class="rg-conflict-controls rg-goal-controls">${gmEdit}${rangerEdit}${status}<small>Save = Ready. There is no second confirmation click.</small></div>`;
  }
  if (state.stage === "disposition") {
    const gmButton = !state.gm.disposition.rolled && canControlSide(state,"gm") ? `<button class="rg-conflict-primary gm" data-conflict-action="disposition" data-side="gm" data-rg-help="Generate the GM / Opposition Starting Disposition. The GM chooses the disposition Method before any roll is made." data-rg-help-title="GM Starting Disposition"><i class="fa-solid fa-dice"></i> Roll GM Disposition</button>` : "";
    const rangerButton = !state.ranger.disposition.rolled && canCaptainControl(state) ? `<button class="rg-conflict-primary ranger" data-conflict-action="disposition" data-side="ranger" data-rg-help="Roll the Rangers’ Starting Disposition using the conflict’s legal Skill and Base Ability procedure." data-rg-help-title="Ranger Starting Disposition"><i class="fa-solid fa-dice"></i> Roll player team Disposition</button>` : "";
    return `<div class="rg-conflict-controls">${gmButton}${game.user?.isGM && !state.gm.disposition.rolled ? `<details class="rg-gm-disposition-options"><summary>Optional GM disposition methods</summary><button type="button" data-conflict-action="disposition-options">Nature, fixed or manual Disposition</button></details>` : ""}${rangerButton}<small>Each side rolls once. A multi-player team distributes its shared total before equipment and cards.</small></div>`;
  }
  if (state.stage === "gmPlan") {
    if (!canPlanSide(state,"gm")) return `<div class="rg-conflict-controls waiting"><i class="fa-solid fa-lock"></i> Opposition Captain is choosing three hidden action cards…</div>`;
    return `<div class="rg-conflict-controls"><button class="rg-conflict-primary gm" data-conflict-action="lock-plan" data-side="gm" data-rg-help="Lock the GM’s three hidden Actions. Once locked, the GM plan is ready and the Ranger side can finish planning." data-rg-help-title="Lock GM Plan"><i class="fa-solid fa-lock"></i> Lock GM Cards</button></div>`;
  }
  if (state.stage === "rangerPlan") {
    if (game.user?.isGM || !canCaptainControl(state)) return `<div class="rg-conflict-controls waiting"><i class="fa-solid fa-user-shield"></i> Conflict Captain is choosing and assigning three hidden cards…${game.user?.isGM && state.currentIndex === 0 && !state.revealed?.length ? ' <button type="button" data-conflict-action="restart-planning">Restart card planning…</button>' : ""}</div>`;
    return `<div class="rg-conflict-controls"><button class="rg-conflict-primary ranger" data-conflict-action="lock-plan" data-side="ranger" data-rg-help="Lock the Rangers’ three hidden Actions. The GM flips one Action at a time when both sides are ready." data-rg-help-title="Lock Ranger Plan"><i class="fa-solid fa-lock"></i> Lock Ranger Cards</button></div>`;
  }
  if (state.stage === "ready" && game.user?.isGM) return `<div class="rg-conflict-controls"><button type="button" class="rg-conflict-primary gm" data-conflict-action="reveal" ${ownsConflictPlans(state) ? "" : "disabled"}><i class="fa-solid fa-clone"></i> Flip Action ${state.currentIndex + 1}</button><span>${ownsConflictPlans(state) ? "Both plans are locked. Later cards stay hidden." : "Flip in the GM browser that locked the cards."}</span>${!state.currentIndex && !state.revealed?.length ? '<button type="button" data-conflict-action="restart-planning">Restart card planning…</button>' : ""}</div>`;
  if (state.stage === "ready") return `<div class="rg-conflict-controls waiting"><i class="fa-solid fa-lock"></i> Plans locked · waiting for the GM to flip Action ${state.currentIndex + 1}.</div>`;
  return "";
}

function renderConflictWindow(state = currentState(), { force = false } = {}) {
  const old = document.getElementById(WINDOW_ID);
  if(state?.stage==='complete'&&state.closedForAll&&!force){old?.remove();return;}
  if (!state || (!isActive(state) && state.stage !== "complete")) { old?.remove(); return; }
  const savedView = old?.dataset.conflictId === state.id && old.dataset.stage === state.stage ? captureConflictView(old) : null;
  if (!force && dismissedConflictId === state.id && !old) return;
  let root = old;
  if (!root) {
    root = document.createElement("section"); root.id = WINDOW_ID; root.className = "rg-conflict-window rg-legacy-polish"; document.body.append(root);
  }
  root.dataset.stage = state.stage;
  root.dataset.conflictId = state.id;
  if(state.stage==='compromise'){
    root.classList.add('rg-conflict-ending');root.classList.remove('minimized');
    root.innerHTML=`<header class="rg-conflict-titlebar" data-conflict-drag><div><span>CONFLICT RESOLVED</span><h2>The Compromise</h2><small>${esc(state.name)} · ${esc(conflictTypeLabel(state.type))}</small></div></header><div class="rg-conflict-body"><div class="rg-conflict-goals"><article><b>Opposition Goal</b><p>${esc(state.gm.goal||'—')}</p></article><article><b>Ranger Goal</b><p>${esc(state.ranger.goal||'—')}</p></article></div>${compromiseHtml(state)}${canBackConflict(state)?'<div class="rg-conflict-admin"><button type="button" data-conflict-action="back">Back · undo previous step</button></div>':''}</div>`;
    bindWindowEvents(root,state);restoreConflictView(root,savedView);return;
  }
  root.classList.remove('rg-conflict-ending');
  const gmActor = actorById(gmActingId(state));
  const captain = actorById(state.ranger.captainId);
  const gmEditable = state.stage === "gmPlan" && canPlanSide(state,"gm") && !state.locks.gm;
  const rangerEditable = !game.user?.isGM && state.stage === "rangerPlan" && canCaptainControl(state) && !state.locks.ranger;
  root.innerHTML = `<header class="rg-conflict-titlebar" data-conflict-drag><div><span>REALM GUARD</span><h2>${esc(state.name)}</h2><small>${esc(conflictTypeLabel(state.type))} · ${esc(stageLabel(state.stage))} · Exchange ${state.exchange}</small></div><div class="rg-conflict-window-actions"><button type="button" data-conflict-action="close" title="Minimize / Restore Conflict Window"><i class="fa-solid fa-window-minimize"></i></button></div></header>
    <div class="rg-conflict-body">
      <details class="rg-conflict-overview" data-view-key="goals" ${state.stage === "goals" ? "open" : ""}><summary>Goals & stakes</summary><div class="rg-conflict-goals"><article class="gm"><b>${esc(gmActor?.name ?? "Opposition")}</b><span>GM GOAL</span><p>${esc(state.gm.goal || "No goal entered")}</p></article><div class="rg-conflict-emblem"><i class="fa-solid fa-khanda"></i></div><article class="ranger"><b>Rangers · Captain ${esc(captain?.name ?? "—")}</b><span>RANGER GOAL</span><p>${esc(state.ranger.goal || "No goal entered")}</p></article></div></details>
      <div class="rg-disposition-grid">${dispositionBar("gm", state.gm.disposition)}${dispositionBar("ranger", state.ranger.disposition)}</div>
      <details class="rg-conflict-instructions" data-view-key="guidance"><summary>Current step · instructions</summary>${conflictGuidanceHtml(state)}</details>
      ${state.stage !== "allocation" && (state.ranger.participantIds.length > 1 || gmParticipants(state).length > 1) ? `<details class="rg-conflict-overview" data-view-key="allocation" ${dispositionAllocationPending(state) ? "open" : ""}><summary>Individual Disposition · team distribution</summary>${individualDispositionHtml(state)}${individualDispositionHtml(state, "gm")}</details>` : ""}${skillOverrideHtml(state)}${conflictCorrectionHtml(state)}
      ${(state.stage === "gmPlan" || state.stage === "rangerPlan") ? conflictActionGuideHtml() : ""}
      ${state.stage === "allocation" ? `<section class="rg-disposition-allocation"><h3>Distribute the team points</h3>${individualDispositionHtml(state)}${individualDispositionHtml(state, "gm")}</section>` : state.stage === "equipment" ? equipmentHtml(state) : !state.reviewActions || !["goals", "disposition"].includes(state.stage) ? planningHtml(state, gmEditable, rangerEditable) : ""}
      ${controlsHtml(state)}${currentActionHtml(state)}${maneuverHtml(state)}${compromiseHtml(state)}${conflictHistoryHtml(state)}
      ${canBackConflict(state) ? `<div class="rg-conflict-admin"><button type="button" data-conflict-action="back" ${!state.stepRevision ? "disabled" : ""}>Back · undo previous step</button>${game.user.isGM && state.stage!=='complete' ? '<button type="button" data-conflict-action="abort"><i class="fa-solid fa-ban"></i> Abort Conflict</button>' : ''}</div>` : ""}
      ${state.stage === "complete" ? `<div class="rg-conflict-complete-close"><h3>Conflict Complete</h3><p>The conflict is finished. You can close this window.</p><button type="button" data-conflict-action="dismiss">Close conflict window</button></div>${game.user.isGM ? '<div class="rg-conflict-controls"><button data-conflict-action="reopen">Reopen Conflict · correct an accidental finish</button><button data-conflict-action="new-conflict">Start New Conflict</button></div>' : ''}` : ""}
    </div>`;
  bindWindowEvents(root, state);
  restoreConflictView(root, savedView);
}

function bindWindowEvents(root, state) {
  for(const bar of root.querySelectorAll("[data-edit-disposition]")){const run=()=>void editTeamDisposition(bar.dataset.editDisposition,state);bar.addEventListener("click",run);bar.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();run();}});}
  root.querySelector("[data-conflict-action=\"dismiss\"]")?.addEventListener("click",()=>{dismissedConflictId=state.id;root.remove();});
  root.querySelector('[data-conflict-action="close"]')?.addEventListener("click", () => {
    root.classList.toggle("minimized");
    const icon = root.querySelector('[data-conflict-action="close"] i');
    if (icon) icon.className = root.classList.contains("minimized") ? "fa-solid fa-window-maximize" : "fa-solid fa-window-minimize";
  });
  root.querySelector('[data-conflict-action="abort"]')?.addEventListener("click", () => void abortConflict());
  root.querySelectorAll(".rg-card-deck [data-action-card]").forEach(button => button.addEventListener("click", () => {
    const side = state.stage === "gmPlan" && canPlanSide(state,"gm") ? "gm" : state.stage === "rangerPlan" && canCaptainControl(state) ? "ranger" : null;
    if (!side) return;
    const plan = [...planFor(side, state)];
    const index = plan.findIndex(entry => !entry?.action);
    const slot = index >= 0 ? index : (plan.length < 3 ? plan.length : -1);
    if (slot < 0) return ui.notifications.warn("Realm Guard: Clear a plan slot before choosing another card.");
    const actorId = side === "ranger" ? (plan[slot]?.actorId || (activeConflictParticipants(state).length === 1 ? activeConflictParticipants(state)[0] : "")) : (activeConflictParticipants(state, "gm").length === 1 ? activeConflictParticipants(state, "gm")[0] : "");
    const actor = actorById(actorId);
    plan[slot] = { action: button.dataset.actionCard, actorId, weaponId: plan[slot]?.weaponId ?? weaponDraftFor(actor, state, side) };
    setDraft(side, state, plan);
    renderConflictWindow(state, { force: true });
  }));
  root.querySelectorAll("[data-clear-plan]").forEach(button => button.addEventListener("click", () => {
    const side = state.stage === "gmPlan" && canPlanSide(state,"gm") ? "gm" : "ranger";
    const plan = [...planFor(side, state)];
    const index = Number(button.dataset.clearPlan); plan[index] = null; setDraft(side, state, plan); renderConflictWindow(state, { force: true });
  }));
  root.querySelectorAll("[data-plan-actor]").forEach(select => select.addEventListener("change", () => {
    const side = select.dataset.planSide || "ranger";
    const plan = [...planFor(side, state)]; const index = Number(select.dataset.planActor);
    const actor = actorById(select.value);
    plan[index] = { ...(plan[index] ?? {}), actorId: select.value, weaponId: weaponDraftFor(actor, state, side) }; setDraft(side, state, plan);
    renderConflictWindow(state, { force: true });
  }));
  root.querySelectorAll("[data-conflict-weapon-actor]").forEach(select => select.addEventListener("change", () => {
    const actorId = select.dataset.conflictWeaponActor;
    const side = select.dataset.side || (state.stage === "gmPlan" ? "gm" : "ranger");
    const actor = actorById(actorId);
    if (state.stage === "equipment") return void requestEquipmentChange("draftEquipment", state, side, { actorId, weaponId: select.value });
    setWeaponDraft(state, actorId, validateWeaponId(actor, state, side, select.value));
    renderConflictWindow(state, { force: true });
  }));
  root.querySelectorAll("[data-conflict-custom-tool-actor]").forEach(button => button.addEventListener("click", async event => {
    event.preventDefault();
    const actor = actorById(button.dataset.conflictCustomToolActor); if (!actor) return;
    const side = button.dataset.side || "ranger";
    const toolId = await openCustomConflictTool(actor, state, side);
    if (state.stage === "equipment") {
      if (toolId) await requestEquipmentChange("draftEquipment", state, side, { actorId: actor.id, weaponId: toolId });
      return;
    }
    renderConflictWindow(state, { force: true });
  }));
  root.querySelectorAll("[data-conflict-action]").forEach(button => {
    const action = button.dataset.conflictAction;
    if (["close", "abort", "dismiss"].includes(action)) return;
    button.addEventListener("click", () => void handleWindowAction(action, button.dataset.side, state));
  });
  root.querySelectorAll("[data-maneuver-choice]").forEach(button => button.addEventListener("click", () => void chooseManeuver(button.dataset.maneuverChoice, state)));
  const header = root.querySelector("[data-conflict-drag]");
  header?.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) return;
    const rect = root.getBoundingClientRect(); dragOffset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    header.setPointerCapture?.(event.pointerId);
  });
  header?.addEventListener("pointermove", event => {
    if (!dragOffset) return;
    root.style.left = `${Math.max(4, Math.min(window.innerWidth - root.offsetWidth - 4, event.clientX - dragOffset.x))}px`;
    root.style.top = `${Math.max(4, Math.min(window.innerHeight - 80, event.clientY - dragOffset.y))}px`;
    root.style.transform = "none";
  });
  header?.addEventListener("pointerup", () => { dragOffset = null; });
}

async function handleWindowAction(action, side, state) {
  if(action==="allocation-continue"&&state.stage==="allocation"&&!dispositionAllocationPending(state)&&canAllocateDisposition(state)){
    const total=state.ranger.disposition,payload={allocation:state.ranger.individualDisposition,start:total.start,current:total.current,exchange:state.exchange,revision:Number(state.allocationRevision??0)};
    if(isPrimaryConflictGm())return applyDispositionAllocation(payload,state,game.user);
    game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"submitAllocation",conflictId:state.id,senderId:game.user.id,payload});return;
  }
  if (action === "back") return backConflictStep(state);
  if (action === "disposition-continue" && game.user?.isGM) { const latest=currentState(); if(latest?.id===state.id&&latest.stage==="disposition"&&latest.gm.disposition.rolled&&latest.ranger.disposition.rolled){const next=clone(latest);next.stage=afterDispositionStage(next);await setPublicState(next);}return; }
  if (action === "disposition-options" && game.user?.isGM && state.stage === "disposition") {
    const actor = actorById(state.gm.actorId);
    const options = await chooseGmDispositionMethod(actor, state, CONFLICT_TYPES[state.type]?.disposition?.base ?? "health");
    if (options) return rollDisposition("gm", state, options);
    return;
  }
  if (action === "lock-equipment") return lockEquipment(side, state);
  if (action === "undo-resolution") return undoConflictResolution(state);
  if (action === "correct-roll") return correctConflictRoll(side, state);
  if (action === "confirm-result" && game.user?.isGM) return serializeConflictWrite(() => {
    const latest = currentState();
    if (latest?.id !== state.id || !latest.reviewActions || latest.stage !== "action" || !ownsConflictPlans(latest)
      || latest.exchange !== state.exchange || latest.currentIndex !== state.currentIndex || currentPair(latest)?.tiePending) return;
    return gmResolveCurrentPair(latest);
  });
  if (action === "resolve-correction" && game.user?.isGM && state.reopenedForCorrection) return serializeConflictWrite(() => {
    const latest = currentState();
    if (latest?.id !== state.id || !latest.reopenedForCorrection || latest.exchange !== state.exchange || latest.currentIndex !== state.currentIndex) return;
    return gmResolveCurrentPair(latest);
  });
  if (action === "reassign-ranger") return reassignExhaustedRanger(state);
  if (action === "allocate-disposition") return editIndividualDisposition(state, side);
  if (action === "skill-override") return editConflictSkillOverride(side, state);
  if (action === "reopen") return reopenConflict(state);
  if (action === "new-conflict" && game.user?.isGM && state.stage === "complete") {
    await cleanupTemporaryConflictTools(state); await setPublicState(null); await setPrivateState({}); return startConflictDialog();
  }
  if (action === "edit-goal") return editConflictGoal(side, state);
  if (action === "ready-goal") return setConflictGoalReady(side, state);
  if (action === "disposition") return rollDisposition(side, state);
  if (action === "lock-plan") return lockPlan(side, state);
  if (action === "reveal") return revealCurrentAction(state);
  if (action === "restart-planning") return restartUnrevealedPlanning(state);
  if (action === "roll") return rollCurrentAction(side, state);
  if (action === "story-modifier") return editStoryModifier(side, state);
  if (action === "resolve-tie" && game.user?.isGM) return serializeConflictWrite(() => {
    const latest = currentState();
    if (latest?.id !== state.id || latest.stage !== "action" || !ownsConflictPlans(latest)
      || latest.exchange !== state.exchange || latest.currentIndex !== state.currentIndex || !currentPair(latest)?.tiePending) return;
    return gmResolveCurrentPair(latest);
  });
  if (action === "finish") return finishConflict(state);
}


async function editConflictGoal(side, state) {
  if (state.stage !== "goals" || !["gm", "ranger"].includes(side)) return;
  if (side === "gm" && !canControlSide(state,"gm")) return;
  if (side === "ranger" && !canCaptainControl(state)) return;
  const current = String(state?.[side]?.goal ?? "");
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Realm Guard · ${side === "gm" ? "GM / Opposition" : "Ranger"} Conflict Goal`, resizable: true }, modal: false, rejectClose: false,
    content: `<div class="rg-conflict-goal-editor"><h3>${side === "gm" ? "GM / Opposition Goal" : "Ranger Goal"}</h3><p>Write what this side wants to achieve if it wins the Conflict.</p><textarea name="goal" rows="5" placeholder="What are you fighting for?">${esc(current)}</textarea></div>`,
    buttons: [{ action: "save", label: "Save Goal", icon: "fa-solid fa-floppy-disk", default: true, callback: (_e,b) => String(b.form?.elements?.goal?.value ?? "").trim() }, { action: "cancel", label: "Cancel", callback: () => null }]
  });
  if (result === null) return;
  if (!result) return ui.notifications.warn("Realm Guard: A Conflict Goal cannot be empty.");
  if (game.user?.isGM) {
    const next = clone(state);
    next[side].goal = result;
    next[side].goalReady = true;
    next.log.push(`${side === "gm" ? "GM / Opposition" : "Rangers"} Goal saved and marked Ready.`);
    if (next.gm.goalReady && next.ranger.goalReady) {
      next.stage = next.gm.disposition.rolled && next.ranger.disposition.rolled ? afterDispositionStage(next) : "disposition";
      next.log.push("Both Goals saved. Starting Disposition begins.");
    }
    await setPublicState(next);
  } else {
    game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: side === "gm" ? "setOppositionGoal" : "setRangerGoal", conflictId: state.id, senderId: game.user.id, payload: { goal: result } });
  }
}

async function setConflictGoalReady(side, state) {
  if (state.stage !== "goals" || !state?.[side]?.goal) return;
  if (side === "gm" && !canControlSide(state,"gm")) return;
  if (side === "ranger" && !canCaptainControl(state)) return;
  if (!game.user?.isGM && side === "ranger") {
    game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: "rangerGoalReady", conflictId: state.id, senderId: game.user.id, payload: {} });
    return;
  }
  const next = clone(state); next[side].goalReady = true; next.log.push(`${side === "gm" ? "GM" : "Rangers"} marked Goal ready.`);
  if (next.gm.goalReady && next.ranger.goalReady) { next.stage = next.gm.disposition.rolled && next.ranger.disposition.rolled ? afterDispositionStage(next) : "disposition"; next.log.push("Goals locked. Starting Disposition begins."); }
  await setPublicState(next);
}

async function gmApplyRangerGoal(message, state, ready = false) {
  const captain = actorById(state.ranger.captainId); const sender = game.users.get(message.senderId);
  if (!sender || !captain?.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER) || state.stage !== "goals") return;
  const next = clone(state);
  if (!ready) {
    const goal = String(message.payload?.goal ?? "").trim(); if (!goal) return;
    next.ranger.goal = goal;
    next.ranger.goalReady = true;
    next.log.push("Ranger Goal saved and marked Ready.");
  } else {
    // Backward-compatible intent from an older open client. v1.0.8.42 does not require this click.
    if (!next.ranger.goal) return; next.ranger.goalReady = true;
  }
  if (next.gm.goalReady && next.ranger.goalReady) { next.stage = "disposition"; next.log.push("Both Goals saved. Starting Disposition begins."); }
  await setPublicState(next);
}

async function lockPlan(side, state) {
  if (state.equipmentRequired && (!state.equipmentLocks?.gm || !state.equipmentLocks?.ranger)) return ui.notifications.warn("Confirm equipment on both sides before planning.");
  if (dispositionAllocationPending(state)) return ui.notifications.warn("Realm Guard: The GM must allocate the changed Disposition before planning continues.");
  const plan = planFor(side, state).filter(Boolean).slice(0, 3);
  if (plan.length !== 3 || plan.some(p => !ACTIONS.includes(p.action))) return ui.notifications.warn("Realm Guard: Choose all three action cards before locking.");
  if (side === "gm") {
    if (!canPlanSide(state,"gm") || state.stage !== "gmPlan") return;
    if(!game.user.isGM){game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"submitOppositionPlan",conflictId:state.id,senderId:game.user.id,payload:{plan,exchange:state.exchange,revision:state.planningRevision??0}});return;}
    const gmActor = actorById(gmActingId(state));
    const gmWeaponId = validateWeaponId(gmActor, state, "gm", weaponDraftFor(gmActor, state, "gm"));
    const gmWeaponIds = Object.fromEntries(gmParticipants(state).map(id => [id, validateWeaponId(actorById(id), state, "gm", weaponDraftFor(actorById(id), state, "gm"))]));
    if (gmParticipants(state).length > 1 && plan.some(entry => !entry.actorId)) return ui.notifications.warn("Assign each card to an opposition participant.");
    const gmActionPlan = plan.map(x => ({ action: x.action, actorId: x.actorId || state.gm.actorId }));
    if (gmActionPlan.some(entry => !activeConflictParticipants(state, "gm").includes(entry.actorId))) return;
    return commitOppositionPlan(state, gmActionPlan, gmWeaponIds);
  }
  if (!canCaptainControl(state) || state.stage !== "rangerPlan") return;
  const validated = validateRangerSequence(plan, activeConflictParticipants(state), state.actionCounts, state.lastRangerActorId);
  if (!validated.ok) return ui.notifications.warn(`Realm Guard: ${validated.reason}`);
  const rangerWeaponIds = Object.fromEntries((state.ranger.participantIds ?? []).map(actorId => {
    const actor = actorById(actorId);
    return [actorId, validateWeaponId(actor, state, "ranger", weaponDraftFor(actor, state, "ranger"))];
  }));
  const validatedPlan = applyExchangeToolScope(plan, rangerWeaponIds);
  if (game.user?.isGM && ownsConflictPlans(state)) {
    await saveConflictPlan(state, "ranger", validatedPlan);
    const next = clone(state); next.weaponIds = { ...(next.weaponIds ?? {}), ...rangerWeaponIds }; next.locks.ranger = true; next.stage = "ready"; next.pendingActionCounts = validated.counts; next.pendingLastRangerActorId = validated.lastActorId; next.log.push(`Exchange ${next.exchange}: Ranger cards locked.`); await setPublicState(next);
  } else {
    conflictPlanIntent("submitRangerPlan", state, { plan: validatedPlan, weaponIds: rangerWeaponIds });
  }
}

async function gmHandleRangerPlan(message, state) {
  if (dispositionAllocationPending(state)) return;
  const captain = actorById(state.ranger.captainId);
  const sender = game.users.get(message.senderId);
  if (!sender || (!sender.isGM && !captain?.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER))) return;
  if (!ownsConflictPlans(state) || state.stage !== "rangerPlan" || state.id !== message.conflictId) return;
  if (state.planKeeper && (message.payload?.exchange !== state.exchange || message.payload?.revision !== Number(state.planningRevision ?? 0))) return;
  const plan = Array.isArray(message.payload?.plan) ? message.payload.plan.slice(0, 3) : [];
  if (plan.length !== 3 || plan.some(entry => !ACTIONS.includes(entry?.action))) return;
  const validated = validateRangerSequence(plan, activeConflictParticipants(state), state.actionCounts, state.lastRangerActorId);
  if (!validated.ok) return;
  const weaponIds = Object.fromEntries((state.ranger.participantIds ?? []).map(actorId => {
    const actor = actorById(actorId);
    return [actorId, validateWeaponId(actor, state, "ranger", message.payload?.weaponIds?.[actorId] ?? "")];
  }));
  const validatedPlan = applyExchangeToolScope(plan, weaponIds);
  await saveConflictPlan(state, "ranger", validatedPlan);
  const next = clone(state); next.weaponIds = { ...(next.weaponIds ?? {}), ...weaponIds }; next.locks.ranger = true; next.stage = "ready"; next.pendingActionCounts = validated.counts; next.pendingLastRangerActorId = validated.lastActorId; next.log.push(`Exchange ${next.exchange}: Ranger cards locked.`); await setPublicState(next);
}

function sideHasMissile(actor, state, side, weaponId = null) {
  const weapon = selectedConflictWeapon(actor, state, side, weaponId);
  return weapon?.kind === "gear" && ["bow", "sling"].includes(normalizedGearName(weapon.item));
}
function gearActionModifiers(actor, action, state, side, weaponId = null) {
  const selected = selectedConflictWeapon(actor, state, side, weaponId);
  let dice = 0, conditionalSuccess = 0, successPenalty = 0; const notes = [];
  if (!selected) {
    return { dice: 0, conditionalSuccess: 0, successPenalty: 0, notes: ["No active equipment benefit"], hasSword: false, swordAction: "", requirement: "", toolName: "No active equipment" };
  }
  if (selected.kind === "tool") {
    const tool = selected.tool ?? {};
    const applies = tool.action === "any" || tool.action === action;
    if (applies && tool.effect === "dice") dice += Number(tool.value ?? 0);
    if (applies && tool.effect === "success") {
      const value = Number(tool.value ?? 0);
      if (value > 0) conditionalSuccess += value;
      if (value < 0) successPenalty += Math.abs(value);
    }
    notes.push(`${selected.name}${applies && tool.effect !== "none" && Number(tool.value ?? 0) ? ` ${Number(tool.value) > 0 ? "+" : ""}${Number(tool.value)}${tool.effect === "dice" ? "D" : "s"}` : ""}${tool.special ? ` · ${tool.special}` : ""}`);
    return { dice, conditionalSuccess, successPenalty, notes, hasSword: false, swordAction: "", requirement: String(tool.requirement ?? ""), toolName: selected.name };
  }
  const weapon = selected.item;
  if (activeConflictPolicy().conflict.mode === "MG2E") {
    const swordAction = String(state.effects?.[side]?.swordActions?.[actor?.id] ?? state.effects?.[side]?.swordAction ?? "");
    const plan = familyWeaponActionPlan(weapon.name, action, { swordUsefulAction: swordAction }, activeConflictPolicy());
    return { dice: plan.dice ?? 0, conditionalSuccess: plan.conditionalSuccess ?? 0, successPenalty: 0,
      notes: plan.notes ?? [], hasSword: normalizedGearName(weapon) === "sword", swordAction, requirement: "", toolName: weapon.name };
  }
  const names = new Set(weapon ? [normalizedGearName(weapon)] : []);
  if (names.has("shield") && action === "defend") { dice += 2; notes.push("Shield +2D Defend"); }
  if (names.has("halberd")) {
    if (["attack", "defend"].includes(action)) { dice += 1; notes.push("Halberd +1D"); }
    if (["feint", "maneuver"].includes(action)) { dice -= 1; notes.push("Halberd -1D"); }
  }
  if ((names.has("whip") || names.has("hook and line"))) {
    if (action === "maneuver") { dice += 1; conditionalSuccess += 1; notes.push("Whip +1D / +1s successful Maneuver"); }
    if (action === "attack") { dice -= 1; notes.push("Whip -1D Attack"); }
  }
  if (names.has("spear")) {
    if (action === "defend") { dice += 1; notes.push("Spear +1D Defend"); }
    if (action === "feint") { conditionalSuccess += 1; notes.push("Spear +1s successful Feint"); }
  }
  if (names.has("staff") && action === "feint") { dice += 1; notes.push("Staff +1D Feint"); }
  if (names.has("bow") && action === "maneuver") { dice += 2; notes.push("Bow +2D Maneuver"); }
  if (names.has("sling") && action === "maneuver") { dice += 1; notes.push("Sling +1D Maneuver"); }
  if (names.has("axe")) {
    if (action === "attack") { conditionalSuccess += 1; notes.push("Axe +1s successful Attack"); }
    if (["defend", "feint"].includes(action)) { dice -= 1; notes.push("Axe -1D"); }
  }
  const swordAction = String(state.effects?.[side]?.swordActions?.[actor?.id] ?? state.effects?.[side]?.swordAction ?? "");
  if (names.has("sword") && swordAction === action) { dice += 1; notes.push(`Sword Useful +1D ${actionLabel(action)}`); }
  return { dice, conditionalSuccess, successPenalty, notes, hasSword: names.has("sword"), swordAction, requirement: "", toolName: weapon?.name ?? "Gear" };
}

function eligibleActionRoles(actor, state, side, action) {
  if (side === "ranger") return actor.items.filter(item => item.type === "role" && isAvailableSkill(item.name)).map(item => ({ id: item.id, name: item.name, kind: "role", rating: Number(item.system.rating ?? 0), beginnerAbility: item.system.beginnerAbility })).sort((a,b)=>a.name.localeCompare(b.name));
  if (actor?.temporaryOpposition) return [{ id: "@opposition", key: "nature", name: "Opposition pool", kind: "ability", rating: actor.system.attributes.nature.value, allowDoubleTap: false }];
  const overrideId = state.skillOverrides?.[storyModifierKey(state, side)];
  const override = overrideId ? actor?.items?.get(overrideId) : null;
  if (override?.type === "role" && isAvailableSkill(override.name)) return [{ id: override.id, name: override.name, rating: Number(override.system.rating ?? 0), kind: "role", label: `${override.name} · GM exception` }];
  const lockedLoreAction = String(state?.loreMasterActions?.[actor?.id] ?? "");
  const roleAllowed = role => String(role?.name ?? "").toLowerCase() !== "lore master" || !lockedLoreAction || lockedLoreAction === action;
  let choices = [];
  // Realm Guard creature/NPC examples sometimes substitute Nature or a creature-specific trained
  // Skill for an action. Give the GM that adjudication space instead of forcing one generic pool.
  if (side === "gm" && state.type === "fightCreature" && actor?.type === "npc") {
    choices = allTrainedRoles(actor).filter(roleAllowed).map(r => ({ id: r.id, name: r.name, rating: Number(r.system.rating ?? 0), kind: "role" }));
  } else {
    const routed = isFamilyConflictProfile() ? familyConflictActionSkills(state.type, action, activeConflictPolicy()).skills : [];
    const names = routed.length ? routed : (CONFLICT_ACTION_SKILLS[state.type]?.[action] ?? ["*"]);
    if (names.includes("*")) choices = allTrainedRoles(actor).filter(roleAllowed).map(r => ({ id: r.id, name: r.name, rating: Number(r.system.rating ?? 0), kind: "role" }));
    else {
      const lower = new Set(names.map(n => n.toLowerCase()));
      choices = actor.items.filter(i => i.type === "role" && lower.has(String(i.name).toLowerCase()) && roleAllowed(i)).map(r => ({ id: r.id, name: r.name, rating: Number(r.system.rating ?? 0), kind: "role" }));
    }
  }
  // Realm Guard permits Dunadan Nature to stand in for a typical ability when a descriptor
  // genuinely fits the fiction. The table/GM must validate the descriptor; this is not an
  // Acting Against Nature shortcut.
  const nature = Number(actor?.system?.attributes?.nature?.value ?? 0);
  const routedNature = isFamilyConflictProfile() ? familyConflictActionSkills(state.type, action, activeConflictPolicy()).skills.some(name => String(name).toLowerCase() === "nature") : false;
  const profileAllowsDescriptorNature = activeConflictPolicy().conflict?.descriptorNatureAllowed === true;
  if (nature > 0 && (profileAllowsDescriptorNature || routedNature)) choices.push({ id: "@nature", name: "Nature", label: "Nature (descriptor applies)", rating: nature, kind: "ability", key: "nature", allowDoubleTap: true });
  const roles = dedupeRoleChoices(choices.filter(choice => choice.id !== "@nature"));
  const natureChoice = choices.find(choice => choice.id === "@nature");
  return natureChoice ? [...roles, natureChoice] : roles;
}

function storyModifierKey(state,side){ return `${Number(state?.exchange ?? 1)}:${Number(state?.currentIndex ?? 0)}:${side}`; }
function storyModifierFor(state,side){ const raw=state?.gmRollModifiers?.[storyModifierKey(state,side)] ?? {}; return { dice:Number(raw.dice ?? 0), reason:String(raw.reason ?? "").trim() }; }

async function editStoryModifier(side,state){
  if(!game.user?.isGM || !state || !["gm","ranger"].includes(side)) return;
  const current=storyModifierFor(state,side);
  const result=await foundry.applications.api.DialogV2.wait({window:{title:`Realm Guard · ${side==="gm"?"GM / Opposition":"Ranger"} Story Modifier`,resizable:true},modal:false,rejectClose:false,content:`<div class="rg-gm-story-modifier"><h3>GM Story / Circumstance Modifier</h3><p>Use this only for a situational circumstance not already represented by Conditions, Maneuver or Conflict Tool effects.</p><label>Dice modifier <input type="number" name="dice" min="-20" max="20" value="${Number(current.dice)}"></label><label>Reason <input type="text" name="reason" value="${esc(current.reason)}" placeholder="e.g. Fighting in complete darkness"></label></div>`,buttons:[{action:"save",label:"Save Modifier",icon:"fa-solid fa-check",default:true,callback:(_e,b)=>({dice:Math.max(-20,Math.min(20,Number(b.form?.elements?.dice?.value ?? 0))),reason:String(b.form?.elements?.reason?.value ?? "").trim()})},{action:"clear",label:"Clear",callback:()=>({dice:0,reason:""})},{action:"cancel",label:"Cancel",callback:()=>null}]});
  if(result===null) return;
  const next=clone(state); next.gmRollModifiers={...(next.gmRollModifiers ?? {})}; next.gmRollModifiers[storyModifierKey(next,side)]=result; await setPublicState(next);
}

async function openPoolDialog({ actor, title, choices, temporaryDice = 0, gear = null, participants = [], side = "ranger", state = null, maxHelpers = null, allowTapNature = true, baseAbilityHint = "will", allowSwordChoice = false, action = "", actionObstacle = null }) {
  if (side === "ranger" && state) participants = participants.filter(id => activeConflictParticipants(state).includes(id));
  if (side === "gm" && state) participants = activeConflictParticipants(state, "gm");
  if (!choices.length) return null;
  let source = choices[0];
  if (!state?.reviewActions && (side === "ranger" || choices.length > 1)) {
    const selection = await chooseRollSource([actor], () => choices);
    if (!selection) return null;
    source = selection.source;
  }
  const story = storyModifierFor(state, side);
  const automatic = Number(temporaryDice) + Number(gear?.dice ?? 0) + Number(story.dice);
  const optionsFor = selected => {
    const isSkill = selected.kind !== "ability" && selected.id !== "@nature";
    return {
      role: actor.items.get(selected.id) ?? { id: selected.id, name: selected.name, type: isSkill ? "role" : "ability", system: { rating: selected.rating } },
      isSkill, tokenSourceIsSkill: isSkill, beginnerLuck: isSkill && Number(selected.rating) <= 0,
      beginnerAbility: beginnerAbilityKey(actor, selected, baseAbilityHint), abilityKey: isSkill ? "" : selected.key || "nature"
    };
  };
  const { role, ...sourceOptions } = optionsFor(source);
  const suggestedNames = action ? CONFLICT_ACTION_SKILLS[state?.type]?.[action] : CONFLICT_TYPES[state?.type]?.disposition?.skills;
  const suggested = choices.filter(choice => suggestedNames?.includes(choice.name)).sort((a, b) => b.rating - a.rating)[0];
  const orderedChoices = suggested ? [suggested, ...choices.filter(choice => choice.id !== suggested.id)] : choices;
  const result = await RealmGuardActorSheet._openRollDialog.call({ actor }, role, {
    obstacle: actionObstacle ?? 0, fixedObstacle: true, modifier: automatic, ...sourceOptions,
    allowHelp: participants.some(id => id !== actor.id),
    conflictContext: { title, id: state?.id ?? "", participants, maxHelpers, allowTapNature, hideObstacle: state?.reviewActions && actionObstacle == null, requirement: gear?.requirement ?? "", swordChoice: allowSwordChoice && gear?.hasSword && !gear.swordAction, actionLabel: actionLabel(action), notes: [story.reason, ...(gear?.notes ?? [])].filter(Boolean).join(" · ") },
    ...(state?.reviewActions ? { conflictSources: { title, choices: orderedChoices, suggestedId: suggested?.id, optionsFor } } : {})
  });
  if (!result) return null;
  const options = state?.reviewActions ? result.options : result;
  if (state?.reviewActions) source = result.source;
  if (!options) return null;
  return { ...options, sourceId: source.id, modifier: Number(story.dice), extra: Number(options.extraDice ?? 0), helperEntries: options.help ?? [], tapNature: allowTapNature && (source.id === "@nature" ? Boolean(options.doubleTapNature) : Boolean(options.tapNature)), natureScope: source.id === "@nature" ? options.natureUse || "within" : options.natureScope || "within", lockSword: Boolean(options.lockSword), weaponRequirementMet: options.weaponRequirementMet !== false };
}

async function executeActorPool({ actor, source, modifier = 0, extra = 0, persona = 0, traitId = null, traitMode = "help", wiseId = null, tokenPowerId = null, talentId = null, helperIds = [], helperEntries = [], temporaryDice = 0, gear = { dice: 0, conditionalSuccess: 0, successPenalty: 0, notes: [] }, label = "Conflict", contextKey = "", tapNature = false, natureScope = "within", baseAbilityHint = "will" }) {
  let rollChat = null;
  if (!claimActorRoll(actor)) return ui.notifications.warn("Realm Guard: Finish the pending chat choices for this character first.");
  try {
  const liveState = currentState();
  const helperParticipants = liveState && gmParticipants(liveState).includes(actor.id) ? activeConflictParticipants(liveState, "gm") : activeConflictParticipants(liveState);
  if (contextKey && liveState?.id === contextKey && ((liveState.stage !== "disposition" && dispositionAllocationPending(liveState)) || (liveState.ranger.participantIds.includes(actor.id) && !activeConflictParticipants(liveState).includes(actor.id)) || [...helperIds, ...helperEntries.map(entry => entry.actorId)].some(id => !helperParticipants.includes(id)))) return ui.notifications.warn("Realm Guard: Disposition changed; refresh the acting Ranger and Help choices.");
  const personaDice = Math.max(0, Math.min(3, Math.trunc(Number(persona ?? 0))));
  const isNature = source.id === "@nature" || source.kind === "ability";
  const role = !isNature ? actor.items.get(source.id) : null;
  const trainedBase = source.id === "@nature" ? Number(source.overrideRating ?? source.rating ?? actor.system.attributes?.nature?.value ?? 0) : (source.kind === "ability" ? Number(source.rating ?? actor.system.attributes?.[source.key]?.value ?? 0) : Number(role?.system.rating ?? source.rating ?? 0));
  const beginnerLuck = !isNature && trainedBase <= 0;
  if (beginnerLuck && !isFamilyConflictProfile() && conditionActive(actor, "Afraid")) return ui.notifications.warn("Realm Guard: Afraid characters cannot use Beginner's Luck in a Conflict.");
  const blAbilityKey = beginnerLuck ? beginnerAbilityKey(actor, source, baseAbilityHint) : "";
  const blAbilityBase = beginnerLuck ? Math.max(0, Number(actor.system.attributes?.[blAbilityKey]?.value ?? 0)) : 0;
  if (beginnerLuck && blAbilityBase <= 0) return ui.notifications.warn(`Realm Guard: ${blAbilityKey === "health" ? "Health" : "Will"} is 0; Beginner's Luck cannot be used.`);
  const power = actor._tokenPowerUse?.(tokenPowerId, source.name, { isSkill: !isNature }) ?? null;
  if (tokenPowerId && !power) return ui.notifications.warn("Realm Guard: That Token of Power is spent, unavailable, or does not match the selected conflict Skill/use.");
  const talentUse = activeConflictPolicy().presentation.showTalents ? resolveTalentUse(actor, talentId, source.name, { isSkill: !isNature, contextKey }) : null;
  if (talentId && !talentUse) return ui.notifications.warn("Realm Guard: That Talent is used, unavailable, or does not match the selected conflict Skill/Ability.");
  const conditionData = actor._activeConditionRollData?.(source.name, { isSkill: !isNature }) ?? { dice: 0, active: [] };
  const committedHelpers=(helperEntries ?? []).filter(entry=>entry?.actorId);
  const assist = actor._rollAssist?.({ traitId, wiseId, traitMode, versus: false, help: committedHelpers }) ?? { traitDice: 0, trait: null, wise: null };
  if(committedHelpers.length) helperIds=committedHelpers.map(entry=>entry.actorId);
  const helpDice = helperIds.length;
  const fresh = beginnerLuck ? (conditionData.active ?? []).find(c => String(c.name ?? "").trim().toLowerCase() === "fresh") : null;
  const freshDice = fresh ? Math.max(0, Number(fresh.system?.rollModifier ?? 1)) : 0;
  const preHalfConditionDice = Number(conditionData.dice ?? 0) - freshDice;
  const directNatureSource = source.id === "@nature" || String(source.key ?? "") === "nature";
  if (tapNature && directNatureSource && source.allowDoubleTap === false) return ui.notifications.warn("Realm Guard: Double-Tap Nature is unavailable because the Nature descriptors do not apply to this direct Nature test.");
  if (tapNature && directNatureSource && String(natureScope || "within") !== "within") return ui.notifications.warn("Realm Guard: Double-Tapping Nature is only available while acting within Nature descriptors.");
  const natureTapDice = tapNature ? Math.max(0, Number(actor.system.attributes?.nature?.value ?? 0)) : 0;
  const totalPersonaCost = personaDice + (tapNature ? 1 : 0);
  const personaAvailable = Math.max(0, Number(actor.system.resources?.persona?.value ?? 0));
  if (totalPersonaCost > personaAvailable) return ui.notifications.warn(`Realm Guard: This conflict roll requires ${totalPersonaCost} Persona.`);

  const commonPre = Number(modifier) + Number(extra) + Number(temporaryDice) + Number(gear.dice ?? 0) + Number(assist.traitDice ?? 0) + Number(power?.diceBonus ?? 0) + Number(talentUse?.diceBonus ?? 0) + helpDice;
  let preHalf = null, beginnerDice = null;
  let pool;
  if (beginnerLuck) {
    const fullWiseDice = Number(Boolean(assist.usesLegacyWise)) * Number(assist.wiseDice ?? 0) + Number(Boolean(assist.wiseHelp));
    preHalf = Math.max(0, blAbilityBase + commonPre - Number(assist.traitPoolDice ?? 0) - fullWiseDice + preHalfConditionDice);
    beginnerDice = Math.ceil(preHalf / 2);
    pool = Math.max(0, beginnerDice + Number(assist.traitPoolDice ?? 0) + personaDice + freshDice + natureTapDice + fullWiseDice);
  } else {
    pool = Math.max(0, trainedBase + commonPre + Number(conditionData.dice ?? 0) + personaDice + natureTapDice);
  }
  if (pool < 1) return ui.notifications.warn("Realm Guard: Conflict dice pool is 0 after all modifiers.");
  if (totalPersonaCost) {
    const spent = await spendRollResource(actor, "persona", totalPersonaCost, { reason: `${label} conflict roll${tapNature ? " · Tap Nature" : ""}` });
    if (spent && !spent.ok) return ui.notifications.warn(`Realm Guard: ${spent.reason}`);
  }
  const roll = await new Roll(`${pool}d6`).evaluate();
  await actor._commitTraitBenefit?.(assist);
  await actor._commitTokenPowerUse?.(power);
  if (talentUse?.talent && !talentUse.reroll) await commitTalentUse(talentUse);
  let baseFaces = roll.dice.flatMap(d => d.results.map(r => r.result));
  const initialFaces = [...baseFaces];
  rollChat = await beginRollChat(actor, `${label} · ${source.name}`, baseFaces);
  await rollChat.message.update({"flags.realm-guard.conflictRoll":true,"flags.realm-guard.conflictId":contextKey,"flags.realm-guard.stepRevision":Number(currentState()?.stepRevision??0)});
  assist.chatDecision = rollChat; assist.talentUse = talentUse;
  const wise = assist.wise ?? (wiseId ? actor.items.get(wiseId) : null);
  const wiseResult = actor._applyWiseReroll ? await actor._applyWiseReroll(baseFaces, wise, assist) : { faces: baseFaces, rerollFaces: [], rerolledIndexes: [] };
  baseFaces = wiseResult.faces;
  const tokenResult = actor._applyTokenPowerReroll ? await actor._applyTokenPowerReroll(baseFaces, power, wiseResult.rerolledIndexes ?? [], rollChat) : { faces: baseFaces, rerollFaces: [], rerolledIndexes: [] };
  baseFaces = tokenResult.faces;
  const sixes = baseFaces.filter(v => v === 6).length;
  let fateFaces = [], fateSpent = false;
  if (sixes > 0 && Number(actor.system.resources?.fate?.value ?? 0) > 0 && actor._askFateAfterSixes) {
    fateSpent = await actor._askFateAfterSixes({ chatDecision: rollChat, roleName: `${label} · ${source.name}`, sixCount: sixes });
    if (fateSpent) { fateFaces = await actor._explodeSixes(baseFaces); await spendRollResource(actor, "fate", 1, { reason: `${label} conflict Fate` }); }
  }
  const faces = baseFaces.concat(fateFaces);
  if (fateFaces.length) await rollChat.animate("Fate dice", fateFaces);
  const earnedChecks = Number(await actor._awardTraitChecks?.(assist) ?? 0);
  const result = { earnedChecks,
    chatMessageId: rollChat.message.id, actorId: actor.id, sourceId: source.id, roleId: isNature ? null : source.id, abilityKey: isNature ? (source.key ?? "nature") : null, skillName: source.name,
    base: beginnerLuck ? blAbilityBase : trainedBase, pool, faces, beginnerLuck, beginnerAbilityKey: blAbilityKey, preHalf, beginnerDice,
    initialFaces, wiseRerolledIndexes: wiseResult.wiseRerolledIndexes ?? [], wisePersonaSpent: Number(wiseResult.personaSpent ?? 0),
    rerollFaces: wiseResult.rerollFaces ?? [], talentRerollFaces: wiseResult.talentRerollFaces ?? [], tokenPowerRerollFaces: tokenResult.rerollFaces ?? [],
    fateFaces, fateSpent, personaSpent: totalPersonaCost + Number(wiseResult.personaSpent ?? 0),
    successes: faces.filter(v => v >= 4).length, conditionalSuccess: Math.max(0, Number(gear.conditionalSuccess ?? 0)), successPenalty: Math.max(0, Number(gear.successPenalty ?? 0)),
    traitSuccessLevel3: !isFamilyConflictProfile() && Number(assist?.traitStatus?.level ?? 0) === 3 && assist?.traitMode === "help", traitName: assist?.trait?.name ?? "",
    tokenPowerId: power?.token?.id ?? null, tokenPowerName: power?.token?.name ?? "", tokenPowerLevel: power?.level ?? 0, tokenPowerManual: Boolean(power?.manual), tokenPowerLink: power?.linkSummary ?? "",
    talentId: talentUse?.talent?.id ?? null, talentName: talentUse?.talent?.name ?? "", talentDice: Number(talentUse?.diceBonus ?? 0), talentManual: Boolean(talentUse?.manual), talentEffect: talentUse?.talent ? talentEffectSummary(talentUse.talent) : "",
    helperIds, helpers: committedHelpers, helpDice, modifier: Number(modifier), extra: Number(extra), temporaryDice: Number(temporaryDice), gearDice: Number(gear.dice ?? 0), gearNotes: gear.notes ?? [], conditionDice: Number(conditionData.dice ?? 0), traitDice: Number(assist.traitDice ?? 0),
    natureTap: Boolean(tapNature), natureTapDice, natureScope: String(natureScope || "within")
  };
  await rollChat.finish(choices => compactRollCard({
    title: `${label} · ${source.name}`, kind: "Conflict", pool,
    support: conflictRollDetailsHtml(result) + choices,
    history: conflictDiceHistory(result), faces,
    outcome: `<div class="rg-roll-card-tally"><b>${result.successes} successes</b><small>Conflict resolution pending</small></div>`
  }));
  return result;
  } catch (error) { await rollChat?.interrupt(); throw error; } finally { releaseActorRoll(actor); }

}

async function chooseGmDispositionMethod(actor, state, defaultBaseKey) {
  const nature = Math.max(0, Number(actor.system.attributes?.nature?.value ?? 0));
  return await foundry.applications.api.DialogV2.wait({
    window: { title: "Realm Guard · Optional Opposition Disposition", resizable: true }, position: { width: 560 }, modal: false, rejectClose: false,
    render: (_event, dialog) => {
      const root = dialog.element?.querySelector(".rg-disposition-method"); if (!root) return;
      const method = root.querySelector("[name=method]");
      const update = () => {
        root.querySelector("[name=fixed]").closest("label").hidden = !["fixed", "manual"].includes(method.value);
        root.querySelector("[name=helpers]").closest("label").hidden = method.value !== "fixed";
        root.querySelector("[name=natureHalf]").closest("label").hidden = method.value !== "nature";
      }; method.addEventListener("change", update); update();
    },
    content: `<div class="rg-disposition-method"><h3>How is opposition Disposition generated?</h3><label>Method <select name="method" data-rg-help-label="Starting Disposition Method"><option value="calculated">Calculated Skill roll + Base Ability</option><option value="nature" ${nature ? "" : "disabled"}>Nature roll + Nature</option><option value="fixed">Fixed creature Disposition + supporting NPCs</option><option value="manual">Manual final Disposition</option></select></label><label>Fixed / Manual value <input type="number" name="fixed" min="1" max="999" value="1"></label><label>Supporting NPCs / mooks <input type="number" name="helpers" min="0" max="99" value="0"><small>Fixed method: +1 Disposition per supporting NPC. Manual uses the exact entered final value.</small></label><label class="rg-conflict-inline-choice"><input type="checkbox" name="natureHalf"> Nature descriptors do not apply — use half Nature for both roll pool and Nature base</label><p><small>Calculated uses the normal Conflict Skill and ${esc(defaultBaseKey)} base. Untrained Skills automatically use Beginner's Luck.</small></p></div>`,
    buttons: [{ action: "continue", label: "Continue", default: true, callback: (_e,b) => ({ method: String(b.form?.elements?.method?.value ?? "calculated"), fixed: Math.max(1, Number(b.form?.elements?.fixed?.value ?? 1)), helpers: Math.max(0, Number(b.form?.elements?.helpers?.value ?? 0)), natureHalf: Boolean(b.form?.elements?.natureHalf?.checked) }) }, { action: "cancel", label: "Cancel", callback: () => null }]
  });
}

async function postStartingDispositionChat(state, payload) {
  const sideLabel = payload.side === "gm" ? "GM / Opposition" : "Rangers";
  const roll = payload.roll;
  const method = payload.method ?? "calculated";
  const penaltyText = payload.penaltyNames?.length ? ` · Conditions −${payload.penalty}: ${payload.penaltyNames.map(esc).join(", ")}` : "";
  let math = "";
  if (roll) {
    const bl = roll.beginnerLuck ? `<br><b>Beginner's Luck:</b> ${esc((roll.beginnerAbilityKey || "will").toUpperCase())} pre-pool ${Number(roll.preHalf ?? 0)}D → half/round up ${Number(roll.beginnerDice ?? 0)}D` : "";
    const tap = roll.natureTap ? ` · Tap Nature +${Number(roll.natureTapDice ?? 0)}D` : "";
    const rolled = Number(roll.successes ?? 0);
    const traitS = roll.traitSuccessLevel3 ? ` · ${esc(roll.traitName || "Trait")} +1s` : "";
    const effective = Number(payload.dispositionRollSuccesses ?? rolled + (roll.traitSuccessLevel3 ? 1 : 0));
    math = `<div class="rg-disposition-breakdown"><div><b>Roll Pool</b><strong>${Number(roll.pool ?? 0)}D</strong></div><div><b>Rolled Successes</b><strong>${rolled}</strong></div><div><b>Effective Successes</b><strong>${effective}</strong></div><div><b>Base ${esc(String(payload.baseKey || "ability").toUpperCase())}</b><strong>+${Number(payload.baseValue ?? 0)}</strong></div></div><div class="rg-disposition-dice">${diceFacesHtml(roll.faces ?? [])}</div>${tap ? `<p class="rg-disposition-note">${tap.replace(/^ · /, "")}</p>` : ""}${traitS ? `<p class="rg-disposition-note">${traitS.replace(/^ · /, "")}</p>` : ""}${Number(payload.enmityDispositionSuccess ?? 0) ? `<p class="rg-disposition-note"><b>Enmity Clause:</b> +${Number(payload.enmityDispositionSuccess)}s to opposition disposition.</p>` : ""}${penaltyText ? `<p class="rg-disposition-note">${penaltyText.replace(/^ · /, "")}</p>` : ""}${bl ? `<p class="rg-disposition-note">${bl.replace(/^<br>/, "")}</p>` : ""}`;
  } else {
    math = `<div class="rg-disposition-breakdown"><div><b>${method === "manual" ? "Manual final" : "Fixed base"}</b><strong>${Number(payload.fixedBase ?? payload.disposition ?? 0)}</strong></div>${method === "fixed" ? `<div><b>Supporting NPCs</b><strong>+${Number(payload.helperBonus ?? 0)}</strong></div>` : ""}${payload.penalty ? `<div><b>Condition penalty</b><strong>−${Number(payload.penalty)}</strong></div>` : ""}</div>${payload.penaltyNames?.length ? `<p class="rg-disposition-note">Conditions: ${payload.penaltyNames.map(esc).join(", ")}</p>` : ""}`;
  }
  await conflictChat({ content: `<div class="realm-guard rg-conflict-chat rg-disposition-chat rg-conflict-readable-card"><div class="rg-custom-chat-tag">STARTING DISPOSITION · ${esc(sideLabel.toUpperCase())}</div><h3>${esc(state.name)} · ${esc(conflictTypeLabel(state.type))}</h3><div class="rg-conflict-method-label">Method: <b>${esc(String(method).replace(/^./, c => c.toUpperCase()))}</b></div>${math}<div class="rg-disposition-total"><small>STARTING DISPOSITION</small><strong>${Number(payload.disposition ?? 0)}</strong></div></div>` });
}

const dispositionDialogs = new Set();
const dispositionReplies = new Map();
async function rollDisposition(side,state,options=null) {
  const latest=currentState(),key=`${state.id}:${side}`;
  if(latest?.id!==state.id||latest.stage!=="disposition"||latest[side]?.disposition?.rolled||latest[side]?.disposition?.pendingRoll||dispositionDialogs.has(key))return;
  dispositionDialogs.add(key);try{return await rollDispositionNow(side,latest,options);}finally{dispositionDialogs.delete(key);}
}
async function rollDispositionNow(side, state, options = null) {
  if (state.stage !== "disposition") return;
  if (side === "gm" && !canControlSide(state,"gm")) return;
  if (side === "ranger" && !canCaptainControl(state)) return;
  const actor = side === "gm" ? actorById(state.gm.captainId || gmActingId(state)) : actorById(state.ranger.captainId);
  if (!actor) return;
  const dispositionPolicy = isFamilyConflictProfile() ? familyConflictDispositionPlan(state.type, activeConflictPolicy()) : null;
  let baseKey = state.type === "other"
    ? (state.otherBaseKey || "health")
    : String(dispositionPolicy?.bases?.[0] ?? CONFLICT_TYPES[state.type]?.disposition?.base ?? "health").toLowerCase();
  let method = side === "gm" ? String(options?.method ?? "calculated") : "calculated", methodOptions = side === "gm" ? options : null;
  if (["fixed", "manual"].includes(method)) {
    const penaltyData = method === "manual" ? { value: 0, names: [] } : dispositionPenaltyForSide(state, side, baseKey);
    const fixedBase = Math.max(1, Number(methodOptions.fixed ?? 1));
    const helperBonus = method === "fixed" ? Math.max(0, Number(methodOptions.helpers ?? 0)) : 0;
    const enmity = method === "fixed" ? enmityDispositionBonus(state, side) : { successes: 0, rangerIds: [] };
    const disposition = method === "manual" ? fixedBase : Math.max(1, fixedBase + helperBonus + Number(enmity.successes ?? 0) - penaltyData.value);
    const payload = { side, disposition, baseKey, baseValue: 0, penalty: penaltyData.value, penaltyNames: penaltyData.names, roll: null, method, fixedBase, helperBonus, enmityDispositionSuccess: Number(enmity.successes ?? 0), enmityRangerIds: enmity.rangerIds ?? [] };
    return gmApplyDisposition(payload, state);
  }

  let choices = [];
  let natureHalf = false;
  if (method === "nature") {
    const fullNature = Math.max(0, Number(actor.system.attributes?.nature?.value ?? 0));
    natureHalf = Boolean(methodOptions?.natureHalf);
    const natureValue = natureHalf ? Math.ceil(fullNature / 2) : fullNature;
    if (natureValue <= 0) return ui.notifications.warn("Realm Guard: This opposition has no usable Nature.");
    choices = [{ id: "@nature", name: natureHalf ? "Nature (half — descriptors do not apply)" : "Nature", rating: natureValue, kind: "ability", key: "nature", overrideRating: natureValue, allowDoubleTap: !natureHalf }];
    baseKey = "nature";
  } else {
    const names = dispositionPolicy?.skills?.length ? dispositionPolicy.skills : (CONFLICT_TYPES[state.type]?.disposition?.skills ?? []);
    if (state.type === "other") choices = actor.items.filter(i => i.type === "role").map(r => ({ id: r.id, name: r.name, rating: Number(r.system.rating ?? 0), beginnerAbility: r.system.beginnerAbility, kind: "role" }));
    else {
      const wanted = new Set(names.map(n => n.toLowerCase()));
      choices = actor.items.filter(i => i.type === "role" && wanted.has(String(i.name).toLowerCase())).map(r => ({ id: r.id, name: r.name, rating: Number(r.system.rating ?? 0), beginnerAbility: r.system.beginnerAbility, kind: "role" }));
    }
    choices = dedupeRoleChoices(choices);
  }
  if (side === "ranger") choices = actor.items.filter(item => item.type === "role" && isAvailableSkill(item.name)).map(item => ({ id: item.id, name: item.name, kind: "role", rating: Number(item.system.rating ?? 0), beginnerAbility: item.system.beginnerAbility })).sort((a,b)=>a.name.localeCompare(b.name));
  if (actor.temporaryOpposition && method === "calculated") choices = [{ id: "@opposition", key: baseKey, name: "Opposition pool", kind: "ability", rating: actor.system.attributes[baseKey].value }];
  if (!choices.length) return ui.notifications.warn(`Realm Guard: ${actor.name} has no matching Conflict Skill. Add the canonical Skill to the NPC or use Manual/Fixed opposition Disposition.`);
  const fullBase = Number(actor.system.attributes?.[baseKey]?.value ?? 0);
  const baseValue = method === "nature" && natureHalf ? Math.ceil(fullBase / 2) : fullBase;
  const dialog = await openPoolDialog({ actor, title: `${side === "gm" ? "GM" : "Ranger"} Starting Disposition`, choices, participants: side === "ranger" ? state.ranger.participantIds : [], side, state, allowTapNature: !(method === "nature" && natureHalf), baseAbilityHint: baseKey });
  if (!dialog) return;
  const source = choices.find(c => c.id === dialog.sourceId) ?? choices[0];
  if (source?.overrideRating != null) source.rating = Number(source.overrideRating);
  const live=currentState();if(live?.id!==state.id||live.stage!=="disposition"||live[side]?.disposition?.rolled)return;
  const claimToken=foundry.utils.randomID();
  if(!await reserveDispositionRoll(side,state,claimToken))return ui.notifications.warn("This team Disposition roll is already in progress or complete.");
  try {
  const roll = await executeActorPool({ actor, source, modifier: dialog.modifier, extra: dialog.extra, persona: dialog.persona, traitId: dialog.traitId, traitMode: dialog.traitMode, wiseId: dialog.wiseId, tokenPowerId: dialog.tokenPowerId, talentId: dialog.talentId, helperIds: dialog.helperIds, helperEntries: dialog.helperEntries, label: "Starting Disposition", contextKey: state.id, tapNature: dialog.tapNature, natureScope: dialog.natureScope, baseAbilityHint: baseKey });
  if (!roll) return;
  if (roll.natureTap && roll.natureScope === "against") await actor._applyNatureTax?.(1, `Starting Disposition · ${state.name}`);
  const penaltyData = dispositionPenaltyForSide(state, side, baseKey);
  // Starting Disposition is an Ob 0-style successful test: Level 3 Trait +1s therefore
  // applies to the rolled successes before the full disposition base is added.
  const enmity = enmityDispositionBonus(state, side);
  const dispositionRollSuccesses = Number(roll.successes ?? 0) + (roll.traitSuccessLevel3 ? 1 : 0) + Number(enmity.successes ?? 0);
  const disposition = Math.max(1, baseValue + dispositionRollSuccesses - penaltyData.value);
  const payload = { side, disposition, claimToken, baseKey, baseValue, penalty: penaltyData.value, penaltyNames: penaltyData.names, roll, method, natureHalf, dispositionRollSuccesses, enmityDispositionSuccess: Number(enmity.successes ?? 0), enmityRangerIds: enmity.rangerIds ?? [] };
  if (game.user?.isGM) await gmApplyDisposition(payload, state);
  else game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: "submitDisposition", conflictId: state.id, senderId: game.user.id, payload });
  } finally {
    if(isPrimaryConflictGm())await releaseDispositionRoll({side,claimToken},state,game.user);
    else game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"releaseDispositionRoll",conflictId:state.id,senderId:game.user.id,payload:{side,claimToken}});
  }
}

async function gmApplyDisposition(payload, state = currentState()) {
  if(game.user?.isGM&&!isPrimaryConflictGm()){game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"submitDisposition",conflictId:state.id,senderId:game.user.id,payload});return;}
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state?.id || latest?.[payload.side]?.disposition?.rolled) return;
    if(latest[payload.side]?.disposition?.pendingRoll && latest[payload.side].disposition.pendingRoll.token!==payload.claimToken)return;
    return gmApplyDispositionNow(payload, latest);
  });
}
async function gmApplyDispositionNow(payload, state) {
  if (!game.user?.isGM || !state || state.stage !== "disposition") return;
  const side = payload.side; if (!["gm","ranger"].includes(side)) return;
  const next = clone(state); const d = Math.max(1, Number(payload.disposition ?? 1));
  next[side].disposition = { start: d, current: d, rolled: true, roll: payload.roll, baseKey: payload.baseKey, baseValue: payload.baseValue, penalty: payload.penalty, penaltyNames: payload.penaltyNames ?? [], method: payload.method ?? "calculated", helperBonus: payload.helperBonus ?? 0 };
  next.log.push(`${side === "gm" ? "GM" : "Rangers"} starting disposition: ${d} (${payload.method ?? "calculated"}).`);
  if (next.gm.disposition.rolled && next.ranger.disposition.rolled) next.stage = afterDispositionStage(next);
  await setPublicState(next);
  await postStartingDispositionChat(next, payload);
}

async function restartUnrevealedPlanning(state) {
  if (!game.user?.isGM || !["rangerPlan", "ready"].includes(state.stage) || state.currentIndex || state.revealed?.length) return;
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Restart card planning?" },
    content: "<p>Use this if the GM browser that locked the cards is unavailable. Both sides will choose their cards again. Goals, Disposition and equipment are kept.</p>",
    modal: false
  });
  if (!confirmed) return;
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state.id || latest.stateRevision !== state.stateRevision) return;
    const next = clone(latest);
    delete next.planKeeper;
    next.stage = "gmPlan";
    next.locks = { gm: false, ranger: false };
    next.planningRevision = Number(next.planningRevision ?? 0) + 1;
    next.pendingActionCounts = null;
    next.pendingLastRangerActorId = null;
    draftPlans.delete(next.id);
    lockedPlanCache.delete(next.id);
    await setPrivateState({ ...privateState(), conflictId: next.id, exchange: next.exchange, gmPlan: [], rangerPlan: [] });
    await setPublicState(next);
  });
}

async function revealCurrentAction(state) {
  if (!game.user?.isGM || state.stage !== "ready") return;
  if (!ownsConflictPlans(state)) return;
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state.id || latest.stage !== "ready" || latest.exchange !== state.exchange
      || latest.currentIndex !== state.currentIndex || latest.planningRevision !== state.planningRevision) return;
    return revealConflictActionNow(latest);
  });
}
async function revealConflictActionNow(state) {
  if (dispositionAllocationPending(state)) return;
  const { gmPlan, rangerPlan } = storedConflictPlans(state);
  let gmEntry = gmPlan?.[state.currentIndex];
  let rangerEntry = rangerPlan?.[state.currentIndex];
  const activeOpponents = activeConflictParticipants(state, "gm");
  if (gmEntry && !activeOpponents.includes(gmEntry.actorId || state.gm.actorId)) {
    const replacement = activeOpponents.length === 1 ? activeOpponents[0] : await foundry.applications.api.DialogV2.wait({
      window: { title: "Assign active Opposition participant" },
      content: `<select name="actorId">${activeOpponents.map(id => `<option value="${id}">${esc(actorById(id)?.name ?? id)}</option>`).join("")}</select>`,
      rejectClose: false, buttons: [
        { action: "assign", label: "Assign", callback: (_event, button) => button.form.elements.actorId.value },
        { action: "cancel", label: "Cancel", callback: () => null }
      ]
    });
    if (!activeOpponents.includes(replacement)) return;
    gmEntry = { ...gmEntry, actorId: replacement, weaponId: weaponDraftFor(actorById(replacement), state, "gm") };
    gmPlan[state.currentIndex] = gmEntry;
    await saveConflictPlan(state, "gm", gmPlan);
  }
  const activeIds = activeConflictParticipants(state);
  const previousActor = state.revealed?.find(row => Number(row.index) === Number(state.currentIndex) - 1)?.rangerActorId ?? state.lastRangerActorId;
  if (rangerEntry && (!activeIds.includes(rangerEntry.actorId) || activeIds.length > 1 && rangerEntry.actorId === previousActor)) {
    const ids = activeIds.filter(id => activeIds.length === 1 || id !== previousActor);
    const replacement = ids.length === 1 ? ids[0] : await foundry.applications.api.DialogV2.wait({ window: { title: "Assign active acting Ranger", resizable: true }, content: `<p>The active team changed. Assign this card to a remaining Ranger without taking two actions in a row.</p><select name="actorId">${ids.map(id => `<option value="${id}">${esc(actorById(id)?.name ?? id)}</option>`).join("")}</select>`, modal: false, rejectClose: false, buttons: [{ action: "assign", label: "Assign Ranger", callback: (_e,b) => b.form.elements.actorId.value }, { action: "cancel", label: "Cancel", callback: () => null }] });
    if (!replacement || !ids.includes(replacement)) return;
    rangerEntry = { ...rangerEntry, actorId: replacement, weaponId: weaponDraftFor(actorById(replacement), state, "ranger") };
    rangerPlan[state.currentIndex] = rangerEntry;
    await saveConflictPlan(state, "ranger", rangerPlan);
  }
  if (!gmEntry?.action || !rangerEntry?.action) {
    ui.notifications.warn("Realm Guard: This GM client could not load both locked plans. Reopen the Conflict in the GM browser that locked the cards, or use Back to restore an earlier step.");
    return;
  }
  const gmActor = actorById(gmEntry.actorId || state.gm.actorId); const rangerActor = actorById(rangerEntry.actorId);
  const gmWeaponId = validateWeaponId(gmActor, state, "gm", gmEntry.weaponId ?? "");
  const rangerWeaponId = validateWeaponId(rangerActor, state, "ranger", rangerEntry.weaponId ?? "");
  const gmOwnMissile = sideHasMissile(gmActor, state, "gm", gmWeaponId);
  const rangerOwnMissile = sideHasMissile(rangerActor, state, "ranger", rangerWeaponId);
  const gmMode = interactionMode(gmEntry.action, rangerEntry.action, { ownMissile: gmOwnMissile, opponentMissile: rangerOwnMissile });
  const rangerMode = interactionMode(rangerEntry.action, gmEntry.action, { ownMissile: rangerOwnMissile, opponentMissile: gmOwnMissile });
  try {
    Hooks.callAll("realmGuardLegacyConflictInteraction", { conflictId: state.id, side: "gm", ownAction: gmEntry.action, opponentAction: rangerEntry.action, ownMissile: gmOwnMissile, opponentMissile: rangerOwnMissile, legacyMode: gmMode });
    Hooks.callAll("realmGuardLegacyConflictInteraction", { conflictId: state.id, side: "ranger", ownAction: rangerEntry.action, opponentAction: gmEntry.action, ownMissile: rangerOwnMissile, opponentMissile: gmOwnMissile, legacyMode: rangerMode });
  } catch (_error) { /* M6 shadow observer must never interrupt Conflict */ }
  const next = clone(state);
  next.revealed = [...(next.revealed ?? []).filter(r => r.index !== next.currentIndex), { index: next.currentIndex, gmActorId: gmEntry.actorId || next.gm.actorId, gmAction: gmEntry.action, rangerAction: rangerEntry.action, rangerActorId: rangerEntry.actorId, gmWeaponId, rangerWeaponId, gmMode, rangerMode, resultText: "" }];
  next.pendingLastRangerActorId = rangerPlan[2]?.actorId ?? next.pendingLastRangerActorId;
  next.rolls = { gm: gmMode === "trumped" ? { trumped: true, successes: 0 } : null, ranger: rangerMode === "trumped" ? { trumped: true, successes: 0 } : null };
  next.stage = "action";
  next.log.push(`Action ${next.currentIndex + 1}: ${actionLabel(gmEntry.action)} vs ${actionLabel(rangerEntry.action)}.`);
  await setPublicState(next);
  // If both actions are trumped (should not occur in the legal matrix), resolve defensively.
  if (!next.reviewActions && next.rolls.gm?.trumped && next.rolls.ranger?.trumped) await gmResolveCurrentPair(next);
}

async function rollCurrentAction(side, state) {
  const pair = currentPair(state); if (!pair || state.stage !== "action" || !canSideRoll(state, side)) return;
  const actor = side === "gm" ? actorById(gmActingId(state)) : actorById(pair.rangerActorId); if (!actor) return;
  if (side === "ranger" && !activeConflictParticipants(state).includes(actor.id)) return ui.notifications.warn("Realm Guard: This Ranger has no Disposition and cannot act.");
  const action = side === "gm" ? pair.gmAction : pair.rangerAction;
  const mode = side === "gm" ? pair.gmMode : pair.rangerMode; if (mode === "trumped") return;
  const choices = eligibleActionRoles(actor, state, side, action);
  const tactical = Number(state.effects?.[side]?.nextDice ?? 0);
  const actionWeaponId = side === "gm" ? pair.gmWeaponId : pair.rangerWeaponId;
  const gear = gearActionModifiers(actor, action, state, side, actionWeaponId);
  const opposingAction = side === "gm" ? pair.rangerAction : pair.gmAction;
  const actionObstacle = mode === "independent" ? independentObstacle(action, opposingAction) : null;
  const dialog = await openPoolDialog({ actor, title: `${actionLabel(action)} · ${mode === "versus" ? "Versus" : "Independent"}`, choices, temporaryDice: tactical, gear, participants: side === "ranger" ? state.ranger.participantIds : [], side, allowSwordChoice: ["fight", "fightCreature"].includes(state.type), state, action, actionObstacle, maxHelpers: side === "ranger" ? 2 : null, allowTapNature: true });
  if (!dialog) return;
  const latestAction=currentState();if(latestAction?.id!==state.id||latestAction.stage!=="action"||latestAction.exchange!==state.exchange||latestAction.currentIndex!==state.currentIndex||latestAction.rolls?.[side]||!canSideRoll(latestAction,side))return ui.notifications.warn("The Conflict step changed. Open the current action again.");
  if (dialog.lockSword && gear.hasSword && !gear.swordAction) gear.dice += 1;
  if (gear.requirement && !dialog.weaponRequirementMet) { gear.dice = 0; gear.conditionalSuccess = 0; gear.successPenalty = 0; gear.notes = [`${gear.toolName}: requirement not met — no bonus`]; }
  const swordUsefulAction = dialog.lockSword ? action : String(state.effects?.[side]?.swordActions?.[actor.id] ?? state.effects?.[side]?.swordAction ?? gear.swordAction ?? "");
  const liveGear = evaluateM5ConflictToolLiveHandoff({ actor, state, side, toolId: actionWeaponId, action, legacy: gear, requirementMet: dialog.weaponRequirementMet, swordUsefulAction });
  const source = choices.find(c => c.id === dialog.sourceId) ?? choices[0];
  const roll = await executeActorPool({ actor, source, modifier: dialog.modifier, extra: dialog.extra, persona: dialog.persona, traitId: dialog.traitId, traitMode: dialog.traitMode, wiseId: dialog.wiseId, tokenPowerId: dialog.tokenPowerId, talentId: dialog.talentId, helperIds: dialog.helperIds, helperEntries: dialog.helperEntries, temporaryDice: tactical, gear: liveGear, label: actionLabel(action), contextKey: state.id, tapNature: dialog.tapNature, natureScope: dialog.natureScope });
  if (!roll) return;
  roll.lockSwordAction = dialog.lockSword ? action : "";
  const message = { side, roll, exchange: state.exchange, actionIndex: state.currentIndex };
  if (game.user?.isGM && ownsConflictPlans(state)) await gmApplyActionRoll(message, state);
  else game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: "submitActionRoll", conflictId: state.id, senderId: game.user.id, payload: message });
}

async function gmApplyActionRoll(payload, state = currentState(), sender = null) {
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state?.id || latest.exchange !== state.exchange || latest.currentIndex !== state.currentIndex) return;
    if (payload.exchange != null && payload.exchange !== latest.exchange || payload.actionIndex != null && payload.actionIndex !== latest.currentIndex) return;
    if (sender && (payload.exchange == null || payload.actionIndex == null)) return;
    return gmApplyActionRollNow(payload, latest, sender);
  });
}
async function gmApplyActionRollNow(payload, state, sender = null) {
  if (!game.user?.isGM || !state || state.stage !== "action") return;
  const side = payload.side; if (!['gm','ranger'].includes(side) || state.rolls?.[side]) return;
  const pair = currentPair(state); if (!pair) return;
  if (sender && side === "gm" && !sender.isGM && (!state.gm.captainId || !actorById(gmActingId(state))?.testUserPermission(sender,CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER))) return;
  if (payload.roll?.actorId !== (side === "gm" ? gmActingId(state) : pair.rangerActorId)) return;
  if (dispositionAllocationPending(state)) return;
  const actorId = side === "gm" ? gmActingId(state) : pair.rangerActorId;
  const activeIds = activeConflictParticipants(state, side);
  if (!activeIds.includes(actorId) || (payload.roll?.helperIds ?? []).some(id => !activeIds.includes(id))) return;
  if (side === "ranger" && sender) {
    const actor = actorById(pair.rangerActorId); if (!actor?.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) return;
  }
  const next = clone(state);
  if (String(payload.roll?.skillName ?? "").toLowerCase() === "lore master") {
    const actorId = payload.roll?.actorId;
    const action = side === "gm" ? pair.gmAction : pair.rangerAction;
    const locked = String(next.loreMasterActions?.[actorId] ?? "");
    if (locked && locked !== action) return ui.notifications.warn(`Realm Guard: Lore Master is already assigned to ${actionLabel(locked)} in this conflict.`);
    next.loreMasterActions = { ...(next.loreMasterActions ?? {}), [actorId]: action };
  }
  next.rolls[side] = payload.roll;
  if (payload.roll?.lockSwordAction) {
    const actorId = payload.roll?.actorId;
    next.effects[side].swordActions = { ...(next.effects[side].swordActions ?? {}) };
    if (actorId && !next.effects[side].swordActions[actorId]) next.effects[side].swordActions[actorId] = payload.roll.lockSwordAction;
  }
  // Tactical Maneuver bonuses/penalties are consumed by the next actual test.
  next.effects[side].nextDice = 0;
  await setPublicState(next);
  const latest = currentState();
  if (!latest?.reviewActions && latest?.rolls?.gm && latest?.rolls?.ranger) await gmResolveCurrentPair(latest);
}

function independentObstacle(action, opponentAction) {
  if (action === "defend" && opponentAction === "defend") return 3;
  return 0;
}
function capDisposition(value, start) { return Math.max(0, Math.min(Math.max(0, Number(start ?? 0)), Number(value ?? 0))); }

function conflictRawSuccesses(roll) {
  return Math.max(0, Number(roll?.successes ?? 0) - Math.max(0, Number(roll?.successPenalty ?? 0)));
}
function conflictPositiveSuccessBonus(roll) {
  return Math.max(0, Number(roll?.conditionalSuccess ?? 0)) + (roll?.traitSuccessLevel3 ? 1 : 0);
}
function conflictEffectiveSuccesses(roll, threshold) {
  const raw = conflictRawSuccesses(roll);
  return raw >= Number(threshold ?? 0) ? raw + conflictPositiveSuccessBonus(roll) : raw;
}

async function recordConflictBeginnerAttempt(actor, roleId) {
  const role = actor?.items?.get?.(roleId);
  if (!role || role.type !== "role" || Number(role.system?.rating ?? 0) > 0) return false;
  const needed = Math.max(1, Number(actor.system.attributes?.nature?.maximum ?? actor.system.attributes?.nature?.value ?? 1));
  const attempts = Math.min(needed, Math.max(0, Number(role.system?.beginnerAttempts ?? 0)) + 1);
  if (attempts < needed) {
    await role.update({ "system.beginnerAttempts": attempts });
    return true;
  }
  // Conflict resolution is GM-authoritative, so complete the automatic learn here instead of
  // leaving a cross-client auto-learn request that another owner cannot legally claim.
  await role.update({
    "system.rating": 2,
    "system.beginnerAttempts": 0,
    "system.learning.passed": 0,
    "system.learning.failed": 0,
    "system.learning.passNeeded": 2,
    "system.learning.failNeeded": 1,
    "flags.realm-guard.autoLearnedAt": Date.now(),
    "flags.realm-guard.-=autoLearnRequestedBy": null
  });
  const refreshed = actor.items.get(roleId);
  if (refreshed && Number(refreshed.system?.rating ?? 0) === 2) {
    const e = foundry.utils.escapeHTML;
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), sound: ADVANCEMENT_SOUND, content: `<div class="realm-guard rg-advancement-chat rg-celebration-chat rg-skill-learned-chat"><div class="rg-celebration-kicker">✦ NEW SKILL LEARNED! ✦</div><h2>Congratulations, ${e(actor.name)}!</h2><h3>${e(refreshed.name)} is now Rating 2</h3><p>Beginner's Luck in Conflict completed the learning track. Normal advancement begins now: <b>2 Pass / 1 Fail</b>.</p></div>` });
  }
  return true;
}

async function recordConflictLearning(state, roll, passed, versus) {
  if (!roll?.actorId) return;
  const sourceKey = roll.abilityKey ? `ability:${roll.abilityKey}` : roll.roleId ? `role:${roll.roleId}` : "";
  if (!sourceKey) return;
  const key = `${roll.actorId}:${sourceKey}`;
  if ((state.learningKeys ?? []).includes(key)) return;
  const actor = actorById(roll.actorId);
  if (!actor || actor.temporaryOpposition) return;
  if (roll.beginnerLuck && roll.roleId) await recordConflictBeginnerAttempt(actor, roll.roleId);
  else if (roll.abilityKey) await recordAbilityTest(actor, roll.abilityKey, Boolean(passed));
  else if (roll.roleId) await recordHelperSkillTest(actor, roll.roleId, Boolean(passed));
  state.learningKeys = [...(state.learningKeys ?? []), key];
}

async function applyConflictNatureTax(roll, { passed = false, tied = false, failureMargin = 0, label = "Conflict" } = {}) {
  if (!roll?.natureTap || tied) return null;
  const actor = actorById(roll.actorId);
  if (!actor?._applyNatureTax) return null;
  const scope = String(roll.natureScope || "within");
  let tax = 0;
  if (passed) tax = scope === "against" ? 1 : 0;
  else tax = Math.max(1, Number(failureMargin || 1));
  return tax ? await actor._applyNatureTax(tax, `${label} · Tap Nature`) : null;
}

function conflictRollDetails(roll) {
  if (!roll || roll.trumped) return [];
  const rows = [];
  rows.push(["Skill / Ability", roll.skillName || "—"]);
  rows.push(["Base", `${Number(roll.base ?? 0)}D`]);
  if (roll.beginnerLuck) rows.push(["Beginner's Luck", `${Number(roll.preHalf ?? 0)}D → ${Number(roll.beginnerDice ?? 0)}D`]);
  if (Number(roll.modifier ?? 0)) rows.push(["Modifier", `${Number(roll.modifier) > 0 ? "+" : ""}${Number(roll.modifier)}D`]);
  if (Number(roll.extra ?? 0)) rows.push(["Extra Dice", `+${Number(roll.extra)}D`]);
  if (Number(roll.helpDice ?? 0)) rows.push(["Teamwork", `+${Number(roll.helpDice)}D`]);
  if (Number(roll.temporaryDice ?? 0)) rows.push(["Maneuver", `${Number(roll.temporaryDice) > 0 ? "+" : ""}${Number(roll.temporaryDice)}D`]);
  if (Number(roll.gearDice ?? 0)) rows.push(["Weapon / Tool", `${Number(roll.gearDice) > 0 ? "+" : ""}${Number(roll.gearDice)}D`]);
  if (Number(roll.conditionDice ?? 0)) rows.push(["Conditions", `${Number(roll.conditionDice) > 0 ? "+" : ""}${Number(roll.conditionDice)}D`]);
  if (Number(roll.traitDice ?? 0)) rows.push(["Trait", `${Number(roll.traitDice) > 0 ? "+" : ""}${Number(roll.traitDice)}D${roll.traitName ? ` · ${roll.traitName}` : ""}`]);
  if (Number(roll.talentDice ?? 0) || roll.talentName) rows.push(["Talent", `${roll.talentName || "Talent"}${Number(roll.talentDice ?? 0) ? ` · +${Number(roll.talentDice)}D` : ""}`]);
  const personaDice = Math.max(0, Number(roll.personaSpent ?? 0) - (roll.natureTap ? 1 : 0) - Number(roll.wisePersonaSpent ?? 0));
  if (personaDice) rows.push(["Persona Dice", `+${personaDice}D`]);
  if (roll.natureTap) rows.push(["Tap Nature", `+${Number(roll.natureTapDice ?? 0)}D · ${String(roll.natureScope || "within")}`]);
  if (roll.fateSpent) rows.push(["Fate", "−1 · Open 6s"]);
  if (roll.wisePersonaSpent) rows.push(["Wise reroll", `−${roll.wisePersonaSpent} Persona`]);
  for (const helper of roll.helpers ?? []) {
    rows.push([helper.actorName || actorById(helper.actorId)?.name || "Help", `${helper.sourceName || helper.sourceKind || "Teamwork"} · +1D`]);
  }
  if (Number(roll.successPenalty ?? 0)) rows.push(["Success penalty", `−${Number(roll.successPenalty)}s`]);
  if (Number(roll.conditionalSuccess ?? 0)) rows.push(["Conditional success", `+${Number(roll.conditionalSuccess)}s if legal`]);
  if (roll.traitSuccessLevel3) rows.push(["Trait success", `${roll.traitName || "Trait"} · +1s if relevant`]);
  if (Array.isArray(roll.gearNotes) && roll.gearNotes.length) rows.push(["Weapon / Tool note", roll.gearNotes.join(" · ")]);
  return rows;
}

function conflictRollDetailsHtml(roll) {
  const rows = conflictRollDetails(roll);
  return rows.length ? `<div class="rg-roll-card-pool">${rows.map(([label, value]) => `<span><b>${esc(label)}</b> ${esc(value)}</span>`).join("")}</div>` : "";
}

function conflictDiceHistory(roll) {
  return rollCardDiceHistory(roll.initialFaces, {
    rerollFaces: roll.rerollFaces, talentRerollFaces: roll.talentRerollFaces,
    wiseRerolledIndexes: roll.wiseRerolledIndexes, personaSpent: roll.wisePersonaSpent
  }, { rerollFaces: roll.tokenPowerRerollFaces }, roll.fateFaces);
}

function conflictSideCard({ actorName, action, roll, passed, margin, mode }) {
  const actionName = actionLabel(action);
  if (roll?.trumped || mode === "trumped") {
    return `<section class="rg-conflict-side-card is-trumped"><header><span>${esc(actionName)}</span><strong>${esc(actorName)}</strong></header><div class="rg-conflict-side-primary"><span class="rg-conflict-status trumped">TRUMPED</span><small>No test is rolled.</small></div></section>`;
  }
  const rolled = Number(roll?.successes ?? 0);
  const effective = Number(roll?.effectiveSuccesses ?? rolled);
  const history = roll ? conflictDiceHistory(roll) : null;
  const outcome = `<div class="rg-conflict-side-primary"><span class="rg-conflict-status ${passed ? "pass" : "fail"}">${passed ? "PASS" : "FAIL"}</span><small>${passed ? "Success" : "Failed"}: ${Number(margin ?? 0)}</small>${effective !== rolled ? `<small>${rolled} rolled → ${effective} effective</small>` : ""}</div>`;
  return `<section class="rg-conflict-side-card rg-compact-roll-card ${passed ? "is-pass" : "is-fail"}">
    <header><span>${esc(actionName)}</span><strong>${esc(actorName)}</strong></header>
    <p class="rg-conflict-source"><b>Skill / Ability:</b> ${esc(roll?.skillName || "—")}</p>
    <div class="rg-conflict-side-numbers"><span><b>Pool</b><strong>${Number(roll?.pool ?? 0)}D</strong></span><span><b>Successes</b><strong>${effective}</strong></span></div>
    ${rollCardFold("Teamwork & costs", roll?.helpDice ? `+${roll.helpDice}D` : "", conflictRollDetailsHtml(roll))}
    ${rollCardFold("Dice history", history?.summary, history?.html)}
    ${rollCardResult(roll?.faces, outcome)}
  </section>`;
}

async function postConflictStepChat(state, pair, { gmRoll, rangerRoll, gmPassed, rangerPassed, gmMargin, rangerMargin, gmFailureMargin = 0, rangerFailureMargin = 0, beforeGm, beforeRanger } = {}) {
  const gmAfter = Number(state.gm.disposition.current ?? 0), rangerAfter = Number(state.ranger.disposition.current ?? 0);
  const actionNo = Number(pair.index ?? state.currentIndex ?? 0) + 1;
  const gmActorName = actorById(gmActingId(state))?.name || "GM / Opposition";
  const rangerActorName = actorById(pair.rangerActorId)?.name || "Rangers";
  const gmBeforeValue = Number(beforeGm ?? gmAfter), rangerBeforeValue = Number(beforeRanger ?? rangerAfter);
  const gmDelta = gmAfter - gmBeforeValue, rangerDelta = rangerAfter - rangerBeforeValue;
  let outcome = "Action resolved";
  if (gmPassed && rangerPassed) outcome = "Both tests succeed";
  else if (gmPassed) outcome = `${gmActorName} wins this action`;
  else if (rangerPassed) outcome = `${rangerActorName} wins this action`;
  else if (gmRoll?.trumped && !rangerRoll?.trumped) outcome = `${rangerActorName}'s action is unopposed`;
  else if (rangerRoll?.trumped && !gmRoll?.trumped) outcome = `${gmActorName}'s action is unopposed`;
  else outcome = "Neither side succeeds";
  const disposition = (label, before, after, delta) => `<span class="${delta ? "changed" : ""}"><b>${esc(label)}</b><strong>${before} → ${after}</strong><small>${delta > 0 ? "+" : ""}${delta}</small></span>`;
  const content = `<div class="realm-guard rg-conflict-chat rg-conflict-step-chat rg-conflict-readable-card">
    <div class="rg-custom-chat-tag">CONFLICT · EXCHANGE ${Number(state.exchange ?? 1)} · ACTION ${actionNo}</div>
    <div class="rg-conflict-matchup"><strong>${esc(actionLabel(pair.gmAction))}</strong><span>vs</span><strong>${esc(actionLabel(pair.rangerAction))}</strong></div>
    ${conflictSideCard({ actorName: gmActorName, action: pair.gmAction, roll: gmRoll, passed: gmPassed, margin: gmPassed ? gmMargin : gmFailureMargin, mode: pair.gmMode })}
    ${conflictSideCard({ actorName: rangerActorName, action: pair.rangerAction, roll: rangerRoll, passed: rangerPassed, margin: rangerPassed ? rangerMargin : rangerFailureMargin, mode: pair.rangerMode })}
    <div class="rg-conflict-outcome"><small>RESULT</small><strong>${esc(outcome)}</strong></div>
    <div class="rg-conflict-disposition-chat">${disposition("Rangers", rangerBeforeValue, rangerAfter, rangerDelta)}${disposition("Opposition", gmBeforeValue, gmAfter, gmDelta)}</div>
    ${pair.resultText ? `<details class="rg-conflict-rule-detail"><summary>Rules resolution</summary><div>${pair.resultText}</div></details>` : ""}
  </div>`;
  await conflictChat({ content });
}

async function conflictChat(data){const state=currentState();return ChatMessage.create({...data,flags:{...data.flags,[SYSTEM_ID]:{conflictId:state?.id,stepRevision:Number(state?.stepRevision??0)}}});}

async function gmResolveCurrentPair(state) {
  if (!game.user?.isGM || state.stage !== "action") return;
  if (!state.rolls?.gm || !state.rolls?.ranger) return;
  const saved = privateState();
  await setPrivateState({ ...saved, lastResolutionCheckpoint: { state: clone(state), gmPlan: clone(saved.gmPlan ?? []), rangerPlan: clone(saved.rangerPlan ?? []) } });
  const pair = currentPair(state); if (!pair) return;
  const next = clone(state); const gmRoll = next.rolls.gm; const rr = next.rolls.ranger;
  const gmMode = pair.gmMode, rangerMode = pair.rangerMode;
  let gmPassed = false, rPassed = false, gmMargin = 0, rMargin = 0;
  let gmFailureMargin = 0, rFailureMargin = 0, tiePending = false;
  let resolvedAutomaticTie = null;
  const gmBaseRaw = conflictRawSuccesses(gmRoll), rBaseRaw = conflictRawSuccesses(rr);
  let gmRaw = gmBaseRaw, rRaw = rBaseRaw;

  if (gmMode === "versus" || rangerMode === "versus") {
    // Positive +s is conditional: it may improve a success or break a raw tie, but it never
    // rescues a side that rolled fewer successes. Negative -s has already reduced raw successes.
    const gmBonus = gmBaseRaw >= rBaseRaw ? conflictPositiveSuccessBonus(gmRoll) : 0;
    const rBonus = rBaseRaw >= gmBaseRaw ? conflictPositiveSuccessBonus(rr) : 0;
    gmRaw = gmBaseRaw + gmBonus;
    rRaw = rBaseRaw + rBonus;
    gmPassed = gmMode !== "trumped" && gmRaw > rRaw;
    rPassed = rangerMode !== "trumped" && rRaw > gmRaw;
    let tieResolution = null;
    if (gmRaw === rRaw && [pair.gmAction,pair.rangerAction].includes("maneuver") && [pair.gmAction,pair.rangerAction].includes("defend")) {
      pair.resultText="<b>No effect:</b> Maneuver and Defend cancel at equal successes. Disposition is unchanged.";
      resolvedAutomaticTie={resolved:true,rangerPassed:false,gmPassed:false,margin:0,noEffect:true};
    } else if (gmRaw === rRaw && gmMode === "versus" && rangerMode === "versus") {
      const rangerActor = actorById(pair.rangerActorId);
      const gmActor = actorById(gmActingId(next));
      const rangerRole = rr?.roleId ? rangerActor?.items.get(rr.roleId) : null;
      const rangerSource = rangerRole ?? (rr?.skillName ? { name: rr.skillName } : null);
      const opposition = gmRoll?.roleId
        ? { kind: "role", name: gmRoll.skillName, rating: Number(gmRoll.base ?? 0) }
        : { kind: "ability", name: gmRoll?.skillName || "Nature", rating: Number(gmRoll?.base ?? 0) };
      if (rangerSource && rangerActor?._resolveAutomaticVersusTie && gmActor) {
        tieResolution = await rangerActor._resolveAutomaticVersusTie({
          role: rangerSource, opponent: gmActor, opposition, ownFaces: rr.faces ?? [], opponentFaces: gmRoll.faces ?? [], fateAlreadySpent: Boolean(rr.fateSpent)
        });
      }
      if (tieResolution?.resolved) {
        rPassed = Boolean(tieResolution.passed); gmPassed = !rPassed;
        rMargin = rPassed ? Math.max(0, Number(tieResolution.margin ?? 0)) : 0;
        gmMargin = gmPassed ? Math.max(0, Number(tieResolution.margin ?? 0)) : 0;
        rFailureMargin = rPassed ? 0 : Math.max(0, Number(tieResolution.margin ?? 0));
        gmFailureMargin = gmPassed ? 0 : Math.max(0, Number(tieResolution.margin ?? 0));
        resolvedAutomaticTie = { resolved: true, rangerPassed: rPassed, margin: Math.max(0, Number(tieResolution.margin ?? 0)) };
        pair.resultText = `<b>Versus tie resolved:</b> ${rPassed ? "Rangers" : "GM / Opposition"} wins${Number(tieResolution.margin ?? 0) ? ` · margin ${Number(tieResolution.margin)}` : ""}.`;
      } else {
        pair.resultText = `<b>VERSUS TIE:</b> standard tiebreaker remains unresolved. No disposition change until the table resolves it.`;
        tiePending = true;
      }
    } else {
      gmMargin = gmPassed ? Math.max(0, gmRaw - rRaw) : 0;
      rMargin = rPassed ? Math.max(0, rRaw - gmRaw) : 0;
      gmFailureMargin = !gmPassed ? Math.max(0, rRaw - gmRaw) : 0;
      rFailureMargin = !rPassed ? Math.max(0, gmRaw - rRaw) : 0;
    }
    if (tiePending) {
      const text = pair.resultText || `<b>VERSUS TIE:</b> tiebreaker is pending. Disposition and Learning remain unchanged until the tie is resolved.`;
      next.revealed = next.revealed.map(r => r.index === pair.index ? { ...r, resultText: text, tiePending: true } : r);
      await setPublicState(next);
      return;
    }
  } else {
    if (gmMode !== "trumped") {
      const ob = independentObstacle(pair.gmAction, pair.rangerAction);
      gmRaw = conflictEffectiveSuccesses(gmRoll, ob);
      gmPassed = gmRaw >= ob; gmMargin = gmPassed ? Math.max(0, gmRaw - ob) : 0; gmFailureMargin = gmPassed ? 0 : Math.max(1, ob - gmRaw);
    }
    if (rangerMode !== "trumped") {
      const ob = independentObstacle(pair.rangerAction, pair.gmAction);
      rRaw = conflictEffectiveSuccesses(rr, ob);
      rPassed = rRaw >= ob; rMargin = rPassed ? Math.max(0, rRaw - ob) : 0; rFailureMargin = rPassed ? 0 : Math.max(1, ob - rRaw);
    }
  }

  const liveResolution = evaluateM6ConflictResolutionLiveHandoff({
    conflictId: next.id,
    exchange: next.exchange,
    actionIndex: pair.index,
    gmAction: pair.gmAction,
    rangerAction: pair.rangerAction,
    gmMode,
    rangerMode,
    gmRoll,
    rangerRoll: rr,
    tieResolution: resolvedAutomaticTie,
    legacy: {
      gmPassed,
      rangerPassed: rPassed,
      gmMargin,
      rangerMargin: rMargin,
      gmFailureMargin,
      rangerFailureMargin: rFailureMargin,
      gmEffectiveSuccesses: gmRaw,
      rangerEffectiveSuccesses: rRaw,
      tiePending: false
    }
  });
  if(resolvedAutomaticTie?.noEffect){Object.assign(liveResolution,{gmPassed:false,rangerPassed:false,gmMargin:0,rangerMargin:0,gmFailureMargin:0,rangerFailureMargin:0});}
  gmPassed = liveResolution.gmPassed;
  rPassed = liveResolution.rangerPassed;
  gmMargin = liveResolution.gmMargin;
  rMargin = liveResolution.rangerMargin;
  gmFailureMargin = liveResolution.gmFailureMargin;
  rFailureMargin = liveResolution.rangerFailureMargin;
  gmRaw = liveResolution.gmEffectiveSuccesses;
  rRaw = liveResolution.rangerEffectiveSuccesses;

  const corePostResolutionState = m6ApplyPostResolutionState(next, {
    pair: { gmAction: pair.gmAction, rangerAction: pair.rangerAction, gmMode, rangerMode },
    result: {
      gmPassed, rangerPassed: rPassed, gmMargin, rangerMargin: rMargin,
      gmFailureMargin, rangerFailureMargin: rFailureMargin,
      gmEffectiveSuccesses: gmRaw, rangerEffectiveSuccesses: rRaw
    },
    gmRoll, rangerRoll: rr
  });

  if (gmRoll && !gmRoll.trumped) gmRoll.effectiveSuccesses = gmRaw;
  if (rr && !rr.trumped) rr.effectiveSuccesses = rRaw;

  const beforeGm = Number(next.gm.disposition.current ?? 0);
  const beforeRanger = Number(next.ranger.disposition.current ?? 0);
  const applyAction = (side, action, mode, passed, margin, roll) => {
    if (mode === "trumped" || !passed) return;
    const own = next[side], oppSide = side === "gm" ? "ranger" : "gm", opp = next[oppSide];
    if (["attack", "feint"].includes(action)) {
      const damage = mode === "independent" ? Math.max(0, Number(roll?.effectiveSuccesses ?? 0)) : margin;
      opp.disposition.current = Math.max(0, Number(opp.disposition.current ?? 0) - Math.max(0, damage));
    } else if (action === "defend") {
      own.disposition.current = capDisposition(Number(own.disposition.current ?? 0) + Math.max(0, margin), own.disposition.start);
    }
  };
  applyAction("gm", pair.gmAction, gmMode, gmPassed, gmMargin, gmRoll);
  applyAction("ranger", pair.rangerAction, rangerMode, rPassed, rMargin, rr);

  reconcileDisposition(next.ranger, pair.rangerActorId);
  reconcileDisposition(next.gm, pair.gmActorId || next.gm.actorId);
  if(!resolvedAutomaticTie?.noEffect){await recordConflictLearning(next, gmRoll, gmPassed, gmMode === "versus");
  await recordConflictLearning(next, rr, rPassed, rangerMode === "versus");}
  const taxKey = `${next.exchange}:${next.currentIndex}`;
  if (!(next.natureTaxKeys ?? []).includes(taxKey)) {
    await applyConflictNatureTax(gmRoll, { passed: gmPassed, failureMargin: gmFailureMargin, label: `${actionLabel(pair.gmAction)} Conflict` });
    await applyConflictNatureTax(rr, { passed: rPassed, failureMargin: rFailureMargin, label: `${actionLabel(pair.rangerAction)} Conflict` });
    next.natureTaxKeys = [...(next.natureTaxKeys ?? []), taxKey];
  }
  next.reopenedForCorrection = false;

  const maneuverPending = [];
  if (pair.gmAction === "maneuver" && gmMode !== "trumped" && gmPassed && gmMargin > 0) maneuverPending.push({ side: "gm", margin: gmMargin });
  if (pair.rangerAction === "maneuver" && rangerMode !== "trumped" && rPassed && rMargin > 0) maneuverPending.push({ side: "ranger", margin: rMargin });
  pair.resultText = pair.resultText || `<b>Resolved:</b> GM ${gmRaw} effective successes${gmRoll?.successPenalty ? ` (−${Number(gmRoll.successPenalty)}s penalty)` : ""}${gmPassed ? ` · margin ${gmMargin}` : ""} · Rangers ${rRaw} effective successes${rr?.successPenalty ? ` (−${Number(rr.successPenalty)}s penalty)` : ""}${rPassed ? ` · margin ${rMargin}` : ""}.`;
  next.revealed = next.revealed.map(r => r.index === pair.index ? { ...r, resultText: pair.resultText, tiePending: false, gmPassed, rangerPassed: rPassed, gmMargin, rangerMargin: rMargin, gmRoll: gmRoll?.trumped ? null : gmRoll, rangerRoll: rr?.trumped ? null : rr } : r);
  await postConflictStepChat(next, pair, { gmRoll, rangerRoll: rr, gmPassed, rangerPassed: rPassed, gmMargin, rangerMargin: rMargin, gmFailureMargin, rangerFailureMargin: rFailureMargin, beforeGm, beforeRanger });

  try {
    Hooks.callAll("realmGuardLegacyConflictResolution", {
      conflictId: next.id,
      exchange: next.exchange,
      pair: { index: pair.index, gmAction: pair.gmAction, rangerAction: pair.rangerAction, gmMode, rangerMode },
      gmRoll,
      rangerRoll: rr,
      beforeDisposition: {
        gm: { start: next.gm.disposition.start, current: beforeGm },
        ranger: { start: next.ranger.disposition.start, current: beforeRanger }
      },
      gmPassed,
      rangerPassed: rPassed,
      gmMargin,
      rangerMargin: rMargin,
      gmFailureMargin,
      rangerFailureMargin: rFailureMargin,
      gmEffectiveSuccesses: gmRaw,
      rangerEffectiveSuccesses: rRaw,
      gmDisposition: next.gm.disposition.current,
      rangerDisposition: next.ranger.disposition.current,
      tiePending: false,
      tieResolution: resolvedAutomaticTie,
      resolutionAuthority: liveResolution?.m6?.resolutionAuthority ?? "LEGACY_MIXED",
      maneuverQueue: maneuverPending
    });
  } catch (_error) { /* M6 shadow observer must never interrupt Conflict */ }

  const gmZero = Number(next.gm.disposition.current ?? 0) <= 0, rangerZero = Number(next.ranger.disposition.current ?? 0) <= 0;
  if (gmZero || rangerZero) {
    next.outcome = { winner: gmZero && rangerZero ? "tie" : gmZero ? "ranger" : "gm", endedExchange: next.exchange, endedAction: next.currentIndex + 1 };
    next.stage = "compromise"; next.pendingManeuver = null; next.pendingManeuverQueue = []; next.rolls = { gm: null, ranger: null };
    const handoff = evaluateM6ConflictStateLiveHandoff({ operation: "POST_RESOLUTION_OUTCOME", conflictId: next.id, legacyState: next, coreState: corePostResolutionState });
    await setPublicState(handoff.state); return;
  }
  if (maneuverPending.length) {
    next.pendingManeuverQueue = maneuverPending; next.pendingManeuver = maneuverPending[0]; next.stage = "maneuver"; next.rolls = { gm: null, ranger: null };
    const handoff = evaluateM6ConflictStateLiveHandoff({ operation: "POST_RESOLUTION_MANEUVER_QUEUE", conflictId: next.id, legacyState: next, coreState: corePostResolutionState });
    await setPublicState(handoff.state); return;
  }
  await advanceAfterAction(next, { coreExpected: m6AdvanceAfterActionState(corePostResolutionState) });
}

async function chooseManeuver(choice, state) {
  const pending = state.pendingManeuver; if (!pending || state.stage !== "maneuver") return;
  const side = pending.side; const actor = side === "gm" ? actorById(gmActingId(state)) : actorById(currentPair(state)?.rangerActorId);
  if (!(side === "gm" ? (game.user?.isGM || state.gm.captainId && actor?.isOwner) : (game.user?.isGM || actor?.isOwner))) return;
  if (!game.user?.isGM || !ownsConflictPlans(state)) {
    game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent: "maneuverChoice", conflictId: state.id, senderId: game.user.id, payload: { choice } });
    return;
  }
  await gmApplyManeuverChoice({ choice }, state);
}

async function postConflictManeuverChat(state, pair, { side, choice, margin, disarmedName = "" } = {}) {
  const label = side === "gm" ? "GM / Opposition" : "Rangers";
  const targetLabel = side === "gm" ? "Rangers" : "GM / Opposition";
  const detail = choice === "impede"
    ? `${targetLabel} suffers -1D on its next test.`
    : choice === "position"
      ? `${label} gains +2D on its next test.`
      : choice === "disarm"
        ? (disarmedName ? `${targetLabel} has ${esc(disarmedName)} disabled for the rest of the conflict.` : `Disarm chosen; no supported equipped Gear Item was available, so adjudicate a natural weapon or trait manually.`)
        : choice === "combo"
          ? `${targetLabel} suffers -1D and ${label} gains +2D on the next tests.`
          : `Maneuver effect applied.`;
  const content = `<div class="realm-guard rg-conflict-chat rg-conflict-step-chat rg-conflict-maneuver-chat rg-conflict-readable-card"><div class="rg-custom-chat-tag">CONFLICT · EXCHANGE ${Number(state.exchange ?? 1)} · ACTION ${Number(pair?.index ?? state.currentIndex ?? 0) + 1}</div><div class="rg-conflict-outcome"><small>MANEUVER · ${esc(label.toUpperCase())}</small><strong>${esc(String(choice ?? "Maneuver").replace(/^./, c => c.toUpperCase()))}</strong><span>Success: ${Number(margin ?? 0)}</span></div><p class="rg-conflict-effect-text">${esc(detail)}</p></div>`;
  await conflictChat({ content });
}

async function gmApplyManeuverChoice(payload, state = currentState(), sender = null) {
  if (!game.user?.isGM || !state?.pendingManeuver || state.stage !== "maneuver") return;
  const pending = state.pendingManeuver; const side = pending.side; const pair = currentPair(state);
  if (sender && side === "gm" && !sender.isGM && (!state.gm.captainId || !actorById(gmActingId(state))?.testUserPermission(sender,CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER))) return;
  if (side === "ranger" && sender) {
    const actor = actorById(pair?.rangerActorId); if (!actor?.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) return;
  }
  const margin = Number(pending.margin ?? 0); const choice = payload.choice;
  if (choice === "impede" && margin < 1 || choice === "position" && margin < 2 || ["disarm","combo"].includes(choice) && margin < 3) return;
  const coreManeuverBase = clone(state);
  const next = clone(state); const opp = side === "gm" ? "ranger" : "gm";
  let disarmedName = "", disarmedGearId = "";
  if (choice === "impede" || choice === "combo") next.effects[opp].nextDice = Number(next.effects[opp].nextDice ?? 0) - 1;
  if (choice === "position" || choice === "combo") next.effects[side].nextDice = Number(next.effects[side].nextDice ?? 0) + 2;
  if (choice === "disarm") {
    const targetActor = opp === "gm" ? actorById(pair?.gmActorId || next.gm.actorId) : actorById(pair?.rangerActorId);
    const declaredId = opp === "gm" ? pair?.gmWeaponId : pair?.rangerWeaponId;
    const gear = availableConflictWeapons(targetActor, next, opp).filter(item => item.id === declaredId);
    if (gear.length) {
      const selection = await chooseDisarmTarget(targetActor, gear, side === "gm" || game.user?.isGM);
      if (selection) {
        next.effects[opp].disabledGearIds = [...new Set([...(next.effects[opp].disabledGearIds ?? []), `${targetActor.id}:${selection}`])];
        disarmedGearId = `${targetActor.id}:${selection}`;
        disarmedName = gear.find(item => item.id === selection)?.name ?? "Gear";
      }
    } else next.log.push(`Maneuver Disarm: ${targetActor?.name ?? "target"} has no active declared equipment benefit to disable.`);
  }
  next.log.push(`${side === "gm" ? "GM" : "Rangers"} Maneuver: ${choice}.`);
  await postConflictManeuverChat(next, pair, { side, choice, margin, disarmedName });
  const queue = [...(next.pendingManeuverQueue ?? [])]; queue.shift(); next.pendingManeuverQueue = queue; next.pendingManeuver = queue[0] ?? null;
  const coreAfterManeuver = m6ApplyManeuverState(coreManeuverBase, { choice, disarmedGearId });
  if (!next.pendingManeuver) {
    await advanceAfterAction(next, { coreExpected: m6AdvanceAfterActionState(coreAfterManeuver) });
  } else {
    const handoff = evaluateM6ConflictStateLiveHandoff({ operation: "MANEUVER_EFFECT", conflictId: next.id, legacyState: next, coreState: coreAfterManeuver });
    await setPublicState(handoff.state);
  }
}

async function chooseDisarmTarget(actor, gear) {
  const options = gear.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  return await foundry.applications.api.DialogV2.wait({
    window: { title: `Realm Guard · Disarm ${actor.name}`, resizable: true }, content: `<div class="rg-disarm-dialog"><p>Disable the declared equipment benefit for the rest of this conflict. The inventory item is not deleted or damaged automatically.</p><label>Target <select name="gearId">${options}</select></label></div>`, modal: false, rejectClose: false,
    buttons: [{ action: "ok", label: "Disarm", icon: "fa-solid fa-hand", default: true, callback: (_e,b) => b.form?.elements?.gearId?.value || null }, { action: "cancel", label: "Cancel", callback: () => null }]
  });
}

async function advanceAfterAction(state, { coreExpected = null } = {}) {
  const coreCandidate = coreExpected ?? m6AdvanceAfterActionState(state);
  const next = clone(state); next.rolls = { gm: null, ranger: null }; next.pendingManeuver = null; next.pendingManeuverQueue = [];
  if (next.currentIndex < 2) {
    next.currentIndex += 1; next.stage = "ready";
    const handoff = evaluateM6ConflictStateLiveHandoff({ operation: "ACTION_ADVANCEMENT", conflictId: next.id, legacyState: next, coreState: coreCandidate });
    await setPublicState(handoff.state); return;
  }
  next.actionCounts = next.pendingActionCounts ?? next.actionCounts; next.lastRangerActorId = next.pendingLastRangerActorId ?? next.lastRangerActorId;
  next.pendingActionCounts = null; next.pendingLastRangerActorId = null;
  delete next.planKeeper;
  next.exchange += 1; next.currentIndex = 0; next.locks = { gm: false, ranger: false }; next.stage = next.equipmentRequired ? "equipment" : "gmPlan";
  if (next.equipmentRequired) { next.equipmentLocks = { gm: false, ranger: false }; delete next.equipmentDrafts; } next.revealed = [];
  const p = privateState(); p.gmPlan = []; p.rangerPlan = []; await setPrivateState(p); lockedPlanCache.set(next.id, { gmPlan: [], rangerPlan: [] }); draftPlans.delete(next.id); weaponDrafts.delete(next.id);
  next.log.push(`Exchange ${next.exchange} begins.`);
  const handoff = evaluateM6ConflictStateLiveHandoff({ operation: "EXCHANGE_ADVANCEMENT", conflictId: next.id, legacyState: next, coreState: coreCandidate });
  await setPublicState(handoff.state);
}

async function finishConflict(state) {
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state?.id || latest.stage !== "compromise") return;
    return finishConflictNow(latest);
  });
}
async function finishConflictNow(state) {
  if (!game.user?.isGM || state.stage !== "compromise") return;
  const text = document.getElementById("rg-conflict-compromise-text")?.value?.trim() || "";
  const reopenState = clone(state); reopenState.compromise = { ...(reopenState.compromise ?? {}), text };
  const coreFinished = m6FinishConflictState(state, { text });
  const next = clone(state); next.compromise = { text, grade: next.outcome?.winner === "tie" ? "tie" : compromiseGrade((next.outcome?.winner === "ranger" ? next.ranger : next.gm).disposition.start, (next.outcome?.winner === "ranger" ? next.ranger : next.gm).disposition.current) }; next.stage = "complete"; next.active = false;
  const finishHandoff = evaluateM6ConflictStateLiveHandoff({ operation: "COMPROMISE_COMPLETE", conflictId: next.id, legacyState: next, coreState: coreFinished });
  const committed = finishHandoff.state;
  committed.closedForAll=true;
  const winner = conflictWinnerName(committed);
  await conflictChat({ content: `<div class="realm-guard rg-conflict-chat rg-conflict-complete-card rg-conflict-readable-card"><div class="rg-custom-chat-tag">CONFLICT COMPLETE</div><h3>${esc(committed.name)} · ${esc(conflictTypeLabel(committed.type))}</h3><div class="rg-conflict-outcome final"><small>WINNER</small><strong>${esc(winner)}</strong></div><div class="rg-conflict-final-disposition"><span><b>Rangers</b><strong>${committed.ranger.disposition.current}/${committed.ranger.disposition.start}</strong></span><span><b>Opposition</b><strong>${committed.gm.disposition.current}/${committed.gm.disposition.start}</strong></span></div><div class="rg-conflict-goals-summary"><p><b>Ranger Goal</b><span>${esc(committed.ranger.goal || "—")}</span></p><p><b>Opposition Goal</b><span>${esc(committed.gm.goal || "—")}</span></p></div>${text ? `<div class="rg-conflict-compromise-summary"><b>Compromise</b><p>${esc(text)}</p></div>` : ""}</div>` });
  const reopenTools = {};
  for (const id of [state.gm.actorId, ...state.ranger.participantIds]) {
    const tools = actorById(id)?.getFlag?.(SYSTEM_ID, "conflictTools");
    if (Array.isArray(tools)) reopenTools[id] = tools.filter(tool => tool.temporaryConflictId === state.id);
  }
  await setPrivateState({ ...privateState(), conflictId: state.id, reopenState, reopenTools });
  await cleanupTemporaryConflictTools(committed);
  await setPublicState(committed);
  renderConflictWindow(committed);
  ui.notifications.info("Realm Guard: Conflict complete.");
}

async function abortConflict() {
  if (!game.user?.isGM) return;
  const state = currentState(); if (!isActive(state)) return;
  const confirmed = await foundry.applications.api.DialogV2.confirm({ window: { title: "Abort Realm Guard Conflict?", resizable: true }, content: "<p>Abort the current conflict? No Actor data or resources already spent will be rolled back.</p>", modal: false });
  if (!confirmed) return;
  await cleanupTemporaryConflictTools(state); await setPublicState(null); await setPrivateState({}); draftPlans.clear(); weaponDrafts.clear(); lockedPlanCache.clear(); document.getElementById(WINDOW_ID)?.remove();
}

async function onSocket(message) {
  if(message?.type==="conflict-disposition-reply"&&message.userId===game.user?.id){dispositionReplies.get(message.token)?.(Boolean(message.granted));return;}
  if (!game.user?.isGM || message?.type !== "conflict-intent") return;
  const primary = game.users.filter(user => user.active && user.isGM).sort((a,b) => String(a.id).localeCompare(String(b.id)))[0];
  const state = currentState(); if (!state || state.id !== message.conflictId) return;
  const sender = game.users.get(message.senderId); if (!sender) return;
  const usesPlanKeeper = state.planKeeper && ["submitRangerPlan", "submitActionRoll", "backStep", "undoRoll", "maneuverChoice"].includes(message.intent);
  if (usesPlanKeeper ? !ownsConflictPlans(state) : primary && primary.id !== game.user.id) return;
  if(message.intent==="submitOppositionPlan")return gmHandleOppositionPlan(message,state,sender);
  if(message.intent==="setOppositionGoal"){if(state.stage!=="goals"||!canControlSide(state,"gm",sender))return;const goal=String(message.payload?.goal??"").trim();if(!goal)return;const next=clone(state);next.gm.goal=goal;next.gm.goalReady=true;if(next.ranger.goalReady)next.stage=next.gm.disposition.rolled&&next.ranger.disposition.rolled?afterDispositionStage(next):"disposition";await setPublicState(next);return;}
  if(message.intent==="reserveDispositionRoll"){const granted=await reserveDispositionAuthoritative(message.payload,state,sender);game.socket.emit(SOCKET_CHANNEL,{type:"conflict-disposition-reply",userId:sender.id,token:message.payload?.token,granted});return;}
  if(message.intent==="releaseDispositionRoll")return releaseDispositionRoll(message.payload,state,sender);
  if(message.intent==="backStep"){if(!canBackConflict(state,sender)||message.payload?.revision!==Number(state.stateRevision??0))return;return backConflictStep(state);}
  if(message.intent==='undoRoll'){if(!canBackConflict(state,sender)||message.payload?.revision!==Number(state.stateRevision??0))return;return undoConflictRollMessage(game.messages.get(message.payload?.messageId),{requester:sender,confirmed:true});}
  if(message.intent==="submitAllocation")return applyDispositionAllocation(message.payload,state,sender);
  if (["draftEquipment", "submitEquipment"].includes(message.intent)) {
    return applyEquipmentChange(message.intent, message.payload, state, sender);
  }
  if (message.intent === "setRangerGoal") return gmApplyRangerGoal(message, state, false);
  if (message.intent === "rangerGoalReady") return gmApplyRangerGoal(message, state, true);
  if (message.intent === "submitRangerPlan") return serializeConflictWrite(() => {
    const latest = currentState();
    if (latest?.id === state.id) return gmHandleRangerPlan(message, latest);
  });
  if (message.intent === "submitDisposition") {
    if(!sender.isGM&&(!canControlSide(state,message.payload?.side,sender)||!message.payload?.claimToken))return;
    if(!canControlSide(state,message.payload?.side,sender))return;
    return gmApplyDisposition(message.payload, state);
  }
  if (message.intent === "submitActionRoll") return gmApplyActionRoll(message.payload, state, sender);
  if (message.intent === "maneuverChoice") return gmApplyManeuverChoice(message.payload, state, sender);
}

function onConflictSettingUpdate(setting) {
  if (setting.key !== `${SYSTEM_ID}.${PUBLIC_SETTING}`) return;
  const state = currentState();
  if (isActive(state) || state?.stage === "complete") renderConflictWindow(state);
  else document.getElementById(WINDOW_ID)?.remove();
}

export function installConflictEngine() {
  if (!legacyMixedPolishEnabled()) return baselineInstall();
  game.settings.register(SYSTEM_ID, CONFLICT_ROSTER_KEY, { name: "Legacy Mixed Conflict participants", scope: "world", config: false, type: Object, default: { initialized: false, actorIds: [] } });
  Hooks.on("renderApplicationV2", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (root?.querySelector?.('.rg-conflict-roll-dialog, .rg-conflict-setup')) collapseConflictHelp(root);
  });
  game.settings.register(SYSTEM_ID, PUBLIC_SETTING, { name: "Realm Guard Conflict State", scope: "world", config: false, type: String, default: "" });
  game.settings.register(SYSTEM_ID, PRIVATE_SETTING, { name: "Realm Guard Conflict Private State", scope: "client", config: false, type: String, default: "" });
  registerGmDockTool({ id: "conflict", icon: "fa-solid fa-khanda", tooltip: "Open Conflict Engine", order: 15, onClick: startConflictDialog });
  Hooks.once("ready", () => {
    game.socket.on(SOCKET_CHANNEL, onSocket);
    checkpointState=clone(currentState());checkpointActors=snapshotActors([...(checkpointState?.ranger?.participantIds??[]),...gmParticipants(checkpointState??{})]);checkpointPrivate=privateState();
    const saved=currentState();
    for(const side of ["gm","ranger"]){const claim=saved?.[side]?.disposition?.pendingRoll;if(claim?.userId!==game.user.id||claim.clientId!==dispositionClientId())continue;
      if(isPrimaryConflictGm())void releaseDispositionRoll({side,claimToken:claim.token},saved,game.user);
      else game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"releaseDispositionRoll",conflictId:saved.id,senderId:game.user.id,payload:{side,claimToken:claim.token}});
    }
    document.addEventListener("change", event => {
      const source=event.target?.closest?.('.rg-conflict-roll-dialog select[name="source"]'); if(!source) return;
      const root=source.closest('.rg-conflict-roll-dialog'); const box=root?.querySelector?.('[data-rg-modifier-breakdown]'); if(!box) return;
      let map={}; try{ map=JSON.parse(box.dataset.rgConditionPreview || '{}'); }catch(_e){}
      const row=map[source.value] ?? {dice:0,names:[]}; const base=Number(box.dataset.rgAutoBase ?? 0); const input=root.querySelector('[data-rg-auto-modifier]'); if(input) input.value=String(base+Number(row.dice ?? 0));
      const line=box.querySelector('[data-rg-condition-line]'); if(line) line.textContent=`Conditions: ${Number(row.dice ?? 0)>=0?'+':''}${Number(row.dice ?? 0)}D${row.names?.length ? ` · ${row.names.join(', ')}` : ''}`;
    });
    game.realmGuard ??= {}; game.realmGuard.openConflictWindow = openConflictWindow;game.realmGuard.undoConflictMessage=undoConflictRollMessage;
    const state = currentState(); if (isActive(state) || state?.stage === "complete") { dismissedConflictId = null; renderConflictWindow(state); }
  });
  Hooks.on("updateSetting", onConflictSettingUpdate);
}

export function openConflictWindow() {
  if (!legacyMixedPolishEnabled()) return baselineOpen();
  const state = currentState();
  if (!isActive(state) && state?.stage !== "complete") return game.user?.isGM ? startConflictDialog() : ui.notifications.info("Realm Guard: No active conflict.");
  if(state.stage==="complete")return game.user?.isGM?startConflictDialog():ui.notifications.info("Realm Guard: No active conflict.");
  dismissedConflictId = null; renderConflictWindow(state, { force: true });
}

function planningHtml(state, gmEditable, rangerEditable) { return `<div class="rg-conflict-plans"><section class="rg-side-plan gm ${gmEditable ? "is-active-plan" : ""}"><h3><span><i class="fa-solid fa-eye"></i> GM / OPPOSITION PLAN</span><small>${state.locks.gm ? "LOCKED" : gmEditable ? "PLANNING NOW" : "HIDDEN / WAITING"}</small></h3>${cardPlannerHtml("gm", state, gmEditable)}</section><section class="rg-side-plan ranger ${rangerEditable ? "is-active-plan" : ""}"><h3><span><i class="fa-solid fa-tree"></i> RANGER PLAN</span><small>${state.locks.ranger ? "LOCKED" : rangerEditable ? "PLANNING NOW" : "HIDDEN / WAITING"}</small></h3>${cardPlannerHtml("ranger", state, rangerEditable)}</section></div>`; }

function canEditEquipment(state, side, user = game.user) {
  if (state.stage !== "equipment" || !["gm", "ranger"].includes(side) || state.equipmentLocks?.[side]) return false;
  return side === "ranger" ? canControlSide(state, side, user)
    : state.gm.captainId ? !user?.isGM && canControlSide(state, side, user) : Boolean(user?.isGM);
}
function equipmentHtml(state) {
  return `<section class="rg-equipment-step"><h3>Choose equipment · Exchange ${state.exchange}</h3><p>Declare one weapon, item or Custom tool for each participant before planning cards.</p><div class="rg-conflict-roster-columns">${["gm","ranger"].map(side => {
    const editable = canEditEquipment(state, side);
    const locked = state.equipmentLocks?.[side];
    const ids = activeConflictParticipants(state, side);
    return `<section><h4>${side === "gm" ? "Opponents / GM" : "Rangers / Players"}</h4>${ids.map(id => {
      const actor = actorById(id), selected = weaponDraftFor(actor,state,side);
      return `<div class="rg-equipment-row"><b>${esc(actor?.name ?? id)}</b>${editable && !locked ? `<select data-conflict-weapon-actor="${id}" data-side="${side}" aria-label="Equipment for ${esc(actor?.name)}"><option value="">Choose equipment…</option>${availableConflictWeapons(actor,state,side).map(item=>`<option value="${item.id}" ${selected === item.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select><button type="button" data-conflict-custom-tool-actor="${id}" data-side="${side}">Custom</button>` : `<span>${esc(locked || (selected && game.user?.isGM) ? planWeaponName(actor, state, side, locked ? state.weaponIds?.[id] : selected) : "Choosing equipment…")}</span>`}</div>`;
    }).join("")}${editable && !locked ? `<button type="button" data-conflict-action="lock-equipment" data-side="${side}">Confirm equipment</button>` : locked ? "<p>Equipment confirmed</p>" : ""}</section>`;
  }).join("")}</div><details><summary>How equipment works</summary><p>Inventory items do not receive invented bonuses. Use Custom to enter a GM-agreed effect, for example travel boots +1D. Maneuver can disable that declared tool without deleting the inventory item.</p></details></section>`;
}
async function lockEquipment(side, state) {
  return requestEquipmentChange("submitEquipment", state, side);
}

function requestEquipmentChange(intent, state, side, selection = {}) {
  if (!canEditEquipment(state, side)) return;
  const payload = { side, exchange: state.exchange, revision: Number(state.planningRevision ?? 0), ...selection };
  if (isPrimaryConflictGm()) return applyEquipmentChange(intent, payload, state, game.user);
  game.socket.emit(SOCKET_CHANNEL, { type: "conflict-intent", intent, conflictId: state.id, senderId: game.user.id, payload });
}

function applyEquipmentChange(intent, payload, state, sender) {
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (!game.user?.isGM || latest?.id !== state.id || latest.exchange !== payload?.exchange
      || Number(latest.planningRevision ?? 0) !== payload.revision || !canEditEquipment(latest, payload.side, sender)) return;
    const { side, actorId, weaponId } = payload;
    const ids = activeConflictParticipants(latest, side);
    const next = clone(latest);
    if (intent === "draftEquipment") {
      if (!ids.includes(actorId) || typeof weaponId !== "string"
        || (weaponId && !validateWeaponId(actorById(actorId), latest, side, weaponId))) return;
      if (weaponDraftFor(actorById(actorId), latest, side) === weaponId) return;
      next.equipmentDrafts = { ...latest.equipmentDrafts, [actorId]: weaponId };
      await setPublicState(next, { checkpoint: false });
      return;
    }
    const weapons = Object.fromEntries(ids.map(id => [id, weaponDraftFor(actorById(id), latest, side)]));
    if (ids.some(id => !weapons[id])) return ui.notifications.warn("Choose equipment or create a Custom tool for every participant.");
    next.weaponIds = { ...latest.weaponIds, ...weapons };
    next.equipmentLocks = { ...latest.equipmentLocks, [side]: true };
    if (next.equipmentLocks.gm && next.equipmentLocks.ranger) {
      next.stage = "gmPlan";
      delete next.equipmentDrafts;
    }
    await setPublicState(next);
  });
}

async function backConflictStep(state) {
  if(!canBackConflict(state))return;
  if(!(state.planKeeper ? game.user?.isGM && ownsConflictPlans(state) : isPrimaryConflictGm())){game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"backStep",conflictId:state.id,senderId:game.user.id,payload:{revision:Number(state.stateRevision??0)}});return;}
  return serializeConflictWrite(()=>{if(currentState()?.stateRevision!==state.stateRevision)return;return backConflictStepNow(state);});
}
async function backConflictStepNow(state) {
  return undoConflictStep(state);
}
async function reserveDispositionRoll(side,state,token) {
  if(isPrimaryConflictGm())return reserveDispositionAuthoritative({side,token,clientId:dispositionClientId()},state,game.user);
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{dispositionReplies.delete(token);game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"releaseDispositionRoll",conflictId:state.id,senderId:game.user.id,payload:{side,claimToken:token}});resolve(false);},10000);
    dispositionReplies.set(token,granted=>{clearTimeout(timer);dispositionReplies.delete(token);resolve(granted);});
    game.socket.emit(SOCKET_CHANNEL,{type:"conflict-intent",intent:"reserveDispositionRoll",conflictId:state.id,senderId:game.user.id,payload:{side,token,clientId:dispositionClientId()}});
  });
}
async function reserveDispositionAuthoritative(payload,state,sender) {
  return serializeConflictWrite(async()=>{
    const latest=currentState(),side=payload?.side;if(!game.user?.isGM||latest?.id!==state.id||latest.stage!=="disposition"||!["gm","ranger"].includes(side)||!payload.token)return false;
    if(!canControlSide(latest,side,sender))return false;
    if(latest[side].disposition.rolled||latest[side].disposition.pendingRoll)return false;
    const next=clone(latest);next[side].disposition.pendingRoll={token:payload.token,userId:sender.id,clientId:payload.clientId};await setPublicState(next);return true;
  });
}
async function releaseDispositionRoll(payload,state,sender) {
  return serializeConflictWrite(async()=>{
    const latest=currentState(),side=payload?.side,claim=latest?.[side]?.disposition?.pendingRoll;
    if(!game.user?.isGM||latest?.id!==state.id||!claim||claim.token!==payload.claimToken||claim.userId!==sender?.id)return;
    const next=clone(latest);delete next[side].disposition.pendingRoll;await setPublicState(next);
  });
}

function dispositionClientId() {
  try {const key="rg-conflict-disposition-client";let id=sessionStorage.getItem(key);if(!id){id=foundry.utils.randomID();sessionStorage.setItem(key,id);}return id;}catch{return `client:${game.user.id}`;}
}

function isPrimaryConflictGm() { const first=game.users.filter(user=>user.active&&user.isGM).sort((a,b)=>String(a.id).localeCompare(String(b.id)))[0];return Boolean(game.user?.isGM&&(!first||first.id===game.user.id)); }

async function gmHandleOppositionPlan(message,state,sender){
  if(!state.gm.captainId||!canControlSide(state,'gm',sender)||state.stage!=='gmPlan'||state.locks.gm||message.payload?.exchange!==state.exchange||message.payload?.revision!==Number(state.planningRevision??0)||dispositionAllocationPending(state))return;
  const plan=message.payload?.plan;
  if(!Array.isArray(plan)||plan.length!==3||plan.some(p=>!ACTIONS.includes(p?.action)||!activeConflictParticipants(state, "gm").includes(p.actorId)))return;
  const weaponIds=Object.fromEntries(gmParticipants(state).map(id=>[id,validateWeaponId(actorById(id),state,'gm',state.weaponIds?.[id])]));
  return commitOppositionPlan(state, plan, weaponIds);
}

async function commitOppositionPlan(state, plan, weaponIds) {
  return serializeConflictWrite(async () => {
    const latest = currentState();
    if (latest?.id !== state.id || latest.stage !== "gmPlan" || latest.exchange !== state.exchange
      || latest.planningRevision !== state.planningRevision || latest.locks.gm) return;
    await saveConflictPlan(latest, "gm", applyExchangeToolScope(plan, weaponIds));
    const next = clone(latest);
    next.planKeeper = { userId: game.user.id, clientId: dispositionClientId() };
    next.weaponIds = { ...(next.weaponIds ?? {}), ...weaponIds };
    next.locks.gm = true;
    next.stage = "rangerPlan";
    next.log.push("Exchange " + next.exchange + ": GM cards locked.");
    await setPublicState(next);
  });
}

async function editTeamDisposition(side,state){
  if(!game.user?.isGM||!state[side]?.disposition?.rolled||!['gm','ranger'].includes(side))return;
  const d=state[side].disposition;
  const result=await foundry.applications.api.DialogV2.wait({window:{title:'GM correction · Disposition'},modal:false,rejectClose:false,content:`<label>Current Disposition<input name="current" type="number" min="0" max="${d.start}" step="1" value="${d.current}"></label><p>The original starting Disposition and distribution stay fixed.</p>`,buttons:[{action:'save',label:'Correct',callback:(_e,b)=>Number(b.form.elements.current.value)},{action:'cancel',label:'Cancel',callback:()=>null}]});
  if(!Number.isInteger(result)||result<0||result>d.start)return;
  return serializeConflictWrite(async()=>{const latest=currentState();if(latest?.id!==state.id||JSON.stringify(latest[side].disposition)!==JSON.stringify(d))return ui.notifications.warn('Disposition changed. Open its correction again.');const next=clone(latest);next[side].disposition.current=result;reconcileDisposition(next[side], side === 'ranger' ? currentPair(next)?.rangerActorId : gmActingId(next));next.log.push(`GM corrected ${side} Disposition to ${result}.`);await setPublicState(next);});
}

let checkpointState=null,checkpointActors=[],checkpointPrivate=null,suppressCheckpoint=false;
async function recordConflictCheckpoint(next){
  if(suppressCheckpoint)return;
  const before=currentState(),saved=privateState();
  const ids=[...new Set([...(next?.ranger?.participantIds??before?.ranger?.participantIds??[]),...gmParticipants(next??before??{})])];
  const actors=snapshotActors(ids);
  if(next?.id&&before?.id===next.id&&checkpointState?.id===next.id){
    const entries=saved.stepHistory??[];
    entries.push({state:clone(checkpointState),private:{gmPlan:clone(checkpointPrivate?.gmPlan??[]),rangerPlan:clone(checkpointPrivate?.rangerPlan??[])},changes:actorChanges(checkpointActors,actors)});
    saved.stepHistory=entries;await setPrivateState(saved);
  }
  checkpointState=clone(next);if(checkpointState)checkpointState.stepRevision=Number(saved.stepHistory?.length??0);checkpointActors=actors;checkpointPrivate={gmPlan:clone(saved.gmPlan??[]),rangerPlan:clone(saved.rangerPlan??[])};
}
async function undoConflictStep(state){
  const latest=currentState(),saved=privateState();
  if(!game.user?.isGM||latest?.id!==state.id)return;
  if(game.messages?.some?.(m=>m.flags?.[SYSTEM_ID]?.conflictId===state.id&&m.flags?.[SYSTEM_ID]?.rollDecisionPending))return ui.notifications.warn('Finish the pending chat choice before undoing this step.');
  const history=[...(saved.stepHistory??[])],entry=history.pop();
  if(!entry)return ui.notifications.warn('No earlier step is available in this GM client.');
  try{await restoreChanges(entry.changes);}catch(error){return ui.notifications.warn(error.message);}
  const restored=clone(entry.state);restored.planningRevision=Number(latest.planningRevision??0)+1;
  for(const side of ['gm','ranger'])delete restored[side].disposition.pendingRoll;
  if(restored.stage==='action'&&restored.rolls?.gm&&restored.rolls?.ranger)restored.reopenedForCorrection=true;
  suppressCheckpoint=true;
  try{
    await setPrivateState({...saved,...entry.private,conflictId:restored.id,exchange:restored.exchange,planningRevision:restored.planningRevision,stepHistory:history});
    lockedPlanCache.set(state.id,entry.private);draftPlans.delete(state.id);weaponDrafts.delete(state.id);
    await setPublicState(restored);
    checkpointState=clone(restored);checkpointActors=snapshotActors([...new Set([...restored.ranger.participantIds,...gmParticipants(restored)])]);checkpointPrivate=clone(entry.private);
    for(const m of game.messages.filter(m=>m.flags?.[SYSTEM_ID]?.conflictId===state.id&&Number(m.flags[SYSTEM_ID].stepRevision??0)>=history.length&&!m.flags[SYSTEM_ID].superseded))await m.update({'flags.realm-guard.superseded':true,content:`<div class="realm-guard rg-roll-undone"><b>Conflict step undone · previous result no longer applies</b><details><summary>Previous result</summary>${m.content}</details></div>`});
  }finally{suppressCheckpoint=false;}
}

async function undoConflictRollMessage(message,{requester=game.user,confirmed=false}={}){
  const author=message?.author?.id??message?.user?.id??message?.user;
  if(!requester.isGM&&(author!==requester.id||!canBackConflict(currentState(),requester)))return;
  if(!game.user.isGM){if(!await foundry.applications.api.DialogV2.confirm({window:{title:'Undo your Conflict roll'},content:'<p>Undo your roll and subsequent Conflict steps, restoring their tracked changes?</p>',modal:false}))return;game.socket.emit(SOCKET_CHANNEL,{type:'conflict-intent',intent:'undoRoll',conflictId:currentState()?.id,senderId:game.user.id,payload:{messageId:message.id,revision:Number(currentState()?.stateRevision??0)}});return;}
  const state=currentState(),flags=message?.flags?.[SYSTEM_ID],revision=Number(flags?.stepRevision);
  if(!state||flags?.conflictId!==state.id||!Number.isInteger(revision)||flags.superseded)return;
  const history=privateState().stepHistory??[];
  if(revision>=history.length)return ui.notifications.warn('Finish the roll before undoing it.');
  if(!confirmed&&!await foundry.applications.api.DialogV2.confirm({window:{title:'Undo Conflict roll'},content:'<p>Undo this roll and all subsequent Conflict steps? Their tracked character changes will be restored, and later results marked as superseded.</p>',modal:false}))return;
  return serializeConflictWrite(async()=>{
    const steps=(privateState().stepHistory??[]).slice(revision).reverse();
    try{validateUndoSeries(steps.map(s=>s.changes));}catch(e){return ui.notifications.warn(e.message);}
    for(let i=0;i<steps.length;i++){const before=(privateState().stepHistory??[]).length;await undoConflictStep(currentState());if((privateState().stepHistory??[]).length===before)break;}
  });
}
