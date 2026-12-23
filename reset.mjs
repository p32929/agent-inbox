// Wipe the inbox so you can start fresh: npm run reset  (asks first)   |   npm run reset -- --yes  (no question)
// Deletes config.json, data.json, events.jsonl, design.json, prefs.json, backups/, design-history/ and *.tmp in the data folder, and writes nothing.
// Only a non-default port, host or token is kept (a small config.json with just those keys), so a network inbox never opens up by a reset.
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline/promises"
import { fileURLToPath } from "node:url"

const DATA = path.resolve(process.env.DATA_DIR || path.dirname(fileURLToPath(import.meta.url))) // same rule as server.mjs
const P = (f) => path.join(DATA, f)
let old = {}; try { old = JSON.parse(fs.readFileSync(P("config.json"), "utf8")) } catch {}
const port = Number(process.env.PORT) || Number(old.port) || 4880, host = old.host || "127.0.0.1", token = old.token || ""
const keep = {} // only what differs from the defaults of server.mjs
if (Number(old.port) && Number(old.port) !== 4880) keep.port = Number(old.port)
if (host !== "127.0.0.1" && host !== "localhost") keep.host = host
if (token) keep.token = token

const doomed = ["config.json", "data.json", "events.jsonl", "design.json", "prefs.json", "backups", "design-history", ...fs.readdirSync(DATA).filter((f) => f.endsWith(".tmp"))].filter((f) => fs.existsSync(P(f)))
console.log(`Data folder: ${DATA}`)
console.log(doomed.length ? "Will delete:\n" + doomed.map((f) => "  " + f).join("\n") : "Nothing to delete.")
if (!process.argv.includes("--yes")) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const a = (await rl.question("Type reset to delete all of this: ")).trim(); rl.close()
  if (a !== "reset") { console.log("Aborted. Nothing changed."); process.exit(0) }
}
let live = false
const auth = token ? { authorization: "Bearer " + token } : {}
try { live = (await fetch(`http://127.0.0.1:${port}/api/version`, { headers: auth, signal: AbortSignal.timeout(1500) })).ok } catch {}
for (const f of doomed) fs.rmSync(P(f), { recursive: true, force: true })
const kept = Object.keys(keep)
if (kept.length) fs.writeFileSync(P("config.json"), JSON.stringify(keep, null, 2))

console.log(`Deleted: ${doomed.join(", ") || "(nothing)"}.`)
console.log(kept.length ? `Kept a small config.json with your ${kept.join(", ")} (no folders).` : "Nothing is left in the data folder. With no config.json the inbox uses port 4880 on 127.0.0.1, no token.")
console.log("A custom port, host or token: copy config.example.json to config.json and set it, or use the env vars PORT / BOARD_TOKEN.")
console.log(live ? `The running server at port ${port} notices within a request: no restart needed.` : "No running server found: start it with npm start (or restart it if it runs elsewhere).")
console.log(`Open http://localhost:${port}/ — it is empty. If the design page still shows an old draft, press Clear there.`)
