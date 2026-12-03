import { installLegacySession } from './module/legacy-session.mjs';
import {installLegacyTraitsLibrary} from './module/legacy-traits-library.mjs';
import {installLegacyTokenHud} from './module/legacy-token-hud.mjs';
import { installLegacyTalentLibrary } from './module/legacy-talent-library.mjs';
import { installLegacyConflictSetupView } from './module/legacy-conflict-setup-view.mjs';
import { installLegacyChatFollow } from './module/legacy-chat-follow.mjs';
import { installLegacyBreak } from './module/legacy-break.mjs';
import { installLegacySessionView } from './module/legacy-session-view.mjs';
import { installLegacyChatActions } from './module/legacy-chat-actions.mjs';
import { installVersusTiebreak } from './module/versus-tiebreak.mjs';
import { installRollUndo } from './module/roll-undo.mjs';
import { installRollChat } from "./module/roll-chat.mjs";
import { installDefaultSkillProvisioning } from "./module/default-skills.mjs";
import { RealmGuardCharacterData, RealmGuardNpcData, RealmGuardRoleData, RealmGuardTraitData, RealmGuardGearData, RealmGuardConditionData, RealmGuardWiseData, RealmGuardTokenOfPowerData, RealmGuardTalentData } from "./module/data-models.mjs";
import { RealmGuardActor } from "./module/documents.mjs";
import { RealmGuardActorSheet } from "./sheets/actor-sheet.mjs";
import { RealmGuardNpcSheet } from "./sheets/npc-sheet.mjs";
import { RealmGuardItemSheet } from "./sheets/item-sheet.mjs";
import { installTokenConditionHud, installConditionTokenHover, installGmMassConditionHud, installConditionRuleAlignment, syncConditionEffect } from "./module/conditions.mjs";
import { installEndSession } from "./module/end-session.mjs";
import { installGmDock } from "./module/gm-dock.mjs";
import { installTurnManager } from "./module/turns.mjs";
import { installRealmGuardArt } from "./module/theme-art.mjs";
import { installInventoryQaTools } from "./module/qa-tools.mjs";
import { installInventoryMigration } from "./module/inventory.mjs";
import { installEquipmentSilhouette } from "./module/equipment-silhouette.mjs";
import { installRecruitment } from "./module/recruitment.mjs";
import { installPartyCharacterView } from "./module/party-character-view.mjs";
import { installConflictEngine } from "./module/conflicts.mjs";
import { installGmTools } from "./module/gm-tools.mjs";
import { installProgression } from "./module/progression.mjs";
import { installStarterCompendiums } from "./module/compendiums.mjs";
import { installContentStudio } from "./module/content-studio.mjs";
import { installSystemAudit } from "./module/system-audit.mjs";
import { installRealmGuardManual } from "./module/manual.mjs";
import { installObstacleWorkflow } from "./module/obstacles.mjs";
import { installTeamworkWorkflow } from "./module/teamwork.mjs";
import { installNpcBuilder } from "./module/npc-builder.mjs";
import { installContextHelp } from "./module/context-help.mjs";
import { installTokenNameHover } from "./module/token-hover.mjs";
import { installPlayerChecks } from "./module/legacy-player-checks.mjs";
import { installTokenMiniSheet } from "./module/token-mini-sheet.mjs";
import { installCoreBaseline } from "./module/core-baseline.mjs";
import { installRulesProfileInfrastructure } from "./module/rules-profile-service.mjs";
import { installM10DFoundation } from "./module/m10d-tb2e-foundation.mjs";
import { installM10ProfileConversionPreview } from "./module/m10-profile-service.mjs";
import { installProfileManagementMenu } from "./module/profile-management-menu.mjs";
import { installEffectEngineInfrastructure } from "./module/effect-engine-service.mjs";
import { installTalentEffectShadow } from "./module/talent-effect-shadow.mjs";
import { installTestEngineInfrastructure } from "./module/test-engine-service.mjs";
import { installTestParityShadow } from "./module/test-parity-service.mjs";
import { installUntrainedVersusUi } from "./module/untrained-versus-ui.mjs";
import { installCustomRollParityAction } from "./module/custom-roll-parity-ui.mjs";
import { installCustomContentCompatibilityQa } from "./module/custom-content-compatibility.mjs";
import { installM4CoreServices } from "./module/m4-core-service.mjs";
import { installM4AdvancementShadowBridge } from "./module/m4-advancement-shadow-bridge.mjs";
import { installM4NatureShadowParity } from "./module/m4-nature-shadow-parity.mjs";
import { installM4ConditionRecoveryShadowParity } from "./module/m4-condition-recovery-shadow-parity.mjs";
import { installM5CoreServices } from "./module/m5-core-service.mjs";
import { installM6ConflictShadow } from "./module/m6-conflict-shadow.mjs";
import { installM7SessionShadow } from "./module/m7-session-shadow.mjs";
import { installM8SocialNetworkFoundation } from "./module/m8-social-network-service.mjs";
import { installM9CreationShadow } from "./module/m9-creation-shadow.mjs";
import { installActorSheetScrollPersistence } from "./module/actor-sheet-scroll-state.mjs";
import { installWindowPositionPersistence } from "./module/window-position-service.mjs";
import { installSkillRollUx } from "./module/skill-roll-ux.mjs";
import { installLegacyCharacterWorkspace } from "./module/legacy-character-workspace.mjs";
import { installLegacySheetLayoutSettings } from "./module/legacy-sheet-layouts.mjs";
import { installLegacySceneMenu } from "./module/legacy-scene-menu.mjs";
import { installHotbarControlsDock } from "./module/hotbar-controls-dock.mjs";

