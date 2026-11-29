import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const script = fileURLToPath(import.meta.url);
const data = resolve(directory, "../../../..");
const worldsDirectory = join(data, "Data", "worlds");
const profilesDirectory = join(data, "Config", "realm-guard-notes-activation");
const readJson = async file => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
const worldPattern = /^[a-z0-9][a-z0-9-]*$/;
const fingerprint = async file => createHash("sha256").update(await readFile(file)).digest("hex");
const exists = async file => {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
};

async function checkInstallation() {
  const system = join(data, "Data", "systems", "realm-guard");
  if (await realpath(join(system, "qa-server")) !== directory ||
      (await readJson(join(system, "system.json"))).id !== "realm-guard") {
    throw Error("Open the activator inside the installed Data/systems/realm-guard folder.");
  }
}

async function validateWorld(id) {
  if (!worldPattern.test(id)) throw Error("Choose a valid Realm Guard world ID.");
  const folder = join(worldsDirectory, id);
  if (await realpath(folder) !== folder) throw Error("Choose a world folder inside this Foundry installation.");
  const world = await readJson(join(folder, "world.json"));
  if (world.id !== id || world.system !== "realm-guard") throw Error("Choose a Realm Guard world.");
  return world;
}

async function findFoundry(path) {
  const candidates = [path, join(path, "resources", "app"), join(path, "Contents", "Resources", "app"),
    join(path, "App", "resources", "app")];
  for (const candidate of candidates) {
    const manifest = join(candidate, "package.json");
    if (!(await exists(manifest)) || !(await exists(join(candidate, "dist", "init.mjs")))) continue;
    const { release } = await readJson(manifest);
    const build = `${release?.generation}.${release?.build}`;
    if (build === "13.351" || build === "14.371") return { app: await realpath(candidate), build };
    throw Error(`Foundry ${build} is installed. Private Notes supports 13.351 and 14.371.`);
  }
  throw Error("Enter the Foundry app folder (the .app bundle on macOS, or the folder containing package.json).");
}

function validateNode(build) {
  const minimum = build === "14.371" ? 24 : 22;
  if (Number(process.versions.node.split(".")[0]) < minimum) throw Error(`Foundry ${build} requires Node.js ${minimum} or newer.`);
}

async function configuredPort() {
  const file = join(data, "Config", "options.json");
  const port = (await exists(file) ? (await readJson(file)).port : null) ?? 30000;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Foundry's configured port must be between 1024 and 65535.");
  return port;
}

function quoteShell(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

async function writeStartup(entry, destination, profile) {
  if (process.platform === "win32") {
    const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const result = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", [
      "$ErrorActionPreference = 'Stop'",
      "$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($env:RG_NOTES_SHORTCUT)",
      "if ($shortcut.IconLocation -eq ',0') { $shortcut.IconLocation = $shortcut.TargetPath + ',0' }",
      "$shortcut.TargetPath = $env:RG_NOTES_NODE",
      "$shortcut.Arguments = $env:RG_NOTES_ARGUMENTS",
      "$shortcut.WorkingDirectory = $env:RG_NOTES_WORKING_DIRECTORY",
      "$shortcut.Save()"
    ].join("\n")], {
      stdio: "inherit",
      env: {
        ...process.env, RG_NOTES_SHORTCUT: destination, RG_NOTES_NODE: process.execPath,
        RG_NOTES_ARGUMENTS: `"${script}" --start "${profile}"`, RG_NOTES_WORKING_DIRECTORY: dirname(entry)
      }
    });
    if (result.status !== 0) throw result.error ?? Error("Could not update the Foundry shortcut.");
    return;
  }
  const command = [process.execPath, script, "--start", profile].map(quoteShell).join(" ");
  const mode = (await stat(entry)).mode & 0o777;
  await writeFile(destination, `#!/bin/sh\nexec ${command}\n`, { flag: "wx", mode });
  await chmod(destination, mode);
}

async function replaceStartup(entry, profile, settings) {
  const original = entry + ".realm-guard-original";
  const temporary = join(dirname(entry), `.realm-guard-${randomUUID()}${extname(entry)}`);
  // Keep the complete original shortcut, including its icon and metadata.
  await copyFile(entry, original, constants.COPYFILE_EXCL);
  try {
    if (process.platform === "win32") await copyFile(original, temporary, constants.COPYFILE_EXCL);
    await writeStartup(entry, temporary, profile);
    const activeHash = await fingerprint(temporary);
    const originalHash = await fingerprint(original);
    if (await fingerprint(entry) !== originalHash) throw Error("The startup file changed during activation.");
    await writeFile(profile, JSON.stringify({ ...settings, activeHash, originalHash }), { mode: 0o600 });
    await rename(temporary, entry);
  } catch (error) {
    await Promise.allSettled([unlink(temporary), unlink(original)]);
    throw error;
  }
}

