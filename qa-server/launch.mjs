import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installPrivateNotes } from "./server.mjs";

const [appRoot, dataRoot, worldId, portArg = "30000"] = process.argv.slice(2);
const port = Number(portArg);
if (!/^[a-z0-9][a-z0-9-]*$/.test(worldId ?? "") || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw Error("Invalid local world or port.");
}
const root = await realpath(appRoot);
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const build = `${manifest.release.generation}.${manifest.release.build}`;
if (!["13.351", "14.371"].includes(build)) throw Error("Use Foundry 13.351 or 14.371.");
const data = await realpath(dataRoot);
const installedServer = await realpath(join(data, "Data", "systems", "realm-guard", "qa-server"));
const launcherDirectory = await realpath(fileURLToPath(new URL(".", import.meta.url)));
if (launcherDirectory !== installedServer) throw Error("Place these files inside the installed Realm Guard system first.");
const worldManifest = JSON.parse((await readFile(join(data, "Data", "worlds", worldId, "world.json"), "utf8")).replace(/^\uFEFF/, ""));
if (worldManifest.id !== worldId || worldManifest.system !== "realm-guard") throw Error("Unexpected world in the QA data folder.");
const dataArgument = "--dataPath=" + data;
process.argv.push(dataArgument);
process.env.FOUNDRY_VTT_DATA_PATH = data;
const load = relative => import(pathToFileURL(join(root, relative)));
await load("common/primitives/_module.mjs");
await load("common/server.mjs");
const { default: initialize } = await load("dist/init.mjs");
const { default: Express } = await load("dist/server/express.mjs");
const originalListen = Express.prototype.listen;
Express.prototype.listen = async function (...args) {
  if (!globalThis.game.ready && build === "14.371" && String(worldManifest.coreVersion).startsWith("13.")) {
    // A previous-generation world needs an explicit launch. This is an installer-created QA copy.
    const world = globalThis.packages.World.get(worldId);
    if (world.incompatibleWithCoreVersion) throw Error("The copied world is incompatible with Foundry 14.371.");
    await world.setup();
  }
  await installPrivateNotes(this, { data, worldId });
  const listen = this.server.listen;
  this.server.listen = function (port, ...listenArgs) {
    if (port !== Number(portArg)) throw Error("Unexpected QA port.");
    return listen.call(this, port, "127.0.0.1", listenArgs.at(-1));
  };
  return originalListen.apply(this, args);
};
await initialize({
  root,
  args: [
    dataArgument, "--world=" + worldId,
    "--port=" + port,
    "--hostname=127.0.0.1", "--noupnp", "--noipdiscovery"
  ]
});
