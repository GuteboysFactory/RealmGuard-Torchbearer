import assert from "node:assert/strict";
import { actorData, installPlaytestFixture } from "./lib/playtest-foundry-fixture.mjs";

const fixture = installPlaytestFixture();
const { RealmGuardActor } = await import("../module/documents.mjs");
const { RealmGuardActorSheet } = await import("../sheets/actor-sheet.mjs");
const { traitPositiveAvailable } = await import("../module/traits.mjs");
const { refreshRulesProfileRuntime } = await import("../module/rules-profile-service.mjs");
refreshRulesProfileRuntime();

const actor = new RealmGuardActor(actorData());
for (const id of ["tough", "quiet"]) actor.items.push({ id, name: id, type: "trait", system: { rating: 1 } });
await actor.setFlag("realm-guard", "traitSessionUses", { tough: 1, quiet: 1 });
const sheet = { actor, isEditable: true, rendered: true, async render() {} };
const row = { closest: () => ({ dataset: { itemId: "tough" } }) };

game.user = fixture.player;
await RealmGuardActorSheet._resetLockedTrait.call(sheet, null, row);
assert.equal(traitPositiveAvailable(actor, actor.items.get("tough")), false);
await RealmGuardActorSheet._manageProgression.call(sheet);
assert.equal(actor.system.progression.spentFate, 0);

game.user = fixture.gm;
await RealmGuardActorSheet._resetLockedTrait.call(sheet, null, row);
assert.equal(traitPositiveAvailable(actor, actor.items.get("tough")), true);
assert.equal(traitPositiveAvailable(actor, actor.items.get("quiet")), false);
fixture.dialogs.push({ fate: NaN, persona: 7 }, { fate: 12, persona: 7 });
await RealmGuardActorSheet._manageProgression.call(sheet);
assert.equal(actor.system.progression.spentPersona, 0);
await RealmGuardActorSheet._manageProgression.call(sheet);
assert.equal(actor.system.progression.spentFate, 12);
assert.equal(actor.system.progression.spentPersona, 7);
assert.equal(actor.system.resources.fate.value, 3);
assert.equal(actor.system.resources.persona.value, 3);
console.log("PASS sheet GM corrections · permission, one Trait reset, spent totals and untouched balances");