async function checkStartupEntry(entry) {
  if (!(await lstat(entry)).isFile()) throw Error("Select an existing regular startup file.");
  if (process.platform === "win32") {
    if (extname(entry).toLowerCase() !== ".lnk") throw Error("Select your existing Foundry .lnk shortcut.");
  } else {
    if (![".sh", ".command"].includes(extname(entry).toLowerCase()) ||
        !((await stat(entry)).mode & 0o111)) throw Error("Select an executable .sh or .command startup script.");
    if (!(await readFile(entry, "utf8")).startsWith("#!")) throw Error("The existing startup script needs a shell shebang.");
  }
}

async function restoreStartup(entry, profile) {
  const settings = await readJson(profile);
  const original = entry + ".realm-guard-original";
  const active = await fingerprint(entry);
  const saved = await fingerprint(original);
  if (saved !== settings.originalHash) throw Error("The saved startup backup has changed.");
  if (active !== settings.activeHash && active !== saved) {
    throw Error("The startup file was changed after activation. Keep both files and check the startup configuration before replacing either.");
  }
  await rename(original, entry);
}

async function runInteractive() {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async message => (await prompt.question(message)).trim().replace(/^"(.*)"$/, "$1");
  try {
    console.log("Realm Guard · Private Notes");
    await checkInstallation();
    const action = (await ask("[A]ctivate or [R]estore Foundry startup? ")).toLowerCase();
    if (!["a", "r"].includes(action)) return;
    const input = await ask(process.platform === "win32" ? "Path to your existing Foundry .lnk shortcut: " : "Path to your existing executable Foundry .sh or .command script: ");
    if (!input) return;
    const chosenEntry = resolve(input);
    await checkStartupEntry(chosenEntry);
    const entry = await realpath(chosenEntry);
    const profile = join(profilesDirectory, createHash("sha256").update(entry).digest("hex") + ".json");
    if (action === "r") {
      if ((await ask(`Restore the original startup for ${basename(entry)}? [y/N] `)).toLowerCase() !== "y") return;
      await restoreStartup(entry, profile);
      console.log("Original startup restored. Private Notes data is still saved in Config.");
      return;
    }
    if (await exists(entry + ".realm-guard-original")) throw Error("This startup already has a backup. Restore it before activating again.");
    const appInput = await ask("Path to your Foundry installation: ");
    if (!appInput) return;
    const { app, build } = await findFoundry(resolve(appInput));
    validateNode(build);
    const available = [];
    for (const item of await readdir(worldsDirectory, { withFileTypes: true })) {
      if (!item.isDirectory() || !worldPattern.test(item.name)) continue;
      const manifest = join(worldsDirectory, item.name, "world.json");
      if (await exists(manifest) && (await readJson(manifest)).system === "realm-guard") available.push(item.name);
    }
    if (!available.length) throw Error("This installation has no Realm Guard worlds.");
    console.log("Realm Guard worlds: " + available.join(", "));
    const world = await ask(available.length === 1 ? `World ID [${available[0]}]: ` : "World ID: ") ||
      (available.length === 1 ? available[0] : "");
    await validateWorld(world);
    const port = await configuredPort();
    console.log(`Foundry ${build} · ${world} · http://127.0.0.1:${port}/join`);
    console.log("Use this startup on the host computer. It listens only on localhost.");
    if ((await ask(`Configure ${basename(entry)} for this world? [y/N] `)).toLowerCase() !== "y") return;
    await mkdir(profilesDirectory, { recursive: true, mode: 0o700 });
    await replaceStartup(entry, profile, { app, world });
    console.log("Activation saved. Close the running Foundry instance and open your usual shortcut or script.");
  } finally {
    prompt.close();
  }
}

async function start(profile) {
  await checkInstallation();
  if (dirname(resolve(profile)) !== profilesDirectory) throw Error("Choose a saved Private Notes activation.");
  const settings = await readJson(profile);
  const { app, build } = await findFoundry(settings.app);
  validateNode(build);
  await validateWorld(settings.world);
  const port = await configuredPort();
  const lock = join(data, "Config", "options.json.lock");
  if (await exists(lock) && Date.now() - (await stat(lock)).mtimeMs < 10000) {
    throw Error("Close Foundry and wait a few seconds before starting Private Notes.");
  }
  const store = join(data, "Config", "realm-guard-private-notes", settings.world + ".json");
  if (!(await exists(store))) {
    const backupRoot = join(data, "Backups", "realm-guard-private-notes");
    await mkdir(backupRoot, { recursive: true, mode: 0o700 });
    const backup = join(backupRoot, `${settings.world}-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}`);
    await cp(join(worldsDirectory, settings.world), backup, { recursive: true, force: false, errorOnExist: true });
    console.log("World backup: " + backup);
  }
  console.log(`Open http://127.0.0.1:${port}/join`);
  process.argv = [process.execPath, join(directory, "launch.mjs"), app, data, settings.world, String(port)];
  await import("./launch.mjs");
}

try {
  if (process.argv[2] === "--start") await start(process.argv[3]);
  else await runInteractive();
} catch (error) {
  console.error("Private Notes: " + error.message);
  if (process.argv[2] === "--start" && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    await prompt.question("Press Enter to close. ");
    prompt.close();
  }
  process.exitCode = 1;
}
