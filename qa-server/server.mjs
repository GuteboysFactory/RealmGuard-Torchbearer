import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, relative } from "node:path";

const documentId = /^[A-Za-z0-9]{16}$/;
const packIdPattern = /^world\.[\w-]+$/;
const isLoopback = address => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);

function rejectPublicNotes(documentClass, readNotes) {
  for (const hook of ["_preCreate", "_preUpdate"]) {
    const original = documentClass.prototype[hook];
    documentClass.prototype[hook] = async function (data, ...args) {
      if (await readNotes(data, this)) throw Error("Save Character Notes through the private notes panel.");
      return original.call(this, data, ...args);
    };
  }
}

function openStore(data, worldId) {
  const directory = join(data, "Config", "realm-guard-private-notes");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, worldId + ".json");
  let records = {};
  try {
    records = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    get: id => Object.hasOwn(records, id) ? records[id] : { text: "", revision: 0 },
    set(id, text, revision, migratedFrom = records[id]?.migratedFrom ?? []) {
      const value = { text, revision, migratedFrom };
      const next = { ...records, [id]: value };
      const temporary = file + "." + randomUUID();
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      renameSync(temporary, file);
      records = next;
      return { text, revision };
    }
  };
}

export async function installPrivateNotes(express, { data, worldId }) {
  const { game, db } = globalThis;
  if (!game.ready || game.world?.id !== worldId || game.system?.id !== "realm-guard" ||
      relative(data, globalThis.paths.user) !== "") throw Error("Only the selected local QA world may start.");
  const world = game.world;
  const source = await db.Actor.find({ type: "character" });
  const characterIds = new Set(source.map(actor => actor.id));
  const scenes = await db.Scene.find();
  const isActorPack = (id, pack) => typeof id === "string" && packIdPattern.test(id) &&
    (pack?.documentName === "Actor" || pack?.packData?.type === "Actor");
  const actorPacks = [...db.packs].filter(([id, pack]) => isActorPack(id, pack));

  const store = openStore(data, worldId);
  const mode = "realm-guard.privateCharacterNotesEnabled";
  if (await db.Setting.getValue(mode) !== true) await db.Setting.set(mode, true);
  let migrated = 0;
  const archive = async (doc, key, origin, label = "") => {
    const text = doc.system.notes;
    if (!text) return;
    const saved = store.get(key);
    const origins = saved.migratedFrom ?? [];
    if (!origins.includes(origin)) {
      const append = label ? `${label}\n${text}` : text;
      const merged = !saved.text ? append : saved.text === text ? text : `${saved.text}\n\n${append}`;
      store.set(key, merged, saved.revision + 1, [...origins, origin]);
    }
    doc.updateSource({ "system.notes": "" });
    if (doc.system.notes) throw Error("Legacy Notes could not be cleared.");
    await doc.save();
    migrated++;
  };
  for (const actor of source) await archive(actor, actor.id, `Actor.${actor.id}`);
  for (const scene of scenes) {
    for (const token of scene.tokens) {
      if (characterIds.has(token.actorId) && token.delta?.system?.notes) {
        await archive(token.delta, token.actorId, `Scene.${scene.id}.Token.${token.id}`, `Notes from token ${token.name} (${scene.name})`);
      }
    }
  }
  for (const [id, pack] of actorPacks) {
    for (const actor of await pack.find({ type: "character" })) {
      await archive(actor, `${id}:${actor.id}`, `${id}:${actor.id}`);
    }
  }
  if ((await db.Actor.find({ type: "character" })).some(actor => actor.system.notes)) {
    throw Error("Legacy notes could not be removed from world actors.");
  }
  rejectPublicNotes(db.Actor, (change, actor) => (change.type ?? actor.type) === "character" &&
    (change.system?.notes || change["system.notes"]));
  const isCharacter = async id => id && (await db.Actor.get(id))?.type === "character";
  rejectPublicNotes(db.ActorDelta, async (change, delta) => (change.system?.notes || change["system.notes"]) &&
    await isCharacter(delta.parent?.actorId));
  rejectPublicNotes(db.Token, async (change, token) => (change.delta?.system?.notes || change["delta.system.notes"]) &&
    await isCharacter(change.actorId ?? token.actorId));
  globalThis.logger.info(`Realm Guard QA | Migrated ${migrated} character notes before accepting connections.`);

  const route = `/${(express.routePrefix ?? "").split("/").filter(Boolean).concat("realm-guard-private-notes").join("/")}/:actorId`;
  const handle = async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!isLoopback(req.socket.remoteAddress) || game.world !== world || !game.ready) return res.sendStatus(404);
    if (req.method === "PUT" && (!req.is("application/json") ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin"))) {
      return res.sendStatus(403);
    }
    const userId = express.sessions.get(req, res)?.worlds[worldId];
    if (!userId) return res.status(401).json({ error: "Sign in to Foundry to use Character Notes." });
    const { actorId } = req.params;
    if (!documentId.test(actorId)) return res.sendStatus(404);

    const packId = req.query.pack;
    const pack = typeof packId === "string" ? db.packs.get(packId) : null;
    const collection = packId === undefined ? db.Actor : isActorPack(packId, pack) ? pack : null;
    if (!collection) return res.sendStatus(404);
    return collection.db.semaphore.add(async () => {
      const user = await db.User.findOne({ _id: userId });
      const actor = await collection.findOne({ _id: actorId, type: "character" });
      if (game.world !== world || !game.ready) return res.sendStatus(404);
      if (!user || !user.role || express.sessions.get(req, res)?.worlds[worldId] !== userId) {
        return res.sendStatus(401);
      }
      if (!actor || (packId ? !user.hasRole(4) : !actor.testUserPermission(user, "OWNER"))) return res.sendStatus(404);
      const key = packId ? `${packId}:${actor.id}` : actor.id;
      const { text: currentText, revision: currentRevision } = store.get(key);
      if (req.method === "GET") return res.json({ text: currentText, revision: currentRevision });
      const { text, revision } = req.body ?? {};
      if (typeof text !== "string" || text.length > 100_000 || !Number.isSafeInteger(revision)) {
        return res.status(400).json({ error: "Invalid notes." });
      }
      if (revision !== currentRevision) {
        return res.status(409).json({ error: "Someone saved a newer version. Reload Notes before saving." });
      }
      return res.json(store.set(key, text, revision + 1));
    });
  };
  const routeHandler = (req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.status(500).json({ error: "Private Character Notes are unavailable." });
    });
  };
  express.app.route(route).get(routeHandler).put(routeHandler);
}
