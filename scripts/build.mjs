import { readFile, mkdir, writeFile, realpath } from "node:fs/promises";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assetTable, assetReader } from "./worker-assets.mjs";
import { mime, walkPublic } from "../server/assets.mjs";
import { sourceFiles } from "../server/distribution.mjs";
import { assertNotDatabaseAsset, assertNotDatabaseBytes, assertOutputDirectory, privateDataPath } from "../server/private-path.mjs";

// Build the static, named-import ES module graph into one standards-only Worker.
// The self-host and Worker execute the same application modules.
const root = fileURLToPath(new URL("../", import.meta.url)),
  destination = resolve(
    process.env.RENDELOOM_BUILD_DIR || resolve(root, "dist"),
  ),
  out = resolve(destination, "server");
if(process.env.DATABASE_PATH)await privateDataPath(process.env.DATABASE_PATH,{journals:true,singleLink:true,published:[destination]});
const seen = new Map(),
  emissions = [];
const pack = async (file) => {
  if (seen.has(file)) return seen.get(file);
  const tag = "M" + seen.size;
  seen.set(file, tag);
  await assertNotDatabaseAsset(file);
  const bytes=await readFile(file);
  assertNotDatabaseBytes(bytes,file);
  const source=bytes.toString("utf8");
  const matcher = /^\s*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?/gm;
  let last = 0,
    s = "",
    m;
  while ((m = matcher.exec(source))) {
    const dep = resolve(dirname(file), m[2]);
    if (!dep.startsWith(resolve(root, "src") + sep) && !["public/iana-clock.js","public/appointment-creation-key.js"].some(file=>dep===resolve(root,file)))
      throw new Error("Only local source modules may be bundled.");
    const label = await pack(dep);
    s +=
      source.slice(last, m.index) +
      "\nconst {" +
      m[1].replace(/\s+as\s+/g, ":") +
      "}=" +
      label +
      ";\n";
    last = matcher.lastIndex;
  }
  s += source.slice(last);
  const keys = [];
  s = s
    .replace(
      /\bexport\s+((?:async\s+)?(?:function|class|const|let)\s+([\w$]+))/g,
      (_, decl, name) => {
        keys.push(name);
        return decl;
      },
    )
    .replace(/\bexport\s*\{([^}]+)\}\s*;/g, (_, list) => {
      for (const n of list.split(","))
        keys.push(n.trim().replace(/(\w+)\s+as\s+(\w+)/, "$2:$1"));
      return "";
    });
  if (/^\s*(?:import |export )/m.test(s))
    throw new Error("Unsupported export or import in " + relative(root, file));
  emissions.push(
    "const " +
      tag +
      "=(()=>{\n" +
      s +
      "\nreturn {" +
      keys.join(",") +
      "};\n})();\n",
  );
  return tag;
};
const entry = await pack(resolve(root, "src/worker.mjs"));
const { files: assets, segments, add } = assetTable();
for (const file of await walkPublic(resolve(root, "public"))) {
  const path =
    "/" + relative(resolve(root, "public"), file).split(sep).join("/");
  const bytes=await readFile(file);
  assertNotDatabaseBytes(bytes,file);
  add(path, mime[extname(file)], bytes);
}
if (!assets["/index.html"]) throw new Error("Home page not found");
const script =
  emissions.join("\n") +
  "\nconst files=" +
  JSON.stringify(assets) +
  ";\nconst segments=" + JSON.stringify(segments) +
  ";\nconst loadAsset=(" + assetReader.toString() + ")(files,segments);\nexport default " +
  entry +
  ".createWorker(loadAsset);\n";
// Preflight all intended writes, then check each destination again just
// before use. Only manifest-listed migrations belong in the Worker output.
const outputFiles=[{path:resolve(out,"index.js"),bytes:Buffer.from(script)}];
for(const name of sourceFiles.filter(path=>path.startsWith("drizzle/"))){
  const migration=resolve(root,name);
  await assertNotDatabaseAsset(migration);
  const bytes=await readFile(migration);
  assertNotDatabaseBytes(bytes,migration);
  outputFiles.push({path:resolve(out,name),bytes},{path:resolve(destination,name),bytes});
}
// Preserve optional hosting-provider metadata. Standalone builds need none.
const providerDirectory = process.env.HOSTING_METADATA_DIRECTORY;
if (providerDirectory) {
  if (!/^\.[a-z][a-z0-9_-]*$/.test(providerDirectory))
    throw Error("Invalid hosting metadata directory.");
  const manifest=await realpath(resolve(root,providerDirectory,"hosting.json"));
  await assertNotDatabaseAsset(manifest);
  const bytes=await readFile(manifest);
  assertNotDatabaseBytes(bytes,manifest);
  const hosted=JSON.parse(bytes.toString("utf8"));
  if (!hosted.project_id || hosted.d1 !== "DB" || hosted.static)
    throw Error("Hosting requires a Worker with DB binding.");
  outputFiles.push({path:resolve(destination,providerDirectory,"hosting.json"),bytes});
}
const checkOutput=async path=>{
  await assertOutputDirectory(dirname(path),destination);
  await assertNotDatabaseAsset(path,{allowMissing:true,forWrite:true});
};
for(const {path} of outputFiles)await checkOutput(path);
for(const {path,bytes} of outputFiles){
  await mkdir(dirname(path),{recursive:true});
  await checkOutput(path);
  await writeFile(path,bytes);
}
const now = await import(pathToFileURL(resolve(out, "index.js")).href);
if (typeof now.default?.fetch !== "function")
  throw new Error("Worker entry missing");
console.log(
  "Built Worker: " +
    Object.keys(assets).length +
    " assets, " +
    Buffer.byteLength(script) +
    " bytes.",
);
