// Development servers can receive the address from a hosting preview or a CLI.
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--host" && args[i + 1] && !args[i + 1].startsWith("-"))
    process.env.HOST = args[++i];
  else if (args[i] === "--host") process.env.HOST = "0.0.0.0";
  else if (args[i] === "--port" && /^\d+$/.test(args[i + 1]))
    process.env.PORT = args[++i];
  else if (args[i].startsWith("--host=")) process.env.HOST = args[i].slice(7);
  else if (args[i].startsWith("--port=") && /^\d+$/.test(args[i].slice(7)))
    process.env.PORT = args[i].slice(7);
}
if (!process.env.DATABASE_PATH) process.env.DATABASE_PATH = ":memory:";
await import("./prepare-download.mjs");
await import("../server/start.mjs");
