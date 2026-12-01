// Runs the server on a temp folder and checks the whole owner <-> agent loop. Usage: node test.mjs
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import assert from "node:assert/strict"

const code = new URL(".", import.meta.url).pathname
const cfg = JSON.parse(fs.readFileSync(code + "config.example.json", "utf8"))
cfg.blockedLinkPatterns = ["messenger\\.com"]

async function boot(port, extra = {}) {
  const dir = fs.mkdtempSync(os.tmpdir() + "/inbox-")
  fs.writeFileSync(dir + "/config.json", JSON.stringify({ ...cfg, ...extra }))
  const p = spawn("node", [code + "server.mjs"], { env: { ...process.env, DATA_DIR: dir, PORT: String(port) }, stdio: "ignore" })
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${port}/api/config`); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  return { p, dir, base: `http://localhost:${port}` }
}
const call = (base, method, path, body, headers = {}) =>
  fetch(base + path, { method, body: body && JSON.stringify(body), headers }).then(async (r) => ({ code: r.status, json: await r.json().catch(() => null) }))

const s = await boot(4991)
try {
  const B = s.base, c = (m, p, b) => call(B, m, p, b)
  // agent starts a thread that needs the owner
  let r = await c("POST", "/api/threads", { id: "t1", folder: "Project A", list: "needs", kind: "needs", title: "Sign in", text: "Please sign in", by: "agent-1" })
  assert.equal(r.code, 200); assert.equal(r.json.thread.length, 1); assert.equal(r.json.folder, "Project A")
  r = await c("POST", "/api/threads", { id: "t1", folder: "Project A", text: "Please sign in" }); assert.equal(r.json.thread.length, 1, "same text twice must not duplicate")
  assert.equal((await c("GET", "/api/threads?state=waiting")).json.length, 1)
  assert.equal((await c("GET", "/api/pending")).json.length, 0, "nothing from the owner yet")
  // the owner writes in the web page
  assert.equal((await c("POST", "/api/msg", { id: "t1", text: "ok, do it" })).code, 200)
  r = await c("GET", "/api/pending?folder=Project%20A"); assert.equal(r.json.length, 1); assert.equal(r.json[0].thread.at(-1).by, "You")
  // the agent replies: handled, owner has a new reply
  r = await c("POST", "/api/threads/t1/messages", { by: "agent-1", text: "Done", status: "done" })
  assert.equal(r.json.pending, false); assert.equal(r.json.unread, true); assert.equal(r.json.status, "done")
  assert.equal((await c("GET", "/api/pending")).json.length, 0)
  // the agent asks back: returns to the owner's list
  r = await c("POST", "/api/threads/t1/messages", { by: "agent-1", text: "Which account?", ask: true })
  assert.equal(r.json.ask, true); assert.equal(r.json.status, "open")
  assert.equal((await c("GET", "/api/threads?state=waiting")).json.length, 1)
  // organise
  r = await c("PATCH", "/api/threads/t1", { list: "ideas", title: "Sign in (renamed)" }); assert.equal(r.json.list, "ideas")
  // owner's own task cannot be deleted by agents, but can by the owner route
  const mine = (await c("POST", "/api/new", { project: "Project B", title: "Mine" })).json
  assert.equal(mine.list, "mine"); assert.equal((await c("GET", "/api/pending")).json.length, 1)
  assert.equal((await c("POST", "/api/delete", { id: "t1" })).code, 404)
  assert.equal((await c("POST", "/api/delete", { id: mine.id })).code, 200)
  // daily updates
  assert.equal((await c("POST", "/api/log", { folder: "Project B", title: "Did a thing", by: "agent-1" })).code, 200)
  assert.ok((await c("GET", "/api/log?folder=Project%20B")).json.some((e) => e.title === "Did a thing"))
  // helpful errors
  r = await c("POST", "/api/threads", { folder: "Nope", title: "x" }); assert.equal(r.code, 400); assert.match(r.json.error, /Project A/)
  r = await c("POST", "/api/threads", { folder: "Project A", list: "zzz", title: "x" }); assert.equal(r.code, 400); assert.match(r.json.error, /ideas/)
  r = await c("POST", "/api/threads", { folder: "Project A", title: "x", link: "https://www.messenger.com/t/1" }); assert.equal(r.code, 400)
  r = await c("POST", "/api/threads", { id: "t2", folder: "Project A", title: "x", text: "see https://www.messenger.com/t/1 ok" }); assert.ok(!r.json.thread[0].text.includes("messenger.com"))
  assert.equal((await c("GET", "/api/threads/none")).code, 404)
  // the old routes still work (existing agents)
  r = await c("POST", "/api/item", { id: "o1", project: "Project A", list: "needs", kind: "needs", title: "Old style", note: "What\nx\n\n----------\nMy answer: " }); assert.equal(r.json.thread[0].text, "What\nx")
  await c("POST", "/api/msg", { id: "o1", text: "yes" })
  r = await c("GET", "/api/todo?project=Project%20A"); assert.equal(r.json.length, 1); assert.match(r.json[0].note, /My answer: yes/)
  r = await c("POST", "/api/handled", { id: "o1", by: "old-agent", reply: "Done", status: "done" }); assert.equal(r.json.pending, false)
  r = await c("POST", "/api/ask", { id: "o1", by: "old-agent", question: "More?" }); assert.equal(r.json.ask, true)
  assert.ok((await c("GET", "/api/data")).json.items.every((i) => "note" in i))
  // docs are built from the config
  const doc = await (await fetch(B + "/api")).text(); assert.match(doc, /Project A/); assert.match(doc, /\/api\/pending/)
  // storage: atomic file + one backup per day
  assert.ok(fs.existsSync(s.dir + "/data.json")); assert.ok(!fs.existsSync(s.dir + "/data.json.tmp")); assert.equal(fs.readdirSync(s.dir + "/backups").length, 1)
  assert.equal((await c("POST", "/api/log", undefined)).code, 400)
  // owner tools: ignore, snooze, pin, archive, merge
  await c("POST", "/api/threads", { id: "m1", folder: "Project A", list: "needs", kind: "needs", title: "A", text: "one" })
  await c("POST", "/api/threads", { id: "m2", folder: "Project A", list: "needs", kind: "needs", title: "B", text: "two", tags: ["Test"] })
  r = await c("POST", "/api/flag", { id: "m2", ignored: true }); assert.equal(r.json.ignored, true); assert.equal(r.json.pending, true, "agents must hear about an ignore once")
  assert.ok(!(await c("GET", "/api/threads?state=waiting")).json.some((x) => x.id === "m2"), "ignored is not waiting")
  assert.ok((await c("GET", "/api/threads?state=ignored")).json.some((x) => x.id === "m2"))
  r = await c("POST", "/api/flag", { id: "m1", snoozeUntil: "2030-01-01T00:00:00Z", pinned: true, archived: true }); assert.equal(r.json.pinned, true); assert.equal(r.json.archived, true)
  r = await c("POST", "/api/merge", { into: "m1", from: ["m2"], title: "A and B" })
  assert.equal(r.json.thread.length, 3); assert.deepEqual(r.json.tags, ["Test"]); assert.equal(r.json.title, "A and B")
  assert.ok(!(await c("GET", "/api/threads")).json.some((x) => x.id === "m2"), "merged thread is hidden")
  assert.equal((await c("POST", "/api/prefs", { muted: ["Project B"] })).json.muted[0], "Project B")
  // safety and clear errors
  r = await c("POST", "/api/threads", { folder: "Project A", title: "x", by: "You" }); assert.equal(r.code, 400, "agents may not post as the owner")
  r = await c("POST", "/api/threads/m1/messages", { by: "You", text: "x" }); assert.equal(r.code, 400)
  r = await c("POST", "/api/threads/m1/messages", { by: "a", text: "x", status: "finished" }); assert.equal(r.code, 400); assert.match(r.json.error, /done/)
  assert.equal((await c("GET", "/api/pending?folder=Typo")).code, 400, "typo in folder must not look like 'nothing pending'")
  assert.equal((await c("GET", "/api/threads?folder=Project%20A&list=zzz")).code, 400)
  r = await call(B, "POST", "/api/threads", { folder: "Project A", title: "x" }, { origin: "http://evil.example" }); assert.equal(r.code, 403, "other websites cannot write")
  r = await call(B, "POST", "/api/threads", { folder: "Project A", title: "y", by: "a" }, { origin: B }); assert.equal(r.code, 200, "the board's own page can write")
  const g = await (await fetch(B + "/api")).text(); for (const k of ["state=ignored", "snoozeUntil", "Older routes", "reserved"]) assert.ok(g.includes(k), "help page mentions " + k)
  console.log("ok: loop, errors, old routes, docs, storage, ignore/snooze/pin/archive/merge, safety")
} finally { s.p.kill() }

// token mode: everything needs the token, the page gets a cookie
const t = await boot(4992, { token: "sekret" })
try {
  assert.equal((await call(t.base, "GET", "/api/config")).code, 401)
  assert.equal((await call(t.base, "GET", "/api/config", undefined, { authorization: "Bearer sekret" })).code, 200)
  const g = await fetch(t.base + "/?token=sekret", { redirect: "manual" }); assert.equal(g.status, 302); assert.match(g.headers.get("set-cookie"), /board_token=sekret/)
  assert.equal((await call(t.base, "GET", "/api/config", undefined, { cookie: "board_token=sekret" })).code, 200)
  console.log("ok: token")
} finally { t.p.kill() }
