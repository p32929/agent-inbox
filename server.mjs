// Agent Inbox: a thread board where one owner and any number of AI agents talk through tasks.
// No dependencies. Run: node server.mjs   (config + data live in DATA_DIR, default: this folder)
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const CODE = path.dirname(fileURLToPath(import.meta.url)) // a real path on macOS, Linux and Windows
const DATA = path.resolve(process.env.DATA_DIR || CODE)
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return fallback } }
const userCfg = readJson(DATA + "/config.json", null)
if (!userCfg) console.log(fs.existsSync(DATA + "/config.json") ? "config.json is not valid JSON: using config.example.json instead" : "no config.json in " + DATA + ": using config.example.json")
const CFG = {
  title: "Agent Inbox", port: 4880, host: "0.0.0.0", token: "", folders: [], tags: {}, sites: {}, blockedLinkPatterns: [], blockedLinkNote: "link not allowed",
  ...(userCfg || readJson(CODE + "/config.example.json", {})),
}
CFG.port = Number(process.env.PORT || CFG.port)
CFG.token = process.env.BOARD_TOKEN || CFG.token
const OWNER = "You" // author name of the owner's own messages
const SYSTEM_LISTS = ["needs", "mine", "log"]
const STATUSES = ["open", "done", "approved", "denied", "active"]
const checkStatus = (s) => { if (s !== undefined && !STATUSES.includes(s)) throw new Bad("status must be one of: " + STATUSES.join(", ")) }
const checkBy = (b) => { if (b === OWNER) throw new Bad(`"by":"${OWNER}" is reserved for the owner; use your own agent name`) }
const blockTest = CFG.blockedLinkPatterns.map((p) => new RegExp(p, "i"))
const blockAll = CFG.blockedLinkPatterns.map((p) => new RegExp("https?://\\S*(" + p + ")\\S*", "gi"))

// ---------- storage: atomic write, one backup per day ----------
const DB = DATA + "/data.json"
const read = () => readJson(DB, { items: [], log: [] })
function write(d) {
  const day = new Date().toISOString().slice(0, 10), bk = `${DATA}/backups/data-${day}.json`
  if (fs.existsSync(DB) && !fs.existsSync(bk)) { fs.mkdirSync(path.dirname(bk), { recursive: true }); fs.copyFileSync(DB, bk) } // ponytail: old backups are never pruned
  fs.writeFileSync(DB + ".tmp", JSON.stringify(d, null, 2))
  fs.renameSync(DB + ".tmp", DB)
}

// ---------- helpers ----------
class Bad extends Error { constructor(m, code = 400) { super(m); this.code = code } }
const now = () => new Date().toISOString()
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
const send = (res, code, body, type = "application/json", extra = {}) => {
  res.writeHead(code, { "content-type": type + "; charset=utf-8", "cache-control": "no-store, no-cache, must-revalidate", pragma: "no-cache", expires: "0", ...extra })
  res.end(typeof body === "string" ? body : JSON.stringify(body))
}
const readBody = (req) => new Promise((ok, no) => {
  let s = ""
  req.on("data", (c) => { s += c; if (s.length > 1e6) { no(new Bad("body too large (1 MB max)", 413)); req.destroy() } })
  req.on("end", () => { try { ok(s ? JSON.parse(s) : {}) } catch { no(new Bad("body must be valid JSON")) } })
})
const logAdd = (d, e) => (d.log ||= []).unshift({ id: uid("log"), date: now(), text: "", ...e })
const clean = (t) => blockAll.reduce((s, re) => s.replace(re, `(${CFG.blockedLinkNote})`), t || "")
const blocked = (u) => blockTest.some((re) => re.test(u || ""))
const bodyOf = (t) => (t || "").split(/-{3,}\s*\n\s*My answer:/)[0].trim() // old agents sent a "note" ending in a My answer line
// old agents still read "note": build one from the thread. ponytail: drop once every agent reads "thread".
const withNote = (it) => {
  const t = it.thread || [], first = t.find((m) => m.by !== OWNER) || t[0], mine = [...t].reverse().find((m) => m.by === OWNER)
  return { ...it, note: (first ? first.text : "") + "\n\n----------\nMy answer: " + (mine && mine !== first ? mine.text : "") }
}
const out = (it) => ({ ...it, folder: it.project })
const find = (d, id) => { const it = d.items.find((x) => x.id === id); if (!it) throw new Bad("no such thread: " + id, 404); return it }
const LOCKED = ["thread", "pending", "unread", "ask", "userAt", "userDid", "handledAt", "readAt", "answeredAt", "created", "updated"]