const HOTBAR_SETTING = "showMacroHotbar";
function applyMacroHotbarVisibility(value) {
  document.documentElement.classList.toggle("rg-hide-macro-hotbar", !value);
}

Hooks.once("init", () => {
  console.log(`Realm Guard / Torchbearer | Initializing v${game.system?.version ?? "1.13.0-qa.17"}`);

  installCoreBaseline();

  CONFIG.Actor.documentClass = RealmGuardActor;
  CONFIG.Actor.dataModels = { character: RealmGuardCharacterData, npc: RealmGuardNpcData };
  CONFIG.Item.dataModels = {
    role: RealmGuardRoleData,
    trait: RealmGuardTraitData,
    gear: RealmGuardGearData,
    wise: RealmGuardWiseData,
    condition: RealmGuardConditionData,
    tokenOfPower: RealmGuardTokenOfPowerData,
    talent: RealmGuardTalentData
  };

  const { DocumentSheetConfig } = foundry.applications.apps;
  installUntrainedVersusUi(RealmGuardActorSheet);
  installCustomRollParityAction(RealmGuardActorSheet);
  installSkillRollUx(RealmGuardActorSheet, RealmGuardActor);
  installEquipmentSilhouette(RealmGuardActorSheet);
  installActorSheetScrollPersistence(RealmGuardActorSheet);
  installLegacyCharacterWorkspace(RealmGuardActorSheet);
  installLegacySceneMenu(RealmGuardActorSheet);
  installWindowPositionPersistence();
  game.settings.register("realm-guard", HOTBAR_SETTING, {
    name: "Show Macro Hotbar",
    hint: "Show the numbered macro slots and their controls at the bottom of the screen.",
    scope: "user",
    config: true,
    type: Boolean,
    default: false,
    onChange: applyMacroHotbarVisibility
  });
  Hooks.once("ready", () => applyMacroHotbarVisibility(game.settings.get("realm-guard", HOTBAR_SETTING)));
  installHotbarControlsDock();
  DocumentSheetConfig.registerSheet(Actor, "realm-guard", RealmGuardActorSheet, { types: ["character"], makeDefault: true, label: "Realm Guard / Torchbearer Ranger Sheet" });

  installProfileManagementMenu();
  installRulesProfileInfrastructure();
  installLegacySheetLayoutSettings();
  installM10ProfileConversionPreview();
  installM10DFoundation();
  installEffectEngineInfrastructure();
  installTalentEffectShadow();
  installTestEngineInfrastructure();
  installTestParityShadow(RealmGuardActor);
  installCustomContentCompatibilityQa();
  installM4CoreServices();
  installM4AdvancementShadowBridge(RealmGuardActor, RealmGuardActorSheet);
  installM4NatureShadowParity(RealmGuardActor);
  installM4ConditionRecoveryShadowParity(RealmGuardActor, RealmGuardActorSheet);
  installM5CoreServices();
  installM6ConflictShadow();
  installM7SessionShadow();
  installM8SocialNetworkFoundation();
  installM9CreationShadow();

  installTokenConditionHud();
  installLegacyTokenHud();
  installConditionTokenHover();
  installGmMassConditionHud();
  installDefaultSkillProvisioning();
  installConditionRuleAlignment();
  installGmDock();
  installTurnManager();
  installEndSession();
  installRealmGuardArt();
  installInventoryQaTools();
  installInventoryMigration();
  installRecruitment();
  installPartyCharacterView();
  installObstacleWorkflow();
  installTeamworkWorkflow();
  installNpcBuilder();
  installContextHelp();
  installTokenNameHover();
  installPlayerChecks();
  installTokenMiniSheet();
  installConflictEngine();
  installRollChat();
  installLegacySession();
  installLegacyTraitsLibrary();
  installLegacyTalentLibrary();
  installLegacyConflictSetupView();
  installLegacyChatFollow();
  installLegacyBreak();
  installLegacySessionView();
  installLegacyChatActions(RealmGuardActorSheet);
  installVersusTiebreak();
  installRollUndo(RealmGuardActorSheet);
  installGmTools();
  installProgression();
  installStarterCompendiums();
  installContentStudio();
  installSystemAudit();
  installRealmGuardManual();

  DocumentSheetConfig.registerSheet(Actor, "realm-guard", RealmGuardNpcSheet, { types: ["npc"], makeDefault: true, label: "Realm Guard / Torchbearer NPC Sheet" });
  DocumentSheetConfig.registerSheet(Item, "realm-guard", RealmGuardItemSheet, { types: ["role", "trait", "wise", "gear", "condition", "tokenOfPower", "talent"], makeDefault: true, label: "Realm Guard / Torchbearer Item Sheet" });
});

Hooks.on("updateItem", async (item, changes, options, userId) => {
  if (userId !== game.user.id || options?.realmGuardSkipConditionSync) return;
  if (item.type !== "condition" || !item.parent) return;
  const flat = foundry.utils.flattenObject(changes);
  const relevant = ["name", "system.active", "system.icon"].some(k => k in flat);
  if (relevant) await syncConditionEffect(item.parent, item);
});

Hooks.on("deleteItem", async (item, _options, userId) => {
  if (userId !== game.user.id || item.type !== "condition" || !item.parent) return;
  const effect = item.parent.effects.find(e => e.getFlag("realm-guard", "conditionItemId") === item.id);
  if (effect) await effect.delete();
});

Hooks.on("deleteActiveEffect", async (effect, _options, userId) => {
  if (userId !== game.user.id) return;
  const itemId = effect.getFlag("realm-guard", "conditionItemId");
  const actor = effect.parent;
  if (!itemId || !(actor instanceof Actor)) return;
  const item = actor.items.get(itemId);
  if (item?.type === "condition" && item.system.active) await item.update({ "system.active": false }, { realmGuardSkipConditionSync: true });
});
