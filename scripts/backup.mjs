import { DatabaseSync, backup } from "node:sqlite";
import { chmod, link, lstat, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {verifyDatabaseSchema} from "../server/schema.mjs";
import {privateDataPath} from "../server/private-path.mjs";

// The command only writes new snapshot files; it never overwrites a live DB,
// applies migrations or copies credentials into logs.
const root = fileURLToPath(new URL("../", import.meta.url));
if (process.platform !== "win32") process.umask(0o077);
const [action, target, ...rest] = process.argv.slice(2);
const usage =
  "Usage: npm run backup -- /path/new.sqlite | npm run verify:backup -- /path/snapshot.sqlite";
async function regular(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink())
    throw Error("Use a regular SQLite file.");
}
function verify(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("BEGIN");
    const integrity = db.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok")
      throw Error("SQLite integrity check failed.");
    if (db.prepare("PRAGMA foreign_key_check").all().length)
      throw Error("SQLite foreign-key check failed.");
    const schema=verifyDatabaseSchema(db);
    db.exec("COMMIT");
    return {integrity:"ok",foreignKeys:"ok",...schema};
  } finally {
    db.close();
  }
}
async function snapshot(source, destination) {
  destination = await privateDataPath(destination,{label:"backup directory",journals:true});
  const sourcePath = await privateDataPath(source,{journals:true,singleLink:true});
  await regular(source);
  source = sourcePath;
  if (source === destination)
    throw Error("The source and destination must be different.");
  try {
    await lstat(destination);
    throw Error("Destination already exists. Choose a new file.");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  // Temporary directory on the destination filesystem, private from creation.
  const folder = await mkdtemp(
    join(dirname(destination), ".rendeloom-backup-"),
  );
  const temp = join(folder, "snapshot.sqlite");
  try {
    const src = new DatabaseSync(source, { readOnly: true });
    try {
      await backup(src, temp);
    } finally {
      src.close();
    }
    if (process.platform !== "win32") await chmod(temp, 0o600);
    const result = verify(temp);
    // Atomic no-overwrite finalization. The same-directory hard link either
    // points to an already verified complete snapshot, or fails safely.
    await link(temp, destination);
    return result;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
try {
  if (!target || rest.length || !["create", "verify"].includes(action))
    throw Error(usage);
  const path = resolve(target);
  if (action === "verify") {
    const verifiedPath=await privateDataPath(path,{label:"backup file",journals:true,singleLink:true});
    await regular(path);
    console.log(JSON.stringify(verify(verifiedPath)));
  } else {
    const source = resolve(
      process.env.DATABASE_PATH || join(root, "data/rendeloom.sqlite"),
    );
    if (process.env.DATABASE_PATH === ":memory:")
      throw Error("An in-memory database has no on-disk snapshot path.");
    const result = await snapshot(source, path);
    console.log(JSON.stringify({ snapshot: "created", ...result }));
  }
} catch (e) {
  const safe =
    e.code === "ENOENT"
      ? "Source file or destination directory does not exist."
      : e.code === "EEXIST"
        ? "Destination already exists. Choose a new file."
        : e.code === "EPERM" || e.code === "ENOTSUP"
          ? "Choose a local destination filesystem that supports an atomic hard link."
          : e.code
            ? "Backup operation failed (" + e.code + ")."
            : e.message;
  console.error(safe);
  process.exitCode = 1;
}