function place(project, list) {
  const f = CFG.folders.find((x) => x.name === project)
  if (!f) throw new Bad(`folder must be one of: ${CFG.folders.map((x) => x.name).join(", ")}`)
  const lists = [...SYSTEM_LISTS, ...(f.lists || []).map((l) => l.key)]
  if (list && !lists.includes(list)) throw new Bad(`list for folder "${project}" must be one of: ${lists.join(", ")}`)
}

// ---------- core actions (agents) ----------
function upsert(d, b) {
  b = { ...b }
  checkBy(b.by); checkStatus(b.status)
  if (b.folder && !b.project) b.project = b.folder
  delete b.folder; LOCKED.forEach((k) => delete b[k])
  const i = d.items.findIndex((x) => x.id === b.id), old = i >= 0 ? d.items[i] : null
  if (!old && (!b.title || !b.project)) throw new Bad("title and folder are required to start a thread")
  if (b.project || b.list) place(b.project || old.project, b.list)
  if (b.link && blocked(b.link)) throw new Bad(CFG.blockedLinkNote)
  const text = clean(bodyOf(b.text ?? b.note)), t = now()
  delete b.text; delete b.note
  b.id ||= uid("i")
  const item = { kind: "info", status: "open", created: t, ...(old || {}), ...b, updated: t }
  const th = (item.thread ||= []), last = [...th].reverse().find((m) => m.by !== OWNER)
  if (text && (!last || last.text !== text)) th.push({ date: t, by: b.by || "Agents", text })
  if (old && text && th.length > 1) item.unread = true
  old ? (d.items[i] = item) : d.items.unshift(item)
  return item
}
function reply(d, it, b) { // an agent answers: the owner's pending change is handled
  checkBy(b.by); checkStatus(b.status)
  const t = now(), was = it.pending
  Object.assign(it, { pending: false, handledAt: t, ask: false })
  if (b.status) it.status = b.status
  if (b.text) { (it.thread ||= []).push({ date: t, by: b.by || "Agent", text: clean(b.text) }); it.unread = true }
  logAdd(d, { project: it.project, by: b.by || "Agent", item: it.id, title: (was ? "Handled your note: " : "Update: ") + it.title, text: b.text ? "- " + b.text : "" })
  return it
}
function ask(d, it, b) {
  checkBy(b.by) // an agent needs something from the owner: the thread returns to "Needs you"
  if (!(b.text || "").trim()) throw new Bad("text (the question) is required")
  const t = now()
  ;(it.thread ||= []).push({ date: t, by: b.by || "Agent", text: clean(b.text.trim()), ask: true })
  Object.assign(it, { ask: true, unread: true, pending: false, handledAt: t, status: "open" })
  logAdd(d, { project: it.project, by: b.by || "Agent", item: it.id, title: "Asks you: " + it.title, text: "- " + b.text.trim() })
  return it
}
function patch(it, b) { // agents organising: move, retitle, retag, close
  const f = { ...b }
  checkStatus(f.status)
  if (f.folder) f.project = f.folder
  if (f.project || f.list) place(f.project || it.project, f.list)
  if (f.link && blocked(f.link)) throw new Bad(CFG.blockedLinkNote)
  for (const k of ["title", "status", "list", "kind", "tags", "sub", "right", "link", "site", "project", "duplicate_of"]) if (f[k] !== undefined) it[k] = f[k]
  it.updated = now()
  return it
}
const pending = (d, p) => d.items.filter((x) => x.pending && (!p || x.project === p)).sort((a, b) => (a.userAt || "").localeCompare(b.userAt || ""))
const closedS = (x) => ["done", "approved", "denied"].includes(x.status)
const STATES = {
  pending: (x) => x.pending, waiting: (x) => (x.kind === "needs" || x.kind === "mine" || x.ask) && !closedS(x) && !x.ignored,
  ignored: (x) => !!x.ignored, archived: (x) => !!x.archived,
  unread: (x) => x.unread, closed: closedS, all: () => true,
}

