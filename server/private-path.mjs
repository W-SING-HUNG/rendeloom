import { lstat, open, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const inside = (base, path) => {
  const rel = relative(base, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
};

async function optional(read, path, options) {
  try { return await read(path, options); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}

// Resolve the existing ancestors before adding missing path segments. A
// dangling symlink is not a safe location to create a new database or journal.
async function physicalPath(input) {
  const tail = [];
  for (let path = resolve(input); ; path = dirname(path)) {
    const real = await optional(realpath, path);
    if (real) return join(real, ...tail.reverse());
    if ((await optional(lstat, path))?.isSymbolicLink())
      throw Error("Choose a database path without unresolved symbolic links.");
    if (dirname(path) === path) throw Error("The database path could not be resolved.");
    tail.push(basename(path));
  }
}

const sidecars = ["-wal", "-shm", "-journal"];
/**
 * Resolve a data file without creating or opening it. Both configured and
 * physical paths must be private, including future subdirectories and aliases.
 * The caller opens the returned path to keep SQLite journals next to that file.
 */
export async function privateDataPath(input, {
  label = "database file",
  journals = false,
  singleLink = false,
  published = [],
} = {}) {
  if (input === ":memory:") return input;
  const configured = resolve(input), actual = await physicalPath(configured);
  const deny = () => { throw Error("Choose a private " + label + " outside public/ and dist/" + (published.length?" and the configured build directory":"") + "."); };
  const protectedDirs = [];
  for (const lexical of new Set([join(root,"public"),join(root,"dist"),...published.map(path=>resolve(path))])) {
    const physical = await physicalPath(lexical);
    const identity = await optional(stat,physical,{bigint:true});
    protectedDirs.push({lexical,physical,identity});
  }
  async function check(path, resolved) {
    for (const {lexical,physical} of protectedDirs)
      if (inside(lexical,path) || inside(lexical,resolved) || inside(physical,path) || inside(physical,resolved)) deny();
    // Directory identity covers case-insensitive and mounted aliases even
    // when the database or its parent does not exist yet.
    for (let here=resolved; ; here=dirname(here)) {
      const info=await optional(stat,here,{bigint:true});
      if(info?.ino && protectedDirs.some(({identity})=>identity&&identity.ino===info.ino&&identity.dev===info.dev))deny();
      if(dirname(here)===here)break;
    }
  }
  await check(configured,actual);
  if(singleLink){
    const info=await optional(stat,actual);
    if(info?.isFile()&&info.nlink!==1)
      throw Error("Use a SQLite database file without hard-link aliases.");
  }
  if(journals){
    for(const journal of new Set([configured,actual].flatMap(path=>sidecars.map(suffix=>path+suffix)))){
      const physical=await physicalPath(journal);
      await check(journal,physical);
      const info=await optional(lstat,journal);
      if(info&&(!info.isFile()||info.isSymbolicLink()||info.nlink!==1))
        throw Error("SQLite journal paths must be regular files without aliases.");
    }
  }
  return actual;
}


// SQLite data is never a distribution asset. Catch older misconfigured
// installations and output aliases before reading or replacing a whole file.
const sqliteMagic=Buffer.from("SQLite format 3\0");
const assetName=path=>inside(root,path)?relative(root,path).split(sep).join("/"):basename(path);
const denyAsset=path=>{throw Error("Move SQLite data out of the published files before continuing ("+assetName(path)+").");};
export function assertNotDatabaseBytes(bytes,input){
  if(bytes.length>=sqliteMagic.length&&bytes.subarray(0,sqliteMagic.length).equals(sqliteMagic))denyAsset(resolve(input));
}
export async function assertNotDatabaseAsset(input,{allowMissing=false,forWrite=false}={}){
  const path=resolve(input),name=assetName(path);
  const logs=await Promise.all(sidecars.map(suffix=>optional(lstat,path+suffix)));
  if(logs.some(Boolean))denyAsset(path);
  const info=await optional(lstat,path,{bigint:true});
  if(!info){
    if(allowMissing)return;
    throw Error("A required distribution file is missing ("+name+").");
  }
  if(!info.isFile()||info.isSymbolicLink()||(forWrite&&info.nlink!==1n))
    throw Error("Use a regular distribution file without writable aliases ("+name+").");
  const handle=await open(path,"r");
  try{
    const prefix=Buffer.alloc(sqliteMagic.length);
    const {bytesRead}=await handle.read(prefix,0,prefix.length,0);
    if(bytesRead===prefix.length)assertNotDatabaseBytes(prefix,path);
  }finally{await handle.close();}
  return info;
}


// Build output directories may live on a private volume, but aliases within
// the selected output tree must not redirect writes into unrelated files.
export async function assertOutputDirectory(input,base){
  const path=resolve(input),boundary=resolve(base);
  if(!inside(boundary,path))throw Error("The output path is outside the build directory.");
  for(let here=path;;here=dirname(here)){
    const info=await optional(lstat,here);
    if(info&&(!info.isDirectory()||info.isSymbolicLink()))
      throw Error("Use a regular build output directory without aliases.");
    if(here===boundary)break;
  }
}
