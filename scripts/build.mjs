import { readFile, mkdir, writeFile, copyFile, cp } from "node:fs/promises";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mime, walkPublic } from "../server/assets.mjs";

// Build the static, named-import ES module graph into one standards-only Worker.
// The self-host and Worker execute the same application modules.
const root = fileURLToPath(new URL("../", import.meta.url)),
  destination = resolve(
    process.env.RENDELOOM_BUILD_DIR || resolve(root, "dist"),
  ),
  out = resolve(destination, "server");
const seen = new Map(),
  emissions = [];
const pack = async (file) => {
  if (seen.has(file)) return seen.get(file);
  const tag = "M" + seen.size;
  seen.set(file, tag);
  const source = await readFile(file, "utf8");
  const matcher = /^\s*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?/gm;
  let last = 0,
    s = "",
    m;
  while ((m = matcher.exec(source))) {
    const dep = resolve(dirname(file), m[2]);
    if (!dep.startsWith(resolve(root, "src") + sep))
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
const assets = {};
for (const file of await walkPublic(resolve(root, "public"))) {
  const path =
    "/" + relative(resolve(root, "public"), file).split(sep).join("/");
  assets[path] = [
    mime[extname(file)],
    (await readFile(file)).toString("base64"),
  ];
}
if (!assets["/index.html"]) throw new Error("Home page not found");
const script =
  emissions.join("\n") +
  "\nconst files=" +
  JSON.stringify(assets) +
  ';\nconst loadAsset=async path=>{const file=Object.hasOwn(files,path)&&files[path];if(!file)return null;const bytes=Uint8Array.from(atob(file[1]),b=>b.charCodeAt(0));return new Response(bytes,{headers:{"Content-Type":file[0],"Cache-Control":"no-cache"}});};\nexport default ' +
  entry +
  ".createWorker(loadAsset);\n";
await mkdir(out, { recursive: true });
await writeFile(resolve(out, "index.js"), script);
await cp(resolve(root, "drizzle"), resolve(out, "drizzle"), {
  recursive: true,
});
// Drizzle migrations are supplied to Sites alongside the Worker (both hosting conventions).
await cp(resolve(root, "drizzle"), resolve(destination, "drizzle"), {
  recursive: true,
});
// Preserve optional hosting-provider metadata. Standalone builds need none.
const providerDirectory = process.env.HOSTING_METADATA_DIRECTORY;
if (providerDirectory) {
  if (!/^\.[a-z][a-z0-9_-]*$/.test(providerDirectory))
    throw Error("Invalid hosting metadata directory.");
  const manifest = resolve(root, providerDirectory, "hosting.json");
  const hosted = JSON.parse(await readFile(manifest, "utf8"));
  if (!hosted.project_id || hosted.d1 !== "DB" || hosted.static)
    throw Error("Hosting requires a Worker with DB binding.");
  await mkdir(resolve(destination, providerDirectory), { recursive: true });
  await copyFile(
    manifest,
    resolve(destination, providerDirectory, "hosting.json"),
  );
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