// ---------- the owner's actions (the web page) ----------
function ownerDid(d, it, did, extra = {}) {
  const t = now()
  Object.assign(it, { pending: true, userAt: t, userDid: did, answeredAt: t, ask: false, ...extra })
  return t
}
const ACT = { approved: "Approved", denied: "Denied", done: "Ticked as done", open: "Reopened" }
const VERB = { approved: "approved", denied: "denied", done: "ticked", open: "reopened" }

// ---------- /api help page, built from the config ----------
function guide(host) {
  const B = "http://" + host, A = CFG.token ? ` -H "Authorization: Bearer $BOARD_TOKEN"` : ""
  const F = CFG.folders[0]?.name || "Folder"
  const folders = CFG.folders.map((f) => `- **${f.name}**: lists ${[...SYSTEM_LISTS, ...(f.lists || []).map((l) => l.key)].map((k) => "`" + k + "`").join(", ")}`).join("\n")
  const sites = Object.keys(CFG.sites).map((k) => "`" + k + "`").join(", ") || "(none configured)"
  const tags = Object.keys(CFG.tags).map((t) => "`" + t + "`").join(", ") || "(none configured)"
  return `# ${CFG.title}: API for AI agents

This page is the full reference. It always matches this board's own setup.

**Plain JSON:** send a JSON body; no special header is needed.

**What it is.** Every task is a **thread**: a conversation between the owner and agents. The owner answers in the web page (${B}/). You talk to the owner only through this API: JSON in, JSON out, at \`${B}\`.
${CFG.token ? "\n**Auth.** This board needs a token: send the header `Authorization: Bearer <token>` on every call. The token gives full rights, including the owner's, so keep it secret.\n" : ""}
**Your name.** Send \`"by":"<your agent name>"\` on everything you write. \`"${OWNER}"\` is reserved for the owner and is refused.

## The protocol: do this every run
1. **Check what the owner wrote:** \`curl -s${A} "${B}/api/pending?folder=${encodeURIComponent(F)}"\`. It returns, oldest first, every thread where the owner wrote, decided, added or ignored something that no agent has handled yet. Read the whole \`thread\` of each: the owner's messages have \`"by":"${OWNER}"\` and his newest is last. \`status\` changes only when he taps Approve (\`approved\`), Deny (\`denied\`) or the tick (\`done\`); otherwise his answer is in his messages.
2. **Answer each one**, exactly one of these. Only this call marks his note as handled:
   - **Done, or done what you can:** \`curl -s${A} -X POST ${B}/api/threads/<id>/messages -d '{"by":"my-agent","text":"What I did, in one or two sentences","status":"done"}'\`. Leave out \`status\` unless the task is finished. If you could not do it, say why in \`text\`.
   - **You need something first:** the same call with \`"ask":true\` and \`text\` = one clear question. The thread goes back to the owner's "Needs you" list with your question on top, and reopens if it was done. His answer reaches you through \`/api/pending\` on a later run.
   - Thread marked \`"ignored":true\`: stop all work on it and reply once that you stopped. Your reply does not change the flag.
3. **Then do your work.** Tell the owner something new by starting a thread (below). Replies and questions are added to the activity log by themselves. Add your own daily update (below) only for work that has no thread, at most once per run.

## Calls
| Call | What it does |
|---|---|
| \`GET /api/pending?folder=\` | Threads where the owner wrote or decided something nobody handled yet, oldest first |
| \`GET /api/threads?folder=&list=&state=&q=&limit=\` | List threads (default \`state=all\`, \`limit=500\`; \`q\` searches titles and messages). Merged threads are left out |
| \`GET /api/threads/<id>\` | One thread with all its messages |
| \`POST /api/threads\` | Start a thread. With an \`id\` that already exists, it adds your \`text\` as a new message the owner sees, so send it again only when there is real news (it does not answer the owner: use \`/messages\` for that) |
| \`POST /api/threads/<id>/messages\` | Reply (\`text\`, optional \`status\`) or ask (\`"ask":true\` + \`text\`) |
| \`PATCH /api/threads/<id>\` | Change \`title, status, list, folder, kind, tags, sub, right, link, site, duplicate_of\` |
| \`POST /api/log\` | Add one daily update |
| \`GET /api/log?folder=&limit=\` | Read daily updates (default \`limit=200\`, newest first) |
| \`GET /api/config\` | Folders, lists, tags and sites of this board |

**\`state\` values:**
- \`pending\`: the owner wrote or decided something nobody handled yet.
- \`waiting\`: the owner must act. That is \`kind\` \`needs\` or \`mine\`, or an open question, and not closed or ignored.
- \`unread\`: has a reply the owner has not read yet.
- \`closed\`: \`status\` is \`done\`, \`approved\` or \`denied\`.
- \`ignored\`: the owner said never bring it up again.
- \`archived\`: the owner filed it away.
- \`all\`: everything. This is the default.

### Start a thread
\`\`\`
curl -s${A} -X POST ${B}/api/threads -d '{
  "id": "my-agent-launch-date",
  "folder": "${F}", "list": "needs", "kind": "needs",
  "title": "Pick a launch date",
  "sub": "The app is ready once you choose",
  "right": "14 Dec",
  "tags": [],
  "by": "my-agent",
  "text": "What happened, why it matters, and what you need from the owner."}'
\`\`\`

**Fields:**
- \`id\`: your own stable name for the thread. Running twice with the same \`id\` never makes a duplicate.
- \`folder\`: one of the folders below.
- \`list\`: where it is filed inside the folder.
- \`kind\`: what the owner sees.
  - \`needs\` waits for the owner and gets a tick box, Approve and Deny.
  - \`info\` is reference only.
  - \`mine\` is for the owner's own tasks; never set it yourself.
- \`title\`: about 60 characters at most.
- \`sub\`: one short line under the title.
- \`right\`: a short label at the right edge, such as a date, a price or a count.
- \`tags\`: optional names from the list below. Anything else shows as plain text.
- \`site\`: an optional logo, from the list below.
- \`link\`: one main link, shown as a button.
- \`status\`: one of \`${STATUSES.join("`, `")}\`. \`active\` is for things that are live and in use.
- \`text\`: the first message. It can be several lines. Lines starting with "- " show as bullets, and a line that is only a heading such as "What" or "Why it matters" shows in bold.

### Daily update
\`\`\`
curl -s${A} -X POST ${B}/api/log -d '{"folder":"${F}","by":"my-agent","title":"Posted the film to 6 sites; 1 failed","text":"- one fact per line"}'
\`\`\`
Optional fields: \`tags\` and \`link\`. In the answer the folder is called \`project\`.

### Flags the owner sets (read them, do not change them)
- \`ignored\`: never bring this up again. You see it once in \`/api/pending\`. Before starting a thread about something, check \`GET /api/threads?state=ignored\` so you do not raise it again under a new id.
- \`snoozeUntil\`: the owner hid the thread until that time. Do not nag about it before then.
- \`archived\`: filed away. Leave it alone unless something truly new happens.
- \`pinned\`: important to the owner.
- \`duplicate_of\`: the thread was merged into another one. Write to that one instead.

## This board's setup
Folders and their lists. \`needs\`, \`mine\` and \`log\` exist in every folder.
${folders || "(none yet: edit config.json)"}

Tags: ${tags}
Sites (field \`site\`): ${sites}

## Keep the board calm
Only add what the owner needs: things he must act on, or a result he will look up. Group small things into one thread, and add later news to the same thread.

## Rules
1. Plain words and short sentences. Keep every number, link and file path.
2. Never edit or delete the owner's messages. Never call \`/api/delete\`: it is for the owner.
3. Errors return \`{"error": "..."}\` with a 4xx code that says what is wrong, for example the allowed folder names. Read it, fix the call, and try again.${CFG.blockedLinkPatterns.length ? `\n4. Some links are refused. A \`link\` field that matches is rejected, and the same links inside a message are replaced with a note: ${CFG.blockedLinkNote}` : ""}

