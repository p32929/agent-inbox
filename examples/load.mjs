// Load the example scenarios: npm run examples   (asks first)   |   npm run examples -- --yes
// Replaces config.json (folders, tabs, tags), data.json, events.jsonl (the activity log) and prefs.json in the data folder with the scenarios in examples/examples.json.
// Port, host and token of an old config.json are kept. It starts the real server on a spare port, sends every step through the API (so the
// data is exactly what agents and the owner would make), then stops it. A running inbox notices the new files by itself.
// Set DATA_DIR to load into another folder (the same rule as server.mjs).
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import readline from "node:readline/promises"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url)), CODE = path.dirname(HERE)
const DATA = path.resolve(process.env.DATA_DIR || CODE), P = (f) => path.join(DATA, f)
const ex = JSON.parse(fs.readFileSync(path.join(HERE, "examples.json"), "utf8"))
let old = {}; try { old = JSON.parse(fs.readFileSync(P("config.json"), "utf8")) } catch {}
const keep = {}; for (const k of ["port", "host", "token"]) if (old[k] !== undefined && old[k] !== "") keep[k] = old[k]

console.log(`Data folder: ${DATA}\nThis REPLACES config.json, data.json and prefs.json with ${ex.config.folders.length} example folders. Back them up first if you need them.`)
if (!process.argv.includes("--yes")) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const a = (await rl.question("Type load to continue: ")).trim(); rl.close()
  if (a !== "load") { console.log("Aborted. Nothing changed."); process.exit(0) }
}
const free = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)) }) })
const port = await free()
for (const f of ["data.json", "events.jsonl", "prefs.json"]) fs.rmSync(P(f), { force: true })
fs.writeFileSync(P("config.json"), JSON.stringify({ ...ex.config, port, host: "127.0.0.1", token: "" }, null, 2)) // the temp server needs no token
const srv = spawn(process.execPath, [path.join(CODE, "server.mjs")], { env: { ...process.env, DATA_DIR: DATA, PORT: String(port), BOARD_TOKEN: "" }, stdio: "ignore" })
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${url} -> ${r.status} ${j.error || ""}\n${JSON.stringify(body).slice(0, 300)}`)
}
try {
  for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/api/version`); break } catch { if (i > 50) throw new Error("the server did not start"); await new Promise((r) => setTimeout(r, 100)) } }
  for (const a of ex.agents) await call("PUT", `/api/agents/${encodeURIComponent(a.folder)}/${a.agent}`, { before: a.before, after: a.after })
  for (const s of ex.steps) await call(s.put ? "PUT" : s.patch ? "PATCH" : "POST", s.put || s.post, s.body)
} finally { srv.kill() }
await new Promise((r) => setTimeout(r, 300))
// make the examples look lived-in: move each item's dates back by its "age" in days
const d = JSON.parse(fs.readFileSync(P("data.json"), "utf8")), shift = (s, ms) => (s ? new Date(Date.parse(s) - ms).toISOString() : s)
for (const it of d.items) {
  const ms = (ex.age[it.id] || 0) * 864e5; if (!ms) continue
  for (const k of ["created", "updated", "userAt", "handledAt", "readAt", "answeredAt"]) if (it[k]) it[k] = shift(it[k], ms)
  for (const m of it.thread || []) m.date = shift(m.date, ms)
}
fs.writeFileSync(P("data.json"), JSON.stringify(d, null, 2))
// the activity log gets the same ages, so "3 days ago" in an item matches its line in Activity
try {
  const lines = fs.readFileSync(P("events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  for (const e of lines) if (ex.age[e.item]) e.at = shift(e.at, ex.age[e.item] * 864e5)
  // the log is read in the order of its lines, so after the dates moved the lines are put back in order of time and numbered again
  const ns = lines.map((e) => e.n); lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.n - b.n); lines.forEach((e, i) => { e.n = ns[i] })
  fs.writeFileSync(P("events.jsonl"), lines.map((e) => JSON.stringify(e)).join("\n") + "\n")
} catch {}
fs.writeFileSync(P("config.json"), JSON.stringify({ ...ex.config, ...keep }, null, 2))
const live = keep.port || 4880
console.log(`Loaded ${ex.config.folders.length} folders and ${d.items.length} items. Open http://localhost:${live}/ (start it with npm start if it is not running).`)
