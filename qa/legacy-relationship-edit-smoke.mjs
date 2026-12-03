import assert from "node:assert/strict";
import { actorData, installPlaytestFixture } from "./lib/playtest-foundry-fixture.mjs";

const fixture = installPlaytestFixture();
const { RealmGuardActor } = await import("../module/documents.mjs");
const { RealmGuardNpcSheet } = await import("../sheets/npc-sheet.mjs");
const { buildM8RelationshipSheetView, ensureM8RecruitmentNetwork, updateM8RelationshipStatus, updateM8Person } =
  await import("../module/m8-social-network-service.mjs");

const imir = new RealmGuardActor(actorData("imir"));
const other = new RealmGuardActor(actorData("other"));
const parent = new RealmGuardActor({ ...actorData("parent"), type: "npc" });
const enemy = new RealmGuardActor({ ...actorData("enemy"), type: "npc" });
const replacement = new RealmGuardActor({ ...actorData("replacement"), type: "npc" });
game.actors.push(imir, other, parent, enemy, replacement);
const person = { name: "Dugtan", profession: "Carpenter", people: "Human", location: "Rhudaur" };
await imir.setFlag("realm-guard", "recruitmentVersion", 2);
await imir.setFlag("realm-guard", "creationRelationships", [
  { slot: "parent", role: "PARENT", person: { ...person, notes: "Raised Imir" } },
  { slot: "enemy", role: "ENEMY", person: { ...person, profession: "Guard" } }
]);
await other.setFlag("realm-guard", "recruitmentVersion", 2);
await other.setFlag("realm-guard", "creationRelationships", [
  { slot: "friend", role: "FRIEND", person: { ...person, profession: "Smith" } }
]);
await ensureM8RecruitmentNetwork(imir);
const original = buildM8RelationshipSheetView(imir);
const parentRelation = original.relationships.find(row => row.role === "PARENT");
const enemyRelation = original.relationships.find(row => row.role === "ENEMY");
const friend = buildM8RelationshipSheetView(other).people[0];
await updateM8RelationshipStatus(imir, enemyRelation.id, "NEUTRAL", { reason: "Ceasefire" });
await updateM8Person(imir, parentRelation.personId, { actorUuid: parent.uuid });
await updateM8Person(imir, enemyRelation.personId, { actorUuid: enemy.uuid });
await updateM8Person(other, friend.id, { actorUuid: enemy.uuid });

await assert.rejects(updateM8Person(imir, enemyRelation.personId, { profession: "Carpenter", actorUuid: parent.uuid }), /matching Social Network person/);
await updateM8Person(imir, enemyRelation.personId, { profession: "Carpenter", actorUuid: replacement.uuid, notes: "Owes Imir a favour" });
const corrected = buildM8RelationshipSheetView(imir);
const correctedEnemy = corrected.relationships.find(row => row.id === enemyRelation.id);
assert.equal(corrected.relationships.length, 2);
assert.equal(correctedEnemy.person.id, enemyRelation.personId);
assert.equal(correctedEnemy.person.actorUuid, replacement.uuid);
assert.equal(correctedEnemy.person.profession, "Carpenter");
assert.equal(correctedEnemy.person.notes, "Owes Imir a favour");
assert.equal(correctedEnemy.history[0].reason, "Ceasefire");
assert.equal(corrected.relationships.find(row => row.id === parentRelation.id).person.notes, "Raised Imir");
assert.equal(imir.getFlag("realm-guard", "creationRelationships")[1].person.profession, "Guard");
assert.equal(buildM8RelationshipSheetView(other).people[0].profession, "Smith");
assert.equal(buildM8RelationshipSheetView(other).people[0].actorUuid, enemy.uuid);
await updateM8Person(imir, parentRelation.personId, { notes: "" });
assert.equal(buildM8RelationshipSheetView(imir).relationships.find(row => row.id === parentRelation.id).person.notes, "");
const recruitment = imir.getFlag("realm-guard", "creationRelationships");
recruitment[0].person.location = "Bree";
await imir.setFlag("realm-guard", "creationRelationships", recruitment);
const refreshedParent = buildM8RelationshipSheetView(imir).relationships.find(row => row.id === parentRelation.id).person;
assert.equal(refreshedParent.location, "Bree");
assert.equal(refreshedParent.notes, "");
assert.equal(refreshedParent.actorUuid, parent.uuid);
game.user = fixture.player;
await assert.rejects(updateM8Person(imir, enemyRelation.personId, { name: "Unauthorised" }), /Only the GM/);
game.user = fixture.gm;

const form = {};
const sheet = { actor: enemy, isEditable: true, render: async () => {} };
await enemy.update({ name: "New name" });
await RealmGuardNpcSheet._onSubmitNpc.call(sheet, { type: "change", target: { name: "system.concept", form } }, form,
  { object: { name: "Old name", "system.concept": "Fresh concept" } });
assert.equal(enemy.name, "New name");
assert.equal(enemy.system.concept, "Fresh concept");
await RealmGuardNpcSheet._onSubmitNpc.call(sheet, { type: "change", target: { name: "name", form } }, form,
  { object: { name: "  Renamed NPC  ", "system.concept": "Old concept" } });
assert.equal(enemy.name, "Renamed NPC");
assert.equal(enemy.system.concept, "Fresh concept");

const fighter = enemy.items.get("fighter");
fighter.system.rating = 0;
fixture.dialogs.push({ name: "Fighter", rating: 4 });
await RealmGuardNpcSheet._chooseNpcSkill.call(sheet);
assert.equal(fighter.system.rating, 4);
assert.equal(enemy.items.filter(item => item.name === "Fighter").length, 1);
fixture.dialogs.push({ name: "Deceiver", rating: 3 });
await RealmGuardNpcSheet._chooseNpcSkill.call(sheet);
assert.equal(enemy.items.some(item => item.name === "Deceiver"), false);

console.log("PASS legacy relation edit and NPC sheet · distinct linked contacts, preserved IDs/history, GM guard, targeted save and no duplicate Skill");