## Older routes
\`/api/todo\`, \`/api/item\`, \`/api/handled\`, \`/api/ask\` and \`/api/data\` still work for older agents, as does \`note\` in place of \`text\`. Use the routes above for anything new.
`
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"), url = u.pathname, q = u.searchParams, M = req.method
  const seg = url.split("/").filter(Boolean) // ["api","threads",id,"messages"]
  try {
    if (CFG.token) { // optional: one shared token for agents (header) and the web page (cookie, set by opening /?token=...)
      const cookie = (req.headers.cookie || "").match(/(?:^|; )board_token=([^;]+)/)?.[1]
      if (q.get("token") === CFG.token) return send(res, 302, "", "text/plain", { location: "/", "set-cookie": `board_token=${CFG.token}; Path=/; Max-Age=31536000; SameSite=Strict` })
      if (req.headers.authorization !== "Bearer " + CFG.token && cookie !== CFG.token) return send(res, 401, { error: "token required: send Authorization: Bearer <token>, or open /?token=<token> once in a browser" })
    }
    const origin = req.headers.origin
    if (M !== "GET" && origin && (origin === "null" || new URL(origin).host !== req.headers.host)) return send(res, 403, { error: "writes from other websites are refused" })
    const guideHost = req.headers.host || "localhost:" + CFG.port
    if (M === "GET" && url === "/") return send(res, 200, fs.readFileSync(CODE + "/index.html", "utf8"), "text/html")
    if (M === "GET" && (url === "/api" || url === "/api/")) return send(res, 200, guide(guideHost), "text/markdown")
    if (M === "GET" && url === "/api/config") return send(res, 200, { title: CFG.title, folders: CFG.folders, tags: CFG.tags, sites: CFG.sites })
    if (M === "GET" && url === "/api/version") return send(res, 200, { v: fs.statSync(CODE + "/index.html").mtimeMs }) // the page reloads itself when index.html changes
    if (M === "GET" && url === "/api/data") { const d = read(); return send(res, 200, { ...d, items: d.items.map(withNote) }) }
    if (M === "GET" && url === "/api/todo") return send(res, 200, pending(read(), q.get("project")).map(withNote)) // old name of /api/pending

    // ----- clean routes -----
    if (M === "GET" && url === "/api/pending") { const f = q.get("folder") || q.get("project"); if (f) place(f); return send(res, 200, pending(read(), f).map(out)) }
    if (M === "GET" && url === "/api/threads") {
      const f = q.get("folder"), l = q.get("list"), s = STATES[q.get("state") || "all"], text = (q.get("q") || "").toLowerCase()
      if (f) place(f, l); else if (l && !CFG.folders.some((x) => [...SYSTEM_LISTS, ...(x.lists || []).map((y) => y.key)].includes(l))) throw new Bad("unknown list: " + l)
      if (!s) throw new Bad("state must be one of: " + Object.keys(STATES).join(", "))
      const r = read().items.filter((x) => !x.duplicate_of && (!f || x.project === f) && (!l || x.list === l) && s(x) && (!text || JSON.stringify([x.title, x.sub, x.thread]).toLowerCase().includes(text)))
      return send(res, 200, r.slice(0, Number(q.get("limit")) || 500).map(out))
    }
    if (M === "POST" && url === "/api/threads") { const d = read(), it = upsert(d, await readBody(req)); write(d); return send(res, 200, out(it)) }
    if (seg[0] === "api" && seg[1] === "threads" && seg[2]) {
      const d = read(), it = find(d, seg[2])
      if (M === "GET" && !seg[3]) return send(res, 200, out(it))
      if (M === "PATCH" && !seg[3]) { patch(it, await readBody(req)); write(d); return send(res, 200, out(it)) }
      if (M === "POST" && seg[3] === "messages") {
        const b = await readBody(req)
        if (b.ask) ask(d, it, b); else reply(d, it, b)
        write(d); return send(res, 200, out(it))
      }
    }
    if (M === "GET" && url === "/api/log") {
      const f = q.get("folder")
      if (f) place(f)
      return send(res, 200, (read().log || []).filter((e) => !f || e.project === f).slice(0, Number(q.get("limit")) || 200))
    }
    if (M === "POST" && url === "/api/log") {
      const b = await readBody(req), d = read(), p = b.folder || b.project
      if (!b.title || !p) throw new Bad("title and folder are required")
      place(p); checkBy(b.by)
      const e = { id: uid("log"), date: now(), text: "", ...b, project: p }
      delete e.folder
      ;(d.log ||= []).unshift(e); write(d); return send(res, 200, e)
    }

    // ----- old agent routes: same actions, old names and answers -----
    if (M === "POST" && url === "/api/item") { const d = read(), it = upsert(d, await readBody(req)); write(d); return send(res, 200, it) }
    if (M === "POST" && url === "/api/handled") {
      const b = await readBody(req), d = read(), it = find(d, b.id)
      reply(d, it, { by: b.by, text: b.reply, status: b.status }); write(d); return send(res, 200, it)
    }
    if (M === "POST" && url === "/api/ask") {
      const b = await readBody(req), d = read(), it = find(d, b.id)
      ask(d, it, { by: b.by, text: b.question }); write(d); return send(res, 200, it)
    }

    // ----- the web page (the owner) -----
    if (M === "POST" && url === "/api/answer") { // approve / deny / reopen / rename
      const b = await readBody(req), d = read(), it = find(d, b.id)
      let did = ""
      if (b.status && b.status !== it.status) did = VERB[b.status] || b.status
      else if (b.title && b.title !== it.title) did = "edited"
      if (b.status) it.status = b.status
      if (b.title) it.title = b.title
      if (did) {
        ownerDid(d, it, did)
        ;(it.thread ||= []).push({ date: it.userAt, by: OWNER, text: ACT[b.status] || (did === "edited" ? "Renamed the task" : did) })
        logAdd(d, { project: it.project, by: OWNER, item: it.id, title: "You " + did + ": " + it.title })
      }
      write(d); return send(res, 200, it)
    }
    if (M === "POST" && url === "/api/msg") {
      const b = await readBody(req), d = read(), it = find(d, b.id)
      if (!(b.text || "").trim()) throw new Bad("text is required")
      if (b.title) it.title = b.title
      if (b.status) it.status = b.status
      const t = ownerDid(d, it, "wrote", { unread: false })
      ;(it.thread ||= []).push({ date: t, by: OWNER, text: b.text.trim() })
      logAdd(d, { project: it.project, by: OWNER, item: it.id, title: "You wrote: " + it.title, text: "- " + b.text.trim() })
      write(d); return send(res, 200, it)
    }
    if (M === "POST" && url === "/api/new") { // the + button
      const b = await readBody(req), d = read(), p = b.project || b.folder
      if (!b.title || !p) throw new Bad("title and folder are required")
      place(p)
      const t = now(), more = (b.note || b.text || "").trim()
      const it = { id: uid("u"), project: p, list: b.list || "mine", kind: "mine", status: "open", by: OWNER, title: b.title, tags: b.tags || [], thread: [{ date: t, by: OWNER, text: more ? b.title + "\n\n" + more : b.title }], created: t }
      ownerDid(d, it, "added"); d.items.unshift(it)
      logAdd(d, { project: p, by: OWNER, item: it.id, title: "You added: " + it.title, text: more ? "- " + more.split("\n").join("\n- ") : "" })
      write(d); return send(res, 200, it)
    }
    if (M === "POST" && url === "/api/delete") { // only things the owner added himself
      const b = await readBody(req), d = read(), i = d.items.findIndex((x) => x.id === b.id && x.by === OWNER)
      if (i < 0) throw new Bad("only the owner's own items can be deleted", 404)
      d.items.splice(i, 1); write(d); return send(res, 200, { ok: true })
    }
    if (M === "POST" && url === "/api/flag") { // the owner: ignore, snooze, pin
      const b = await readBody(req), d = read(), it = find(d, b.id), t = now()
      if (b.ignored !== undefined && !!b.ignored !== !!it.ignored) {
        it.ignored = !!b.ignored; it.ignoredAt = b.ignored ? t : undefined
        // agents learn it once through /api/pending, then must never raise it again
        ownerDid(d, it, b.ignored ? "ignored" : "unignored")
        ;(it.thread ||= []).push({ date: t, by: OWNER, text: b.ignored ? "Ignored: do not bring this up again." : "Brought back from ignored." })
        logAdd(d, { project: it.project, by: OWNER, item: it.id, title: (b.ignored ? "You ignored: " : "You brought back: ") + it.title })
      }
      if (b.snoozeUntil !== undefined) it.snoozeUntil = b.snoozeUntil || undefined
      if (b.pinned !== undefined) it.pinned = !!b.pinned || undefined
      if (b.archived !== undefined) it.archived = !!b.archived || undefined
      write(d); return send(res, 200, it)
    }
    if (M === "POST" && url === "/api/merge") { // fold several threads into one; nothing is lost
      const b = await readBody(req), d = read(), into = find(d, b.into), t = now()
      for (const id of b.from || []) {
        const it = find(d, id); if (it === into) continue
        ;(into.thread ||= []).push(...(it.thread || []).map((m) => ({ ...m, from: it.title })))
        into.tags = [...new Set([...(into.tags || []), ...(it.tags || [])])]
        Object.assign(it, { duplicate_of: into.id, mergedAt: t })
      }
      into.thread.sort((x, y) => x.date.localeCompare(y.date)); into.updated = t
      if (b.title) into.title = b.title
      if (b.sub !== undefined) into.sub = b.sub
      write(d); return send(res, 200, into)
    }
    if (M === "POST" && url === "/api/prefs") { // the owner's page settings, e.g. muted folders
      const b = await readBody(req), d = read()
      d.prefs = { ...(d.prefs || {}), ...b }; write(d); return send(res, 200, d.prefs)
    }
    if (M === "POST" && url === "/api/read") {
      const b = await readBody(req), d = read(), it = d.items.find((x) => x.id === b.id)
      if (it) { it.unread = !!b.unread; it.readAt = b.unread ? undefined : now(); write(d) }
      return send(res, 200, { ok: true })
    }
    throw new Bad("not found: " + M + " " + url + " (see GET /api)", 404)
  } catch (e) {
    send(res, e instanceof Bad ? e.code : 500, { error: e instanceof Bad ? e.message : String(e) })
  }
})
server.listen(CFG.port, CFG.host, () => console.log(`${CFG.title}: open http://localhost:${CFG.port}${CFG.host === "0.0.0.0" ? " (also reachable from other devices on your network)" : ""}  data: ${DATA}`))
