import assert from "node:assert/strict";
import { actorData, installPlaytestFixture } from "./lib/playtest-foundry-fixture.mjs";

const fx = installPlaytestFixture();
const { RealmGuardActor } = await import("../module/documents.mjs");
const { RealmGuardActorSheet } = await import("../sheets/actor-sheet.mjs");
const { matchingRollSources } = await import("../module/roll-source-picker.mjs");
const { resolveLegacyRollTarget } = await import("../module/legacy-roll-targets.mjs");
const { refreshRulesProfileRuntime } = await import("../module/rules-profile-service.mjs");
refreshRulesProfileRuntime();

const essylt = new RealmGuardActor({ ...actorData("essylt"), name: "Essylt", type: "npc" });
essylt.items.splice(essylt.items.findIndex(item => item.type === "wise"), 1);
const imir = new RealmGuardActor({ ...actorData("imir"), name: "Imir" });
const offMap = new RealmGuardActor({ ...actorData("off-map"), name: "Off-map", type: "npc" });
game.actors.push(essylt, imir, offMap);
globalThis.canvas = { tokens: { placeables: [{ id: "imir-token", actor: imir, visible: true }] } };

const names = ["Administrator", "Fighter", "Haggler", "Health"].map(name => ({ name }));
assert.deepEqual(matchingRollSources(names, "").map(row => row.name), []);
assert.deepEqual(matchingRollSources(names, "F").map(row => row.name), ["Fighter"]);
assert.deepEqual(matchingRollSources(names, "h").map(row => row.name), ["Haggler", "Health"]);
const manualTarget = successes => ({
  rollMode: { value: "manual-versus" }, opponentSuccesses: { value: successes }, extraDice: { value: "1" }
});
assert.equal(resolveLegacyRollTarget(essylt, manualTarget("")), null);
assert.equal(resolveLegacyRollTarget(essylt, manualTarget("-1")), null);
assert.equal(resolveLegacyRollTarget(essylt, manualTarget("1.5")), null);
assert.equal(resolveLegacyRollTarget(essylt, manualTarget("0")).obstacle, 0);
assert.equal(resolveLegacyRollTarget(essylt, {
  rollMode: { value: "versus" }, opponentActorId: { value: offMap.id }
}).challengeTarget.id, offMap.id);

const sheet = actor => ({ actor, render: async () => {} });
const rollWill = async (target, faces, extras = {}) => {
  fx.dice.push(faces);
  fx.dialogs.push(dialog => {
    assert.match(dialog.content, /name="tapNature"/);
    return dialog.buttons.find(button => button.action === "roll").callback(null, { form: { elements: { ...target, ...extras } } });
  });
  await RealmGuardActorSheet._rollAbility.call(sheet(essylt), null, { dataset: { ability: "will" } });
  return fx.messages.at(-1);
};
essylt.system.resources.fate.value = 0;
const directed = await rollWill({
  rollMode: { value: "versus" }, opponentActorId: { value: imir.id },
  opponentTokenId: { value: "imir-token" }, extraDice: { value: "1" }
}, [4, 4, 1, 1, 1]);
assert.equal(directed.flags["realm-guard"].challenge.target.id, imir.id);
assert.match(directed.content, /5D/);
assert.match(directed.content, /Extra Dice/);

const manual = await rollWill(manualTarget("2"), [4, 4, 1, 1, 1]);
assert.match(manual.content, /Manual Versus/);
assert.match(manual.content, /Opponent successes/);
assert.match(manual.content, /Resolve the tie at the table/);
assert.equal(manual.flags["realm-guard"].challenge, undefined);
assert.equal(manual.flags["realm-guard"].versusTie, undefined);

essylt.system.attributes.nature.value = 1;
const spent = essylt.system.resources.persona.value;
const tapped = await rollWill({ rollMode: { value: "standard" } }, [4, 4, 1, 1, 1], { tapNature: { checked: true } });
assert.match(tapped.content, /Tap Nature/);
assert.equal(essylt.system.resources.persona.value, spent - 1);
const { installCustomRollParityAction } = await import("../module/custom-roll-parity-ui.mjs");
installCustomRollParityAction(RealmGuardActorSheet);
fx.dice.push([4, 1, 1]);
fx.dialogs.push(dialog => dialog.buttons.find(button => button.action === "roll").callback(null, { form: { elements: {
  dice: { value: "2" }, obstacle: { value: "1" }, tapNature: { checked: true }, natureScope: { value: "against" }
} } }));
await RealmGuardActorSheet.DEFAULT_OPTIONS.actions.customRoll.call(sheet(essylt));
assert.match(fx.messages.at(-1).content, /Tap Nature/);
assert.match(fx.messages.at(-1).content, /Nature Tax/);
assert.equal(essylt.system.resources.persona.value, spent - 2);

const role = imir.items.get("scout");
role.system.learning = { passed: 1, failed: 1 };
await RealmGuardActorSheet._recordLearning.call(sheet(imir), role, true);
assert.equal(role.system.rating, 3);
assert.deepEqual(role.system.learning, { passed: 0, failed: 0, passNeeded: 3, failNeeded: 2 });
assert.equal(fx.messages.filter(row => row.content.includes("Scout 2 → 3")).length, 1);
await Promise.all([
  RealmGuardActorSheet._autoAdvanceRole.call(sheet(imir), role),
  RealmGuardActorSheet._autoAdvanceRole.call(sheet(imir), role)
]);
assert.equal(fx.messages.filter(row => row.content.includes("Scout 2 → 3")).length, 1);

console.log("PASS legacy-roll-stage-smoke · source prefixes, NPC Will 5D, off-map target, Manual Versus, Tap Nature and single advancement");
