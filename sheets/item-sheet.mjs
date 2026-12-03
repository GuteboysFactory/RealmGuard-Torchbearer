import { legacyMixedPolishEnabled } from "../module/legacy-mixed-scope.mjs";
import { fitWindowToViewport } from "../module/window-position-service.mjs";
import { normalizeContainerPreset, detachContainedGear } from "../module/inventory.mjs";
import { getActiveProfileCapabilities } from "../module/rules-profile-service.mjs";
import { isDefaultSkill } from "../module/default-skills.mjs";
import { postRankIncrease, postWiseLearned } from "../module/advancement.mjs";
const { ItemSheetV2 } = foundry.applications.sheets;
const { HandlebarsApplicationMixin } = foundry.applications.api;

function usesRatedWises() {
  try { return getActiveProfileCapabilities().presentation.showRatedWiseControls === true; }
  catch (_error) { return false; }
}

export class RealmGuardItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["realm-guard", "item-sheet"],
    position: { width: 590, height: 620 },
    window: { resizable: true },
    actions: { deleteSkill: RealmGuardItemSheet._deleteSkill },
    form: { closeOnSubmit: false, submitOnChange: true, handler: RealmGuardItemSheet._onSubmit }
  };
  static PARTS = { main: { template: "systems/realm-guard/templates/item/item.hbs" } };

  get canDeleteSkill() {
    const item = this.item;
    return this.isEditable && item.type === "role" && item.parent?.type === "character"
      && item.parent.items.get(item.id) === item && !isDefaultSkill(item);
  }

  static async _deleteSkill() {
    if (!this.canDeleteSkill) return;
    const name = foundry.utils.escapeHTML(this.item.name);
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Delete Skill" },
      content: `<p>Delete <strong>${name}</strong> from this character?</p>`,
      rejectClose: false
    });
    if (confirmed && this.canDeleteSkill) await this.item.delete();
  }

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    if (!options.isFirstRender) return;
    const { width, height } = options.position;
    const size = this.item.type === "talent"
      ? fitWindowToViewport(Math.max(width, 720), Math.max(height, 760))
      : fitWindowToViewport(width, height);
    Object.assign(options.position, size);
  }

  static async _onSubmit(event, form, formData) {
    if (!this.isEditable) return;
    // DocumentSheetV2 expects handlers to normalize FormDataExtended through
    // _processFormData before document updates. This yields one expanded object
    // and prevents dotted form keys from conflicting with nested Strict Wise data.
    let updateData = this._processFormData(event, form, formData);
    const actor = this.item.parent;
    const previousRating = Number(this.item.system?.rating ?? 0);
    const wiseName = String(updateData.name ?? "").trim();
    const learningWise = actor?.type === "character" && this.item.type === "wise"
      && this.item.getFlag("realm-guard", "pendingWiseLearning") && wiseName && wiseName !== "New Wise";
    if (learningWise) foundry.utils.setProperty(updateData, "flags.realm-guard.-=pendingWiseLearning", null);
    let wiseRerender = false;
    if (this.item.type === "wise" && usesRatedWises()) {
      const nextRating = Number(foundry.utils.getProperty(updateData, "system.rating") ?? previousRating);
      wiseRerender = nextRating !== previousRating;
      if (wiseRerender && nextRating > 0) {
        foundry.utils.setProperty(updateData, "system.learning.passNeeded", nextRating);
        foundry.utils.setProperty(updateData, "system.learning.failNeeded", Math.max(0, nextRating - 1));
      }
    }
    if (this.item.type === "gear") {
      const previousType = String(this.item.system.inventory?.containerType ?? "none");
      updateData = normalizeContainerPreset(updateData, this.item.system);
      const nextType = String(foundry.utils.getProperty(updateData, "system.inventory.containerType") ?? previousType);
      if (previousType !== "none" && nextType === "none" && this.item.parent) await detachContainedGear(this.item.parent, this.item.id);
    }
    const gearRerender = this.item.type === "gear" && String(this.item.system.inventory?.containerType ?? "none") !== String(foundry.utils.getProperty(updateData, "system.inventory.containerType") ?? this.item.system.inventory?.containerType ?? "none");
    const tokenRerender = this.item.type === "tokenOfPower" && (
      String(this.item.system.linkType ?? "skill") !== String(foundry.utils.getProperty(updateData, "system.linkType") ?? this.item.system.linkType ?? "skill") ||
      String(this.item.system.effectMode ?? "level") !== String(foundry.utils.getProperty(updateData, "system.effectMode") ?? this.item.system.effectMode ?? "level") ||
      Number(this.item.system.level ?? 1) !== Number(foundry.utils.getProperty(updateData, "system.level") ?? this.item.system.level ?? 1)
    );
    const talentRerender = this.item.type === "talent" && (
      String(this.item.system.linkType ?? "skill") !== String(foundry.utils.getProperty(updateData, "system.linkType") ?? this.item.system.linkType ?? "skill") ||
      String(this.item.system.effectMode ?? "dice") !== String(foundry.utils.getProperty(updateData, "system.effectMode") ?? this.item.system.effectMode ?? "dice") ||
      String(this.item.system.frequency ?? "session") !== String(foundry.utils.getProperty(updateData, "system.frequency") ?? this.item.system.frequency ?? "session")
    );
    const updated = await this.item.update(updateData);
    if (updated && learningWise && !this.item.getFlag("realm-guard", "pendingWiseLearning")) {
      await postWiseLearned(actor, this.item);
    }
    if (updated && actor?.type === "character" && ["role", "trait"].includes(this.item.type)
      && Number(this.item.system.rating) > previousRating) {
      await postRankIncrease(actor, this.item, previousRating);
    }
    if (wiseRerender || gearRerender || tokenRerender || talentRerender) await this.render({ force: true });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return foundry.utils.mergeObject(context, {
      item: this.item,
      system: this.item.system,
      isRole: this.item.type === "role",
      canDeleteSkill: this.canDeleteSkill,
      legacyMixedPolish: legacyMixedPolishEnabled(),
      beginnerAbilityAutomatic: !["will", "health"].includes(this.item.system.beginnerAbility),
      beginnerAbilityWill: this.item.system.beginnerAbility === "will",
      beginnerAbilityHealth: this.item.system.beginnerAbility === "health",
      isTrait: this.item.type === "trait",
      isWise: this.item.type === "wise",
      showRatedWiseControls: usesRatedWises(),
      isTokenOfPower: this.item.type === "tokenOfPower",
      isTalent: this.item.type === "talent",
      talentFrequencyPassive: this.item.type === "talent" && String(this.item.system.frequency ?? "session") === "passive",
      talentFrequencySession: this.item.type === "talent" && String(this.item.system.frequency ?? "session") === "session",
      talentFrequencyConflict: this.item.type === "talent" && String(this.item.system.frequency ?? "session") === "conflict",
      talentLinkSkill: this.item.type === "talent" && String(this.item.system.linkType ?? "skill") === "skill",
      talentLinkAbility: this.item.type === "talent" && String(this.item.system.linkType ?? "skill") === "ability",
      talentLinkGeneral: this.item.type === "talent" && String(this.item.system.linkType ?? "skill") === "general",
      talentEffectDice: this.item.type === "talent" && String(this.item.system.effectMode ?? "dice") === "dice",
      talentEffectReroll: this.item.type === "talent" && this.item.system.effectMode === "reroll",
      talentEffectManual: this.item.type === "talent" && String(this.item.system.effectMode ?? "dice") === "manual",
      talentAbilityWill: this.item.type === "talent" && String(this.item.system.linkedAbility ?? "") === "will",
      talentAbilityHealth: this.item.type === "talent" && String(this.item.system.linkedAbility ?? "") === "health",
      talentAbilityNature: this.item.type === "talent" && String(this.item.system.linkedAbility ?? "") === "nature",
      talentAbilityResources: this.item.type === "talent" && String(this.item.system.linkedAbility ?? "") === "resources",
      talentAbilityCircles: this.item.type === "talent" && String(this.item.system.linkedAbility ?? "") === "circles",
      tokenLevel1: this.item.type === "tokenOfPower" && Number(this.item.system.level ?? 1) === 1,
      tokenLevel2: this.item.type === "tokenOfPower" && Number(this.item.system.level ?? 1) === 2,
      tokenLevel3: this.item.type === "tokenOfPower" && Number(this.item.system.level ?? 1) === 3,
      tokenLinkSkill: this.item.type === "tokenOfPower" && String(this.item.system.linkType ?? "skill") === "skill",
      tokenLinkSpecific: this.item.type === "tokenOfPower" && String(this.item.system.linkType ?? "skill") === "specific",
      tokenEffectLevel: this.item.type === "tokenOfPower" && String(this.item.system.effectMode ?? "level") === "level",
      tokenEffectManual: this.item.type === "tokenOfPower" && String(this.item.system.effectMode ?? "level") === "manual",
      tokenOriginElven: this.item.type === "tokenOfPower" && String(this.item.system.origin ?? "") === "elven",
      tokenOriginDwarven: this.item.type === "tokenOfPower" && String(this.item.system.origin ?? "") === "dwarven",
      tokenOriginAncient: this.item.type === "tokenOfPower" && String(this.item.system.origin ?? "") === "ancient",
      tokenOriginOther: this.item.type === "tokenOfPower" && !["elven","dwarven","ancient"].includes(String(this.item.system.origin ?? "")),
      isGear: this.item.type === "gear",
      gearContainerNone: this.item.type === "gear" && String(this.item.system.inventory?.containerType ?? "none") === "none",
      gearContainerBackpack: this.item.type === "gear" && String(this.item.system.inventory?.containerType ?? "none") === "backpack",
      gearContainerSatchel: this.item.type === "gear" && String(this.item.system.inventory?.containerType ?? "none") === "satchel",
      gearContainerCustom: this.item.type === "gear" && String(this.item.system.inventory?.containerType ?? "none") === "custom",
      isCondition: this.item.type === "condition",
      recoveryIsManual: this.item.type === "condition" && this.item.system.recoveryType === "manual",
      recoveryIsAbility: this.item.type === "condition" && this.item.system.recoveryType === "ability",
      recoveryIsRole: this.item.type === "condition" && this.item.system.recoveryType === "role",
      recoveryAbilityIsWill: this.item.type === "condition" && this.item.system.recoveryAbility === "will",
      recoveryAbilityIsHealth: this.item.type === "condition" && this.item.system.recoveryAbility === "health",
      recoveryAbilityIsNature: this.item.type === "condition" && this.item.system.recoveryAbility === "nature",
      recoveryAbilityIsResources: this.item.type === "condition" && this.item.system.recoveryAbility === "resources",
      recoveryAbilityIsCircles: this.item.type === "condition" && this.item.system.recoveryAbility === "circles"
    }, { inplace: false });
  }
}
