// Agent Inbox: a page ("Admin") where one owner and any number of AI agents work through items.
// Folders and tabs come from the data; config.json only sets their order and look. No dependencies.
// Run: node server.mjs   (config + data live in DATA_DIR, default: this folder)
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import * as M from "./model.mjs"

const CODE = path.dirname(fileURLToPath(import.meta.url)) // a real path on macOS, Linux and Windows
const DATA = path.resolve(process.env.DATA_DIR || CODE)
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return fallback } }
const PKG = readJson(CODE + "/package.json", {})
// No config.json means an empty inbox on the defaults (copy config.example.json to config.json to start from the example).
const DEFAULTS = { title: "Agent Inbox", port: 4880, host: "127.0.0.1", token: "", folders: [], tags: {}, marks: {}, sites: {}, blockedLinkPatterns: [], blockedLinkNote: "link not allowed" }
const CFG_FILE = DATA + "/config.json"
let userCfg = readJson(CFG_FILE, null)
if (!userCfg) console.log(fs.existsSync(CFG_FILE) ? "config.json is not valid JSON: running with the defaults (an empty inbox)" : "no config.json in " + DATA + ": running with the defaults (an empty inbox)")
const CFG = { ...DEFAULTS, ...(userCfg || {}) }
CFG.port = Number(process.env.PORT || CFG.port)
CFG.token = process.env.BOARD_TOKEN || CFG.token
const OWNER = "You" // author name of the owner's own messages
const STATUSES = ["open", "done", "approved", "denied", "active"]
const BOOT = Date.now() // part of /api/version: a restart (new config.json) makes open pages load again
let CFG_V = 0 // part of /api/version too: a new config.json through PUT /api/config makes open pages load again
const RUN_HOURS = 3 // updates posted within this long after a run item's first line join that item
const checkStatus = (s) => { if (s !== undefined && !STATUSES.includes(s)) throw new Bad("status must be one of: " + STATUSES.join(", ")) }
const checkBy = (b) => { if (b === OWNER) throw new Bad(`"by":"${OWNER}" is reserved for the owner; use your own agent name`) }
let blockTest, blockAll
const blocks = () => { blockTest = CFG.blockedLinkPatterns.map((p) => new RegExp(p, "i")); blockAll = CFG.blockedLinkPatterns.map((p) => new RegExp("https?://\\S*(" + p + ")\\S*", "gi")) }
blocks()

// ---------- storage: atomic write, one backup per day ----------
const DB = DATA + "/data.json"
// The parsed data.json is kept between requests while the file is the one this server last read or wrote (watchFiles
// notices any other change), so a request does not parse thousands of items again.
let CACHE = null
// A data.json that is there but cannot be read is an error, never an empty page: the next write would wipe it.
const read = () => {
  if (CACHE && CACHE.key === seen[1]) return CACHE.d
  const d = parse(); CACHE = { key: seen[1], d }; return d
}
const parse = () => {
  const d = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, "utf8")) : {}
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("data.json does not hold the items")
  d.items ||= []; d.projects ||= []; delete d.log // the old "log" list now lives in the run items
  if (d.status != null && !Array.isArray(d.status)) throw new Error("data.json: \"status\" is not a list")
  if (d.agents != null && !Array.isArray(d.agents)) throw new Error("data.json: \"agents\" is not a list")
  if (d.badges != null && !Array.isArray(d.badges)) throw new Error("data.json: \"badges\" is not a list")
  d.status ||= []; d.agents ||= []; d.badges ||= []; return d // the status lines of the folders (see M.statusLines), the rules of the agents (see putAgent) and the numbers agents keep (see putBadge)
}
function write(d, { silent = false } = {}) {
  if (!EVQ.length && !silent) ev(d, "", "changed", null, { full: true }) // a write nobody described: open pages load everything again
  // the last guard of the tag limit: whatever route changed the data (a merge joins the tags of several items), no item is saved
  // with a tag twice or with more than config.json "maxIcons" tags
  for (const it of d.items) if (Array.isArray(it.tags)) { const t = M.capTags(CFG, it.tags); if (t.length !== it.tags.length) it.tags = t }
  const day = new Date().toISOString().slice(0, 10), bk = `${DATA}/backups/data-${day}.json`
  if (fs.existsSync(DB) && !fs.existsSync(bk)) { fs.mkdirSync(path.dirname(bk), { recursive: true }); fs.copyFileSync(DB, bk) } // ponytail: old backups are never pruned
  fs.writeFileSync(DB + ".tmp", JSON.stringify(d, null, 2))
  fs.renameSync(DB + ".tmp", DB)
  if (EVQ.length) { log(); fs.appendFileSync(EVF, EVQ.map((e) => JSON.stringify(e)).join("\n") + "\n"); LOG.push(...EVQ); if (LOG.length > LOG_MAX) LOG.splice(0, LOG.length - LOG_MAX); EVQ.length = 0 }
  seen[1] = stamp()[1]; CACHE = { key: seen[1], d }
}

// ---------- the activity log: who did what, and when ----------
// Every change adds one line to events.jsonl (never rewritten): {n, at, by, did, item, folder, list, title, from, to, note, items}.
// "n" is a plain counter kept in data.json ("eventN"), so an agent or a page asks for "what came after n".
// did: created, wrote, asked, answered, pressed, stage, edited, moved, assigned, handed-over, claimed, released, closed, reopened,
// archived, restored, snoozed, pinned, ignored, deleted, merged, undid, nudged, made-folder, made-list, changed-setup, status-line, rules.
// ponytail: one file, read whole at start and the newest LOG_MAX lines kept in memory; split it by month if it ever passes ~50 MB.
const EVF = DATA + "/events.jsonl", EVQ = [], LOG_MAX = 20000
let LOG = null, EXT = 0 // EXT goes up when data.json was replaced from outside (a reset, the examples): open pages load everything again
const log = () => {
  if (LOG) return LOG
  LOG = []
  try { for (const l of fs.readFileSync(EVF, "utf8").split("\n")) if (l) try { LOG.push(JSON.parse(l)) } catch {} } catch {}
  if (LOG.length > LOG_MAX) LOG = LOG.slice(-LOG_MAX)
  return LOG
}
function ev(d, by, did, it, extra = {}) {
  d.eventN = (d.eventN || 0) + 1
  const e = { n: d.eventN, at: now(), by: by || "Agents", did, ...(it ? { item: it.id, folder: it.project, list: it.tab, title: it.title } : {}), ...extra }
  for (const k of Object.keys(e)) if (e[k] === undefined || e[k] === "" || e[k] === null) delete e[k]
  if (it) it.rev = (it.rev || 0) + 1 // "rev" goes up by one on every change of an item
  EVQ.push(e); return e
}
// one line for a change of many items (a bulk action is one line in the log, not one per item)
function evMany(d, by, did, its, extra = {}) {
  if (!its.length) return
  if (its.length === 1) return ev(d, by, did, its[0], extra)
  for (const it of its) it.rev = (it.rev || 0) + 1
  return ev(d, by, did, null, { folder: its[0].project, list: its[0].tab, items: its.map((x) => x.id), title: its.length + " items", ...extra })
}

// ---------- helpers ----------
class Bad extends Error { constructor(m, code = 400) { super(m); this.code = code } }
const now = () => new Date().toISOString()
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
const lc = (s) => String(s ?? "").trim().toLowerCase()
const zlib = globalThis.process?.versions?.node ? await import("node:" + "zlib") : null // the in-page demo has no zlib and needs none
const send = (res, code, body, type = "application/json", extra = {}) => {
  let out = typeof body === "string" ? body : JSON.stringify(body)
  const gz = zlib && res.gz && out.length > 20000 // a big answer (the whole data) travels compressed
  if (gz) out = zlib.gzipSync(out, { level: 4 })
  res.writeHead(code, { "content-type": type + "; charset=utf-8", "cache-control": "no-store, no-cache, must-revalidate, max-age=0", pragma: "no-cache", expires: "0", "x-content-type-options": "nosniff", ...(gz ? { "content-encoding": "gzip" } : {}), ...extra })
  res.end(out)
}
const readBody = (req) => new Promise((ok, no) => {
  let s = ""
  req.setEncoding("utf8") // a letter of several bytes that is split over two packets stays whole
  req.on("data", (c) => { s += c; if (s.length > 1e6) { no(new Bad("body too large (1 MB max)", 413)); req.destroy() } })
  req.on("end", () => {
    let b
    // JSON.parse makes "__proto__" an own key; copied onto an item it would set its prototype, so it is dropped at every depth
    try { b = s ? JSON.parse(s, (k, v) => (k === "__proto__" ? undefined : v)) : {} } catch { return no(new Bad("body must be valid JSON")) }
    b && typeof b === "object" && !Array.isArray(b) ? ok(b) : no(new Bad("body must be a JSON object: {...}"))
  })
})
const clean = (t) => blockAll.reduce((s, re) => s.replace(re, `(${CFG.blockedLinkNote})`), t || "")
const blocked = (u) => blockTest.some((re) => re.test(u || ""))
const bodyOf = (t) => (t || "").split(/-{3,}\s*\n\s*My answer:/)[0].trim() // old agents sent a "note" ending in a My answer line
const find = (d, id) => { const it = d.items.find((x) => x.id === String(id)); if (!it) throw new Bad("no such item: " + id, 404); return it } // ids are kept as text
const notMerged = (it) => { if (it.duplicate_of) throw new Bad(`"${it.id}" was merged into "${it.duplicate_of}": write to that one`) }
const LOCKED = ["thread", "pending", "unread", "ask", "userAt", "userDid", "handledAt", "readAt", "answeredAt", "created", "updated",
  "ignored", "ignoredAt", "snoozeUntil", "archived", "pinned", "duplicate_of", "mergedAt", "claim", "rev", "waiting", "nudgedAt", "WARNING"] // the owner's flags (and their merges): agents read them, only /api/flag sets them
// The page and the counts walk these lists, so a wrong shape from one agent would break the page for everyone.
const TEXTS = ["title", "sub", "next", "where", "site", "relation", "stage", "stageWhy", "agent", "lastRun", "lastResult", "link"] // the page draws these as one line of text
function checkShape(b) {
  for (const k of [...TEXTS, "text", "note"]) if (b[k] != null && typeof b[k] !== "string") throw new Bad(`${k} must be a text`)
  if (typeof b.next === "string" && (/[\r\n]/.test(b.next) || [...b.next].length > 160)) throw new Bad('next must be one short line (at most 160 characters): the one thing the owner must do, 10 words at most, for example "Sign in to Apify"')
  if (b.lastRun && isNaN(Date.parse(b.lastRun))) throw new Bad('lastRun must be a date and time, for example "2026-12-03T19:20:00+04:00"')
  for (const k of ["tags", "files"]) if (b[k] != null && !(Array.isArray(b[k]) && b[k].every((x) => typeof x === "string"))) throw new Bad(`${k} must be a list of texts, for example ["a","b"]`)
  if (b.links != null) { // the live (or scheduled) link of each site: [{site, url, state?}], at most 12, plain http(s) addresses
    const ok = (x) => x && typeof x === "object" && typeof x.site === "string" && x.site.trim() && [...x.site].length <= 40 && typeof x.url === "string" && /^https?:\/\/[^\s]+$/i.test(x.url) && (x.state == null || x.state === "live" || x.state === "scheduled")
    if (!(Array.isArray(b.links) && b.links.length <= 12 && b.links.every(ok))) throw new Bad('links must be a list of at most 12 links like [{"site":"YouTube","url":"https://youtube.com/shorts/abc","state":"live"}]: site is a short name, url starts with http:// or https://, state (optional) is "live" or "scheduled"')
  }
  if (Array.isArray(b.tags)) { // the same tag twice counts once; more than the limit is refused, so the agent picks which ones stay
    const max = M.maxIcons(CFG); b.tags = [...new Set(b.tags)]
    if (b.tags.length > max) throw new Bad(`at most ${max} tags per item (you sent ${b.tags.length}). Keep the ${max} that matter most.`)
  }
  if (b.dates != null && !(Array.isArray(b.dates) && b.dates.every((x) => x && typeof x.date === "string" && /^\d{4}-\d\d-\d\d$/.test(x.date) && (x.label == null || typeof x.label === "string")))) throw new Bad('dates must look like [{"date":"2027-01-11","label":"closes"}]')
}

// "choices": ready answers for a question, shown to the owner as buttons. 1 to 5 short texts; an empty list means none.
function checkChoices(v) {
  if (v == null) return undefined
  const L = Array.isArray(v) ? v.map((x) => (typeof x === "string" ? clean(x.trim()) : x)) : null
  if (!L || L.length > 5 || !L.every((x) => typeof x === "string" && x && [...x].length <= 40)) throw new Bad('choices must be a list of 1 to 5 short texts (at most 40 characters each), for example ["Yes","No","Skip"]')
  return L.length ? [...new Set(L)] : undefined
}
// "form": inputs and buttons for the owner (see M.checkForm); a wrong one is refused with what is wrong
function checkForm(v) {
  if (v == null) return undefined
  try { return M.checkForm(v, STATUSES) } catch (e) { throw new Bad(e.message + ". See \"Forms\" in GET /api.") }
}

// ---------- folders and tabs: taken as they come, matched to what exists ----------
// A folder or tab that already exists matches without caring about capitals; anything else is simply new.
function canonFolder(d, name) {
  name = String(name ?? "").trim()
  return M.folders(CFG, d).find((f) => lc(f) === lc(name)) || name
}
// takes a tab key, a tab label ("Tab one") or an old list name; returns [tab key, section]
function canonTab(d, folder, v) {
  const k = lc(v), lists = M.folderCfg(CFG, folder).oldLists || {}
  if (Object.hasOwn(lists, k)) return lists[k].split("#") // hasOwn: a tab may be called "constructor"
  const t = M.tabs(CFG, d, folder).find((t) => t.key === k || lc(t.label) === k)
  return [t ? t.key : k.replace(/\s+/g, "-")]
}
const addFolder = (d, name) => { if (!M.folders(CFG, d).includes(name)) d.projects.push(name) }

// ---------- one kind of thing per tab (config.json per tab: kind, required, unique; per folder: fixedTabs, movedTabs) ----------
// A name the folder gave up ("movedTabs": old tab or list name -> where that kind of thing goes now) is refused with that plain message.
// A folder with "fixedTabs": true takes no tab but the ones config.json lists, so a typing mistake cannot make a new tab.
function checkPlace(d, folder, name, tab) {
  const c = M.folderCfg(CFG, folder), moved = c.movedTabs && typeof c.movedTabs === "object" ? c.movedTabs : {}
  for (const k of [lc(name), tab]) if (k && Object.hasOwn(moved, k)) throw new Bad(String(moved[k]))
  const keys = (c.tabs || []).map((t) => t.key)
  if (c.fixedTabs && !keys.includes(tab)) throw new Bad(`"${name || tab}" is not a tab of ${folder}. Its tabs: ${keys.join(", ")}. See GET /api.`)
  const have = M.tabs(CFG, d, folder).map((t) => t.key)
  if (!have.includes(tab) && have.length >= M.MAX_TABS) throw new Bad(`${folder} already has ${have.length} tabs (at most ${M.MAX_TABS}): ${have.join(", ")}. Use one of them.`)
}
const same = (a, b) => lc(String(a ?? "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")) === lc(String(b ?? "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")) // invisible letters do not make a new name
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, "") } catch { return "" } }
// Makes an item fit its tab, or says in plain words why it does not. First what an older agent leaves out and has one sensible
// value (a first stage, a "where" taken from the link, an agent item's title); then the checks.
// restage: the item just moved here and no stage was sent with the move: a stage this tab does not have becomes its first stage
function fitTab(d, it, restage) {
  if (it.duplicate_of) return // merged into another item: it is not on the page any more, its messages live in that item
  const T = M.tabCfg(CFG, it.project, it.tab), need = T.required, what = T.kind ? ` The ${T.label} tab holds one kind of thing: ${T.kind}.` : ""
  if (restage && it.stage && T.stages.length && !T.stages.some((x) => lc(x) === lc(it.stage))) it.stage = T.stages[0]
  if (need.includes("stage") && T.stages.length) {
    if (!it.stage) it.stage = T.stages[0]
    const s = T.stages.find((x) => lc(x) === lc(it.stage))
    if (!s) throw new Bad(`stage must be one of: ${T.stages.join(", ")} (you sent "${it.stage}")`)
    it.stage = s
  }
  if (need.includes("where") && !it.where && it.link) it.where = hostOf(it.link)
  if (T.unique && !it.title && typeof it[T.unique] === "string") it.title = it[T.unique]
  if (need.length && it.section && !T.sections.some((x) => x.key === it.section)) delete it.section // a tab of one kind has no headings but its own
  const miss = M.missing(CFG, it)
  if (miss.length) throw new Bad(`${miss.map((k) => '"' + k + '"').join(" and ")} ${miss.length > 1 ? "are" : "is"} missing.${what} Every item there needs: ${need.join(", ")}.`)
  if (T.unique && it[T.unique]) { // one item per value: a second item for the same agent is refused (a post without that id updates the first, see upsert)
    const twin = d.items.find((x) => x !== it && x.id !== it.id && !x.duplicate_of && x.project === it.project && x.tab === it.tab && same(x[T.unique], it[T.unique]))
    if (twin) throw new Bad(`${T.label} already has an item with ${T.unique} "${twin[T.unique]}": its id is "${twin.id}". Update that one.${what}`)
  }
}

// the tab an old POST /api/log goes to: config.json oldLists.log, else the folder's first run tab (lines: true)
const runTab = (d, folder) => {
  const t = (M.folderCfg(CFG, folder).oldLists || {}).log || M.tabs(CFG, d, folder).find((x) => x.lines)?.key
  if (!t) throw new Bad(`${folder} has no run tab (a tab with "lines": true) for /api/log`)
  return t
}
// ---------- what old agents still read ----------
// "note" (the first message plus the owner's answer), "list" (the old list name) and "folder"
const out = (it) => ({ ...it, folder: it.project, list: it.list || it.section || it.tab })
const withNote = (it) => {
  const t = it.thread || [], first = t.find((m) => m.by !== OWNER) || t[0], mine = [...t].reverse().find((m) => m.by === OWNER)
  return { ...out(it), note: (first ? first.text : "") + "\n\n----------\nMy answer: " + (mine && mine !== first ? mine.text : "") }
}
// GET /api/log of older agents = the lines of the run items, newest first
const isRuns = (it) => !!M.tabCfg(CFG, it.project, it.tab).lines
const logOf = (d, folder) => d.items.filter((it) => isRuns(it) && (!folder || it.project === folder))
  .flatMap((it) => (it.thread || []).map((m) => ({ id: m.id, date: m.date, by: m.by, title: m.title || String(m.text || "").split("\n")[0], text: m.title ? m.text || "" : "", tags: m.tags, link: m.link, project: it.project, run: it.id })))
  .sort((a, b) => b.date.localeCompare(a.date))

// ---------- people and agents: names, mentions, claims ----------
const sameName = (a, b) => lc(a) === lc(b)
// "assignee" (whose item it is) and "parent" (the goal it counts for) must point at something real: a typing mistake makes no actor
function checkLinks(d, b, self) {
  if (b.assignee != null && b.assignee !== "") {
    if (typeof b.assignee !== "string") throw new Bad("assignee must be a name")
    const A = M.actors(d), a = /^(you|owner)$/i.test(b.assignee.trim()) ? OWNER : A.find((x) => sameName(x, b.assignee))
    if (!a) throw new Bad(`no such agent: "${b.assignee}". Known names: ${[OWNER, ...A].join(", ")}`)
    b.assignee = a
  }
  if (b.parent != null && b.parent !== "") {
    b.parent = String(b.parent)
    if (b.parent === self || !d.items.some((x) => x.id === b.parent && !x.duplicate_of)) throw new Bad(`parent must be the id of another item (the goal this one counts for); there is no item "${b.parent}"`)
  }
}
// A list's typed fields (config "fields", or the list's type): the value is checked and tidied before it is kept, and a wrong one
// is refused in plain words. A link takes the other item's id or its exact title; "" or null takes a value away.
function checkFields(d, T, b, self) {
  const live = d.items.filter((x) => !x.duplicate_of && x.id !== self)
  for (const F of T.fields) {
    if (!(F.id in b)) continue
    const v = b[F.id], bad = (m) => new Bad(`"${F.id}" (${F.label}) ${m}`)
    if (v === "" || v == null || (Array.isArray(v) && !v.length)) { b[F.id] = undefined; continue }
    if (F.type === "number" || F.type === "money") { const n = typeof v === "string" ? Number(v.replace(/[,\s]/g, "")) : v; if (typeof n !== "number" || !Number.isFinite(n)) throw bad(`must be a number, for example 1200. You sent ${JSON.stringify(v)}`); b[F.id] = n }
    else if (F.type === "date") { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || isNaN(Date.parse(v))) throw bad(`must be a date like 2027-01-31. You sent ${JSON.stringify(v)}`); b[F.id] = String(v) }
    else if (F.type === "email") { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v).trim())) throw bad(`must be an email address. You sent ${JSON.stringify(v)}`); b[F.id] = String(v).trim() }
    else if (F.type === "url") { const u = String(v).trim(); b[F.id] = /^https?:\/\//i.test(u) ? u : "https://" + u }
    else if (F.type === "select") { const o = (F.options || []).find((x) => lc(x) === lc(v)); if (!o) throw bad(`must be one of: ${(F.options || []).join(", ")}. You sent ${JSON.stringify(v)}`); b[F.id] = o }
    else if (F.type === "link") {
      const [inF, inT] = String(F.in || "").split("/"), pool = live.filter((x) => (!inF || lc(x.project) === lc(inF)) && (!inT || lc(x.tab) === lc(inT)))
      const one = (x) => {
        const hit = live.find((y) => y.id === String(x)) || pool.filter((y) => lc(y.title) === lc(x))
        if (Array.isArray(hit) ? hit.length !== 1 : !hit) throw bad(Array.isArray(hit) && hit.length > 1 ? `: ${hit.length} items are called ${JSON.stringify(x)}. Send the id of the one you mean: ${hit.map((y) => y.id).join(", ")}` : `must be the id or the exact title of an item${F.in ? " in " + F.in : ""}. There is no ${JSON.stringify(x)}. Add it first (POST /api/items), then send this again.`)
        return (Array.isArray(hit) ? hit[0] : hit).id
      }
      if (Array.isArray(v) && !F.many) throw bad("takes one item, not a list")
      b[F.id] = Array.isArray(v) ? [...new Set(v.map(one))] : one(v)
    }
    else b[F.id] = typeof v === "string" ? v.trim() : v
  }
  if (b.related != null) { // any item may point at other items (a task about a deal, a note about a person)
    const L = [...new Set([].concat(b.related).map(String).filter(Boolean))]
    for (const id of L) if (!live.some((x) => x.id === id)) throw new Bad(`related: there is no item "${id}". Send the ids of items that exist.`)
    b.related = L.length ? L : undefined
  }
}
// The map an agent reads first: every folder and list with what it holds, its fields, stages and buttons, who works here, and which call does what.
function schema(d, host, me) {
  const n = new Map(), open = new Map()
  for (const x of d.items) { if (x.duplicate_of) continue; const k = x.project + "\n" + M.tabOf(CFG, x); n.set(k, (n.get(k) || 0) + 1); if (!M.closed(x) && !x.archived) open.set(k, (open.get(k) || 0) + 1) }
  const B = "http://" + host
  return {
    ...(me ? { you: youNow(d, me) } : {}),
    name: CFG.title || "Agent Inbox", owner: OWNER, agents: M.actors(d), items: d.items.length, lastChange: d.eventN || 0,
    folders: M.folders(CFG, d).map((f) => { const c = M.folderCfg(CFG, f); return { name: f, ...(c.about ? { about: c.about } : {}), lists: M.tabs(CFG, d, f).map((T) => ({
      key: T.key, label: T.label, ...(T.type ? { type: T.type } : {}), ...(T.kind ? { holds: T.kind } : {}), ...(T.lines ? { runLog: true } : {}), ...(M.jobLog(T) ? { jobLog: true } : {}),
      items: n.get(f + "\n" + T.key) || 0, open: open.get(f + "\n" + T.key) || 0,
      ...(T.stages.length ? { stages: T.stages } : {}), ...(T.fields.length ? { fields: T.fields.map(({ id, label, type, options, in: where, many, currency }) => ({ id, label, type, ...(options ? { options } : {}), ...(where ? { in: where } : {}), ...(many ? { many } : {}), ...(currency ? { currency } : {}) })) } : {}),
      ...(T.required.length ? { required: T.required } : {}), ...(T.unique ? { onePer: T.unique } : {}), ...(T.sections.length ? { sections: T.sections.map((x) => x.key) } : {}),
      ownerButtons: [...T.buttons, ...T.actions.map((a) => a.id)],
    })) } }),
    listTypes: Object.keys(M.TYPES), fieldTypes: M.RECORD_TYPES, strictNames: !!CFG.strictNames,
    send: 'Put your name in the header X-Agent on every call. Bodies are JSON.',
    howTo: [
      { to: "read your own rules (before and after your work)", call: `GET ${B}/api/agents/<folder>/<your name>` },
      { to: "see what waits for you", call: `GET ${B}/api/inbox?for=<your name>` },
      { to: "log your job: one new row per job in the list marked jobLog (no such list: add \"newFolder\":true,\"newList\":true,\"listType\":\"jobs\")", call: `POST ${B}/api/items {"folder","list","title","proj","outcome":"Running"}`, then: `the answer has the row's "id". Finish with the same call, that id and "result","outcome":"Done|Partly|Failed|Stopped" (never with "status")` },
      { to: `show that a long job is still alive (a row with no update for ${M.quietHours(CFG)} hours shows "No update")`, call: `PATCH ${B}/api/items/<id> {}` },
      { to: "see the whole picture (who waits on whom)", call: `GET ${B}/api/overview` },
      { to: "find items by anything", call: `GET ${B}/api/items?folder=<folder>&list=<list>&stage=<stage>&<any field>=<value>&q=<words>&limit=50&after=0` },
      { to: "read one item with its messages, activity and linked items", call: `GET ${B}/api/items/<id>` },
      { to: "add an item or a record (same id again = update)", call: `POST ${B}/api/items {"folder","list","title", ...fields}` },
      { to: "change fields, the stage, the folder or who it is assigned to", call: `PATCH ${B}/api/items/<id> {"stage":"…","assignee":"…", ...fields}` },
      { to: "write on an item: a note, what you did, a question, a hand-off", call: `POST ${B}/api/items/<id>/messages {"text","kind":"note|did|result|error"}. Hand over: add "to":"<agent>". Ask the owner: add "ask":true instead` },
      { to: "take an item so no other agent works on it (30 minutes)", call: `POST ${B}/api/items/<id>/claim`, then: `POST ${B}/api/items/<id>/release` },
      { to: "take the next free item of a list", call: `POST ${B}/api/claim-next {"folder","list"}` },
      { to: "see what changed since you last looked", call: `GET ${B}/api/changes?since=<n>` },
      { to: "make a new list (or folder)", call: `POST ${B}/api/items {"folder","list":"<new name>","newList":true,"listType":"${Object.keys(M.TYPES).join("|")}","title":"first item"}` },
      { to: "drop a loose thought for the owner to sort", call: `POST ${B}/api/capture {"text"}` },
    ],
  }
}
// ---------- the safety net (M.quiet, M.loose): what an agent is told on its first calls, and when it finishes a row ----------
const since = (ms) => { const m = Math.max(0, Math.floor((Date.now() - ms) / 6e4)); return m < 60 ? m + " min" : Math.floor(m / 60) + " h" }
// what to do about one entry of M.loose. It never tells an agent to close work that may still be going on, or to guess how it ended.
function looseDo({ item: i, row, ask, quiet, mine }) {
  const t = since(M.lastSign(i)), out = [], end = 'finish the row with what really came out. If nobody can tell how it ended, use outcome "Stopped" and result "Unknown: no record of how it ended"'
  if (row && !quiet) out.push(`This job row is under your name and still says Running (last update ${t} ago). If it is the job you do now, or you did not start it (another session under your name may be doing it), leave it. If you started it and it has ended, ${end}.`)
  if (row && quiet) out.push(`This job row is under your name and has had no update for ${t}. First find out how it went: open ${i.notes ? "the log and files its notes name" : "its log and files"} and look in your work folder; a log that says it ended is proof. If it still runs, send a sign of life. If it has ended, ${end}. Send "finished" with the time it ended when the log says it. If you are not sure, leave it.`)
  if (ask) out.push('Your question here still shows under "Needs you". If it is answered (also in the chat), done or no longer needed, write that on the item as a message without "ask": that clears it. If it is still needed, leave it and do not ask again.')
  if (!mine) out.push(`Not your work: ${M.holder(i)} has not updated this for ${t}. Leave it, unless you started it or can see for certain that it has ended. Then ${M.isJob(i) ? end : "release it with a note that says how far it got"}.`)
  return out.join(" ")
}
const looseWhy = (x) => (x.row ? (x.quiet ? "your row, no update" : "your row, still running") : x.ask ? "your question is still open" : "no update")
const looseItem = (i) => ({ id: i.id, title: i.title, folder: i.project, list: i.tab, by: i.by, updated: i.updated, ...(i.started ? { started: i.started } : {}), ...(M.isJob(i) ? { outcome: i.outcome } : {}), ...(i.notes ? { notes: i.notes.slice(0, 500) } : {}), ...(i.ask ? { question: M.question(i) } : {}) })
const queueDo = (x) => (x.item.pending ? "The owner wrote or decided something here. Read the whole thread, do it, then write the result as a message." : x.why === "mentioned" ? "Someone wrote to you here. Read the newest message, do it, then answer with a message."
  : x.working || x.stuck ? "You claimed this. If you still work on it, claim it again. If not, write how far you got and release it." : "This is assigned to you. Claim it, do it, then write the result as a message.")
// the short version on the map: how much waits, and which call shows it
function youNow(d, me) {
  const L = M.loose(CFG, d, me), n = { waiting: M.inbox(CFG, d, me).length, yourUnfinishedRows: L.filter((x) => x.row).length, yourOpenQuestions: L.filter((x) => x.ask).length, othersNoUpdate: L.filter((x) => !x.mine).length }
  return { name: me, ...n, next: Object.values(n).some(Boolean) ? `Before new work: GET /api/inbox?for=${encodeURIComponent(me)} (tool inbox_waiting). Each entry says what to do in "do".` : "Nothing waits for you." }
}
// The answer to a write on an item, with a WARNING first when something is left open. old: the item as it was (none for a new one); sent: the body.
function told(it, old, sent = {}) {
  const w = [], job = isJobRow(it), again = !!old && M.finished(old) && M.isJob(it) && !M.finished(it)
  const waits = job && lc(it.outcome) === "partly" && /^\s*waiting (for|on)\b/i.test(it.notes || "") // it says itself that it waits: then an open question is right
  if (it.ask && M.finished(it) && !waits) w.push(`This is finished, but its question still waits for the owner under "Needs you": "${M.question(it).replace(/\s+/g, " ").slice(0, 200)}". Finishing does not clear it. If it is answered (also in the chat), done or no longer needed, clear it with POST /api/items/${it.id}/messages {"text":"Answered in the chat: <the answer>"} (tool inbox_write). If it is still needed, leave it.`)
  if (again) w.push("This row was already finished and now says Running again. A new job needs its own row with a new id: put this row back as it was and add a new one. Only if it is the very same job that goes on, leave it.")
  if (job) {
    if (M.closed(sent)) w.push(noStatus(it, sent.status))
    if (!old && sent.id && !GOOD_ID.test(sent.id)) w.push(`The id "${it.id}" is not in the usual shape ${ID_SHAPE}. This row is saved and keeps its id: use it as it is. Next time leave "id" out, the inbox makes it.`)
    const changed = old && M.isJob(old) && !M.running(old) && !again ? ["finished", "started", "title"].filter((k) => old[k] && it[k] !== old[k]) : []
    if (changed.length) w.push(`This row was already finished, and you changed ${changed.map((k) => `"${k}" (it was "${old[k]}")`).join(" and ")}. New work needs its own new row: put the old value back here, then add a new row. Only if you corrected a mistake, leave it.`)
    if (waits && !it.ask && (!old || old.outcome !== it.outcome || old.notes !== it.notes)) w.push(`The notes say this waits for the owner, but the row asks nothing, so they will not see it under "Needs you". Ask now: POST /api/items/${it.id}/messages {"ask":true,"text":"<one clear question: what you need from them>"} (tool inbox_write).`)
  }
  return { ...(w.length ? { WARNING: w.join(" ") } : {}), ...out(it) }
}
// ---------- job rows: what the server fills in, puts right or refuses in a list marked jobLog (M.jobLog) ----------
const isJobRow = (it) => M.jobLog(M.tabCfg(CFG, it.project, it.tab))
const jobLogs = (d) => M.folders(CFG, d).flatMap((f) => M.tabs(CFG, d, f).filter(M.jobLog).map((T) => ({ folder: f, list: T.key })))
const ID_SHAPE = "job:<day>:<project>:<start HHMM>-<short-name>", GOOD_ID = /^(job|log):\d{4}-\d\d-\d\d:[^:\s]+:\d{4}-[^:\s]+$/i
// An id a shell damaged. zsh reads the ":c" of "$day:client" as a command: letters go ("2026-12-26lient"), the whole day goes ("$day:website" is "bsite"), or a path, a dot or
// nothing comes in. Or a variable or a placeholder was never filled in. Only these are refused; any other odd id is a warning (told).
const brokenId = (id) => /\$[\w{(]|<[^<>]+>|\{\w*\}/.test(id) || (/^(job|log):/i.test(id) && (/:(\/|:|$)|^\w+:\./.test(id) || /^\w+:(\d{4}-\d\d-\d\d(?!:)|[^:\d][^:]*:\d{4}-)/.test(id)))
const stillRuns = (it) => `This row still says ${it.outcome || "nothing"}. If the job has ended, send POST /api/items {"folder":${JSON.stringify(it.project)},"list":"${it.tab}","id":"${it.id}","outcome":"Done","result":"<what came out>"} (Done, Partly, Failed or Stopped; tool inbox_save).`
const noStatus = (it, s) => `"status":"${s}" was not saved: a job row is finished with "outcome". ` + (M.isJob(it) && !M.running(it) ? `This one already says ${it.outcome}, so there is nothing to do.` : stillRuns(it))
// the same for a message. And a result, an error, or a word from another agent (whoever started a helper) on a Running row does not finish it
const takeStatus = (it, b) => {
  if (!isJobRow(it)) return {}
  if (M.closed(b)) { const s = b.status; delete b.status; return { WARNING: noStatus(it, s) } }
  return M.running(it) && !b.ask && b.by && b.by !== OWNER && (["result", "error"].includes(b.kind) || !same(b.by, it.by)) ? { WARNING: "Your message is saved, but a message does not finish a job row. " + stillRuns(it) } : {}
}
const two = (n) => String(n).padStart(2, "0"), localDay = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA"), DAY = 864e5
const zone = () => { const m = -new Date().getTimezoneOffset(), a = Math.abs(m); return (m < 0 ? "-" : "+") + two(Math.floor(a / 60)) + ":" + two(a % 60) }
const CLOCK = /^(?:(\d{4}-\d\d-\d\d)([ T]))?(\d{1,2}):(\d\d)(:\d\d)?(?:( ?)([+-]\d\d)(:?)(\d\d))?$/ // "15:04", "15:04 +04:00", "2026-12-20 15:04"
// the time now, written the way "like" is written
function clock(like) {
  const m = CLOCK.exec(like || "") || [], z = zone(), t = new Date()
  return (m[1] ? localDay() + m[2] : "") + hhmm(t) + (m[5] ? ":" + two(t.getSeconds()) : "") + (m[7] ? m[6] + z.slice(0, 3) + m[8] + z.slice(4) : "")
}
// "25 min" from started and finished, "" when they do not say. A finish before the start is the next day; end: the exact finish, in ms, when it is known
function tookOf(i, end) {
  const s = CLOCK.exec(i.started || ""), f = CLOCK.exec(i.finished || ""); if (!s || !f) return ""
  const day = /^\d{4}-\d\d-\d\d$/.test(i.day || "") ? i.day : localDay(i.created), z = s[7] ? s[7] + ":" + s[9] : zone()
  const ms = (m) => Date.parse(`${m[1] || day}T${two(m[3])}:${m[4]}:00${m[7] ? m[7] + ":" + m[9] : z}`), a = ms(s)
  let b = end ?? ms(f); if (!end && !f[1] && b < a) b += DAY
  const n = Math.floor((b - a) / 6e4), h = Math.floor(n / 60)
  return !(n >= 0) ? "" : n < 1 ? "less than 1 min" : (h ? h + " h" : "") + (h && n % 60 ? " " : "") + (n % 60 ? (n % 60) + " min" : "")
}
const slug = (s) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f'’]/g, "").replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "")
const mark = (s) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7).toString(36)
// Checks and completes what an agent sends for a job row (b is changed). Returns the row it is about, or null for a new one.
// What the agent sent is never replaced by the server's clock, and a value a row already has may stay as it is.
function jobRow(d, T, b, old, project, tab, by) {
  const text = (k) => T.fields.some((F) => F.id === k && F.type === "text"), now = Date.now()
  if (M.closed(b)) delete b.status // told() says why
  if (b.outcome !== undefined && b.outcome !== old?.outcome) {
    const F = T.fields.find((x) => x.id === "outcome"), words = F.type === "select" && F.options?.length ? F.options : M.OUTCOMES, o = words.find((x) => lc(x) === lc(b.outcome))
    if (!o) throw new Bad(`"outcome" must be one of: ${words.join(", ")}. You sent ${JSON.stringify(b.outcome)}. Put the detail in "notes".`)
    b.outcome = o
  }
  if (!old && by === "Agents") throw new Bad('This job row has no agent name, so nothing was saved. Send the header "X-Agent: <your name>" on every call. Did you use $ME? Your shell forgot it: type your name in full.')
  const run = M.running(b), here = d.items.filter((x) => x.project === project && x.tab === tab && !x.duplicate_of), like = here.find((x) => CLOCK.test(x.started || ""))?.started
  if (!old) {
    if (b.id && brokenId(b.id)) throw new Bad(`The id "${b.id}" is broken: a shell variable in it lost letters or was not filled in. Nothing was saved. Leave "id" out and the inbox makes it, or type it in full: ${ID_SHAPE}, for example job:2026-12-20:website:0910-fix-login`)
    if (!b.id && (!b.title || (!run && !(b.day && b.started)))) throw new Bad('"id" is missing. To finish or change a row, send its "id": the answer to your start call has it, and GET /api/inbox?for=<your name> lists your unfinished rows. For a job that has no row yet, send "title", "proj", "day", "started" and "outcome".')
    if (b.id && !b.title) throw new Bad(`There is no row "${b.id}", so nothing was saved. Check the id: GET /api/inbox?for=<your name> lists your unfinished rows. For a new row send "title" too.`)
    // the same start sent twice within 10 minutes, with no start time to tell them apart, is one row
    if (!b.id && !b.started) old = here.find((x) => M.running(x) && same(x.title, b.title) && same(x.proj, b.proj) && same(x.by, by) && now - Date.parse(x.created) < 6e5) || null
    if (!old) {
      const day = b.day || localDay()
      if (run && !b.day && T.fields.some((F) => F.id === "day")) b.day = day
      if (run && !b.started && text("started")) b.started = clock(like)
      if (!b.id) { // made from day, project, start and title: the same call again gives the same row. Another title or agent that ends up at the same id gets a mark
        const t = /(\d{1,2}):(\d\d)/.exec(b.started || ""), other = (x) => !same(x.title, b.title) || !same(x.by, by) || (run && !M.running(x))
        b.id = `job:${slug(day)}:${slug(b.proj) || "general"}:${t ? two(t[1]) + t[2] + "-" : ""}${slug(b.title).slice(0, 40).replace(/-+$/, "") || "job"}`
        const x = d.items.find((y) => y.id === b.id); if (x && other(x)) b.id += "-" + mark(lc(b.title) + "\n" + lc(by))
        old = d.items.find((y) => y.id === b.id) || null
      }
    }
    if (old) b.id = old.id
  }
  // finishing: the finish time and how long it took
  const ending = M.isJob(b) && !run && (!old || !M.isJob(old) || M.running(old)); let end
  if (ending && !b.finished && !old?.finished && text("finished") && (old ? !M.quiet(CFG, old) : (b.day || localDay()) === localDay())) { // not for a row that died long ago, or an old job written down late: nobody knows that time here
    const s = b.started || old?.started; b.finished = clock(CLOCK.test(s || "") ? s : like); end = now
  }
  if (text("took") && b.took === undefined && !M.running({ outcome: b.outcome ?? old?.outcome }) && (ending || b.finished || b.started) && (!old?.took || old.took === tookOf(old))
    && (end || !(ending && old && now - Date.parse(old.created) > DAY))) { const t = tookOf({ ...old, ...b }, end); if (t) b.took = t } // over a day, a finish time alone does not say which day
  return old
}
// Who a message is for: "to" (a name or a list of names; "You" is the owner) plus every @name in the text that is a real actor.
function mentions(d, text, to, by) {
  const A = M.actors(d), out = new Set()
  for (const n of to == null ? [] : Array.isArray(to) ? to : [to]) {
    const x = String(n ?? "").trim().replace(/^@/, ""); if (!x) continue
    const a = /^(you|owner)$/i.test(x) ? OWNER : A.find((y) => sameName(y, x))
    if (!a) throw new Bad(`"to": no such agent "${x}". Known names: ${[OWNER, ...A].join(", ")}`)
    out.add(a)
  }
  for (const m of String(text || "").matchAll(/(?:^|[\s(])@([\w-]+(?:\.[\w-]+)*)/g)) { const a = /^you$/i.test(m[1]) ? OWNER : A.find((y) => sameName(y, m[1])); if (a) out.add(a) }
  return [...out].filter((n) => !sameName(n, by))
}
const waitFor = (it, names) => { if (names.length) it.waiting = [...new Set([...(it.waiting || []), ...names])] }
const wrote = (it, by) => { // an actor acted on the item: it no longer waits on them; their live claim is renewed; another agent's dead claim goes
  if (it.waiting) { it.waiting = it.waiting.filter((n) => !sameName(n, by)); if (!it.waiting.length) delete it.waiting }
  if (by === OWNER || !it.claim) return
  if (sameName(it.claim.by, by)) { if (M.claimOf(it)) it.claim.until = new Date(Date.now() + (it.claim.minutes || 30) * 6e4).toISOString() }
  else if (!M.claimOf(it)) delete it.claim
}
const hhmm = (t) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
// While an agent's claim is alive, another agent's change is refused (a message is always fine). The owner is never held back.
function held(it, by) {
  const c = M.claimOf(it)
  if (c && by !== OWNER && !sameName(c.by, by)) throw new Bad(`${c.by} is working on this until ${hhmm(c.until)}${c.note ? " (" + c.note + ")" : ""}. Add a message instead (POST /api/items/${it.id}/messages without "status"), or wait.`, 409)
}
function claim(d, it, b) {
  const by = agentName(b.by), min = b.minutes == null ? 30 : b.minutes
  notMerged(it); held(it, by)
  if (typeof min !== "number" || !(min >= 1 && min <= 240)) throw new Bad("minutes must be a number from 1 to 240 (default 30)")
  const note = b.note == null || b.note === "" ? "" : short(b.note, "note", 300)
  it.claim = { by, at: now(), until: new Date(Date.now() + min * 6e4).toISOString(), minutes: min, ...(note ? { note } : {}) }
  ev(d, by, "claimed", it, { note, until: it.claim.until })
  return it
}
function release(d, it, b) { // hand the item back early; the note (what is done, what is next) is kept as a message
  const by = agentName(b.by); held(it, by)
  const note = b.note == null || b.note === "" ? "" : short(b.note, "note", 2000, true), had = !!it.claim
  delete it.claim
  if (note) (it.thread ||= []).push({ date: now(), by, text: note, kind: "note" })
  if (had || note) { it.updated = now(); ev(d, by, "released", it, { note: note.split("\n")[0].slice(0, 300) }) }
  return it
}

// ---------- core actions (agents) ----------
function upsert(d, b) {
  b = { ...b }
  checkBy(b.by); checkStatus(b.status); checkShape(b)
  if (b.id != null) b.id = String(b.id) // the page and the other calls find an item by its id as text
  let i = d.items.findIndex((x) => x.id === b.id), old = i >= 0 ? d.items[i] : null
  const project = canonFolder(d, b.project || b.folder || old?.project)
  const by = b.by || "Agents", newFolder = !!b.newFolder, newList = !!b.newList, listType = b.listType, quiet = b.quiet === true
  // "kind" and "to" stay plain fields of the item here (older agents use them); a message's kind and "to" go with POST /api/items/<id>/messages. An @name in the text still reaches that actor.
  for (const k of ["folder", "newFolder", "newList", "listType", "quiet", ...LOCKED]) delete b[k]
  if (old) held(old, by)
  checkLinks(d, b, b.id)
  const choices = checkChoices(b.choices); delete b.choices
  const form = checkForm(b.form); delete b.form
  if (!project) throw new Bad("project (the folder name) is required to add an item")
  // A new folder or list appears by itself the first time an item is posted to it. With config.json "strictNames": true an
  // unknown name is refused unless the call says so on purpose ("newFolder": true, "newList": true): a typing mistake makes nothing.
  const hadFolder = M.folders(CFG, d).includes(project)
  if (!hadFolder && CFG.strictNames && !newFolder) throw new Bad(`no folder "${project}". Folders: ${M.folders(CFG, d).join(", ") || "(none yet)"}. To make a new folder on purpose, send "newFolder": true.`)
  if (listType != null && !Object.hasOwn(M.TYPES, listType)) throw new Bad(`listType must be one of: ${Object.keys(M.TYPES).join(", ")}`)
  // an old agent that sends the item's own unchanged list again does not move it
  const place = b.tab || (old && b.list === old.list ? "" : b.list)
  let [tab, section] = place ? canonTab(d, project, place) : [old?.tab, old?.section]
  if (!tab) throw new Bad(`tab is required. Tabs of "${project}": ${M.tabs(CFG, d, project).map((t) => t.key).join(", ") || "(none yet)"}. Any new name makes a new tab.`)
  const hadTab = M.tabs(CFG, d, project).some((t) => t.key === tab)
  const astray = !old && M.running(b) && !M.tabCfg(CFG, project, tab).fields.some((F) => F.id === "outcome") // a job row sent to a list of other things
  if ((!hadTab && (listType === "jobs" || b.outcome != null)) || astray) { // one job log per inbox: an example command sent with other names makes no second one
    const L = jobLogs(d), J = L.find((x) => x.folder === project) || (listType === "jobs" || b.started != null || astray ? L[0] : null)
    if (J) throw new Bad(`This inbox already has a job log: folder "${J.folder}", list "${J.list}". Nothing was saved. Send the same call again with "folder":${JSON.stringify(J.folder)},"list":"${J.list}" and without "newFolder", "newList" and "listType".`)
  }
  if (!hadTab && hadFolder && CFG.strictNames && !newList) throw new Bad(`"${place || tab}" is not a list of ${project}. Its lists: ${M.tabs(CFG, d, project).map((t) => t.key).join(", ") || "(none yet)"}. To make a new list on purpose, send "newList": true (and "listType": ${Object.keys(M.TYPES).join(", ")}).`)
  if (place || !old || project !== old.project) checkPlace(d, project, place, tab)
  if (!hadTab && listType) addListCfg(project, tab, listType) // a new list with a type gets its place in config.json, so the type's starting values apply
  if (!hadFolder) ev(d, by, "made-folder", null, { folder: project })
  if (!hadTab) ev(d, by, "made-list", null, { folder: project, list: tab, ...(listType ? { to: listType } : {}) })
  const T = M.tabCfg(CFG, project, tab)
  if (old && !!M.tabCfg(CFG, old.project, old.tab).lines !== !!T.lines) throw new Bad("an item cannot be moved into or out of a run tab: a run item is made of run lines")
  if (T.lines) return addLine(d, { ...b, text: b.text ?? b.note ?? "", project, tab }) // a run item: every post is one more line on it
  if (!old && T.unique && typeof b[T.unique] === "string" && b[T.unique].trim()) { // one item per value (one item per agent): a post that names one that is there updates it
    i = d.items.findIndex((x) => !x.duplicate_of && x.project === project && x.tab === tab && same(x[T.unique], b[T.unique]))
    if (i >= 0) { old = d.items[i]; b.id = old.id }
    else if (!b.title) b.title = b[T.unique].trim()
  }
  if (M.jobLog(T)) { old = jobRow(d, T, b, old, project, tab, by); if (old) i = d.items.indexOf(old) }
  if (!old && !b.title) throw new Bad("title is required to add an item")
  checkFields(d, T, b, b.id)
  if (b.link && blocked(b.link)) throw new Bad(CFG.blockedLinkNote)
  const text = clean(bodyOf(b.text ?? b.note)), t = now()
  delete b.text; delete b.note
  if (choices && !text) throw new Bad('choices go with a message: send "text" (the question) too')
  if (form && !text) throw new Bad('form goes with a message: send "text" (what you ask, in a sentence or two) too')
  b.id ||= uid("i")
  const item = { status: "open", created: t, ...(old || {}), ...b, by: old?.by || b.by || "Agents", project, tab, updated: t } // "by" stays the agent that made the item
  // The old section goes only when the item really moves (another tab, or another old list) and no section is sent.
  // Sending an item's own tab again must not lift it out of its section (a rule would stop being read only).
  if (section) item.section = section; else if (old && place && b.section === undefined && (tab !== old.tab || !b.tab)) delete item.section
  const th = (item.thread ||= []), last = [...th].reverse().find((m) => m.by !== OWNER)
  let said = false
  if (text && (!last || last.text !== text || form)) { // the same text again is no new reply (unless it brings a new form)
    const who = mentions(d, text, null, by)
    th.push({ date: t, by: b.by || "Agents", text, ...((item.ask && !old) || form ? { ask: true } : {}), ...(choices ? { choices } : {}), ...(form ? { form } : {}), ...(who.length ? { to: who } : {}) })
    if (form) { item.ask = true; if (M.closed(item)) item.status = "open" } // a form waits for the owner like a question
    if (((old && th.length > 1) || form || who.includes(OWNER)) && !quiet) item.unread = true
    waitFor(item, who); said = true
    for (const n of who) if (n !== OWNER) ev(d, by, "handed-over", item, { to: n })
  }
  fitTab(d, item, old && (old.project !== project || old.tab !== tab) && b.stage === undefined)
  wrote(item, by)
  old ? (d.items[i] = item) : d.items.unshift(item)
  addFolder(d, project)
  if (!old) ev(d, by, form || item.ask ? "asked" : "created", item)
  else {
    describe(d, by, old, item)
    if (said) ev(d, by, form ? "asked" : "wrote", item)
    else if (!EVQ.some((e) => e.item === item.id)) ev(d, by, "edited", item, { quiet: true }) // the same post again: nothing to tell, but the page still learns the new "updated"
  }
  return item
}
// the kinds of an agent's message: the page folds "did" lines (steps) and keeps asks and results in view
const KINDS = ["note", "ask", "did", "result", "error"]
const msgKind = (k) => { if (k == null || k === "") return undefined; if (!KINDS.includes(k)) throw new Bad("kind must be one of: " + KINDS.join(", ")); return k }
const placeOf = (it) => it.project + (M.tabs(CFG, { items: [] }, it.project).length > 1 ? " › " + M.tabCfg(CFG, it.project, it.tab).label : "") // a folder with one list is named alone
// One log line for each kind of change between two versions of an item: moved, stage, assigned (or handed-over), closed / reopened, edited.
function describe(d, by, a, b) {
  if (a.project !== b.project || a.tab !== b.tab) ev(d, by, "moved", b, { from: placeOf(a), to: placeOf(b) })
  if ((a.stage || "") !== (b.stage || "")) ev(d, by, "stage", b, { from: a.stage, to: b.stage })
  if ((a.assignee || "") !== (b.assignee || "")) ev(d, by, by !== OWNER && b.assignee && b.assignee !== OWNER && !sameName(b.assignee, by) ? "handed-over" : "assigned", b, { from: a.assignee, to: b.assignee || "nobody" })
  if (a.status !== b.status) ev(d, by, M.closed(b) ? "closed" : M.closed(a) ? "reopened" : "edited", b, { from: a.status, to: b.status })
  const skip = ["project", "tab", "stage", "assignee", "status", "updated", "rev", "thread", "section", "list", "unread", "ask", "waiting", "claim"]
  const f = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !skip.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
  if (f.length) ev(d, by, "edited", b, { fields: f })
}
// An agent's new list with a type: its place in config.json (the old file is backed up first, as for every config change).
function addListCfg(project, tab, type) {
  const c = JSON.parse(JSON.stringify(userCfg || {})); c.folders ||= []
  let f = c.folders.find((x) => x.name === project); if (!f) c.folders.push((f = { name: project }))
  f.tabs ||= []; if (f.tabs.some((t) => t.key === tab)) return
  f.tabs.push({ key: tab, label: M.cap(tab.replace(/-/g, " ")), type })
  putConfig(c)
}
// One update of a run. It joins the folder's run item that is still open (first line under RUN_HOURS old),
// or the item with the given id; otherwise it starts a new item. Old POST /api/log lands here too.
function addLine(d, b) {
  checkBy(b.by)
  if (!String(b.text ?? b.note ?? "").trim() && !b.title) throw new Bad("text is required: one short line about the run")
  const t = now(), id = b.run || b.id
  let it = id ? d.items.find((x) => x.id === id)
    : d.items.filter((x) => x.project === b.project && x.tab === b.tab && !x.duplicate_of && Date.parse(t) - Date.parse(x.created) < RUN_HOURS * 36e5).sort((x, y) => y.created.localeCompare(x.created))[0]
  if (it && (it.project !== b.project || it.tab !== b.tab)) throw new Bad(`"${id}" is not a run item of ${b.project}`)
  const line = { id: uid("log"), date: t, by: b.by || "Agents", text: clean(bodyOf(b.text ?? b.note)) }
  if (b.title && (it || b.old)) line.title = clean(b.title) // old /api/log: title = the short line, text = the details
  if (b.tags) line.tags = b.tags
  if (b.link && !blocked(b.link)) line.link = b.link
  if (!it) {
    const when = new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    it = { id: id || uid("run"), project: b.project, tab: b.tab, status: "open", by: b.by || "Agents", title: (!b.old && b.title) || "Run on " + when, created: t, thread: [] }
    d.items.unshift(it); addFolder(d, b.project)
  }
  if (line.title || line.text) it.thread.push(line)
  it.updated = t
  ev(d, line.by, "wrote", it, { note: (line.title || line.text).split("\n")[0].slice(0, 200) })
  return it
}
function reply(d, it, b) { // an agent answers: the owner's pending change is handled
  checkBy(b.by); checkStatus(b.status); checkShape({ text: b.text })
  if (b.choices != null) throw new Bad('choices only go with a question: add "ask":true')
  if (b.form != null) return ask(d, it, b) // a form is something the owner answers: the same as a question
  const t = now(), by = b.by || "Agent", kind = msgKind(b.kind), who = mentions(d, b.text, b.to, by), was = it.status
  if (b.status && b.status !== it.status) held(it, by) // a message is always fine; closing an item another agent works on is a change
  Object.assign(it, { pending: false, handledAt: t, ask: false, updated: t })
  if (b.status) it.status = b.status
  if (b.text) { (it.thread ||= []).push({ date: t, by, text: clean(b.text), ...(kind ? { kind } : {}), ...(who.length ? { to: who } : {}) }); if (!b.quiet) it.unread = true }
  waitFor(it, who); wrote(it, by)
  ev(d, by, "wrote", it, { kind, ...(b.status && b.status !== was ? { to: b.status } : {}), ...(b.quiet ? { quiet: true } : {}) })
  for (const n of who) if (n !== OWNER) ev(d, by, "handed-over", it, { to: n })
  return it
}
function ask(d, it, b) { // an agent needs something from the owner: the item shows the "Asks you" mark and the question until they answer
  checkBy(b.by); checkShape({ text: b.text })
  if (!(b.text || "").trim()) throw new Bad("text (the question) is required")
  const t = now(), choices = checkChoices(b.choices), form = checkForm(b.form), by = b.by || "Agent"
  ;(it.thread ||= []).push({ date: t, by, text: clean(b.text.trim()), ask: true, ...(choices ? { choices } : {}), ...(form ? { form } : {}) })
  Object.assign(it, { ask: true, unread: true, pending: false, handledAt: t, updated: t })
  if (M.closed(it)) it.status = "open"
  wrote(it, by); ev(d, by, "asked", it)
  return it
}
function patch(d, real, b, who = b.by || "Agents") { // organising: move, retitle, retag, close, set dates and amounts, assign. who: the agent's name, or OWNER from the page
  const f = { ...b }, it = { ...real } // a copy first: a change that does not fit the tab must leave the item as it was
  checkStatus(f.status); checkShape(f)
  if (who !== OWNER) { checkBy(who); held(real, who) }
  if (f.rev != null && f.rev !== (real.rev || 0)) throw new Bad(`"${real.id}" changed meanwhile: it is now rev ${real.rev || 0} (you sent ${f.rev}). Read it again (GET /api/items/${real.id}), then send the change with the new rev.`, 409)
  checkLinks(d, f, real.id)
  for (const k of ["newFolder", "newList", "listType", "quiet"]) delete f[k]
  if (f.choices != null) throw new Bad('choices go with a question: POST /api/items/<id>/messages with "ask":true and "choices"')
  if (f.form != null) throw new Bad('a form goes with a message: POST /api/items/<id>/messages with "text" and "form"')
  if (f.link && blocked(f.link)) throw new Bad(CFG.blockedLinkNote)
  if (f.folder || f.project) { const p = canonFolder(d, f.folder || f.project); if (!p) throw new Bad("project (the folder name) cannot be empty"); it.project = p; addFolder(d, p) }
  if (f.tab || f.list) { // the section follows the same rule as in upsert: it goes only when the item really moves
    const was = it.tab, [tab, section] = canonTab(d, it.project, f.tab || f.list)
    it.tab = tab; if (section) it.section = section; else if (f.section === undefined && (tab !== was || !f.tab)) delete it.section
    if (f.list) it.list = f.list
  }
  if (who !== OWNER && isJobRow(it)) jobRow(d, M.tabCfg(CFG, it.project, it.tab), f, real, it.project, it.tab, who)
  checkFields(d, M.tabCfg(CFG, it.project, it.tab), f, real.id)
  for (const k of Object.keys(f)) if (!LOCKED.includes(k) && !["id", "by", "folder", "project", "tab", "list", "text", "note"].includes(k)) it[k] = f[k]
  if (it.project !== real.project || it.tab !== real.tab) {
    checkPlace(d, it.project, f.tab || f.list || it.tab, it.tab)
    if (!!M.tabCfg(CFG, it.project, it.tab).lines !== !!M.tabCfg(CFG, real.project, real.tab).lines) throw new Bad("an item cannot be moved into or out of a run tab: a run item is made of run lines")
  }
  if (!M.tabCfg(CFG, it.project, it.tab).lines) fitTab(d, it, (it.project !== real.project || it.tab !== real.tab) && f.stage === undefined)
  it.updated = now()
  for (const k of ["assignee", "parent"]) if (it[k] === "" || it[k] === null) delete it[k] // "" takes it away
  const was = { ...real }
  for (const k of Object.keys(real)) if (!(k in it)) delete real[k] // a field the change took away (the section of a moved item)
  Object.assign(real, it)
  describe(d, who, was, real)
  if (!EVQ.some((e) => e.item === real.id)) ev(d, who, "edited", real, { quiet: true })
  wrote(real, who)
  return real
}
const pending = (d, p) => d.items.filter((x) => x.pending && (!p || x.project === p)).sort((a, b) => (a.userAt || "").localeCompare(b.userAt || ""))
const STATES = { open: (x) => !M.closed(x) && !x.archived && !x.ignored,
  pending: (x) => x.pending,
  asking: (x) => !!x.ask, // an open question for the owner
  shown: (x) => !M.hidden(CFG, x), hidden: (x) => M.hidden(CFG, x),
  ignored: (x) => !!x.ignored, archived: (x) => !!x.archived,
  quiet: (x) => M.quiet(CFG, x), // "No update": unfinished, and no sign of life for quietHours
  unread: (x) => x.unread, closed: M.closed, all: () => true,
}

// ---------- status lines: a few short lines on top of a folder (at most M.maxStatus of them, never more than 3) ----------
const STATUS_FIELDS = ["project", "folder", "id", "label", "value", "tone", "icon", "date", "detail", "form", "by"]
const short = (v, name, max, lines) => { // a text of at most "max" letters; one line unless "lines"
  if (typeof v !== "string" || !v.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim()) throw new Bad(`${name} must be a text that is not empty`)
  v = clean(v.trim())
  if (!lines && /[\r\n]/.test(v)) throw new Bad(`${name} must be one line (no line breaks)`)
  const n = [...v].length
  if (n > max) throw new Bad(`${name} is too long: at most ${max} characters (you sent ${n})`)
  return v
}
const folderOf = (d, name) => { // a status line belongs to a folder that is already there: a typing mistake must not make a new one
  const p = canonFolder(d, name)
  if (!p) throw new Bad("project (the folder name) is required")
  if (!M.folders(CFG, d).includes(p)) throw new Bad(`no such folder: "${p}". Folders: ${M.folders(CFG, d).join(", ") || "(none yet)"}`)
  return p
}
// Adds a line, or changes the one that has this id (what is not sent stays as it is; "" or null empties icon, date and detail).
// who: the agent's name, or OWNER when the change comes from the web page.
function putStatus(d, b, who, onlyUpdate = false) {
  for (const k of Object.keys(b)) if (!STATUS_FIELDS.includes(k)) throw new Bad(`unknown field "${k}". A status line has: id, label, value, tone, icon, date, detail, form (plus project and by)`)
  if (who === OWNER) delete b.form // the owner answers a line's form (POST /api/status/form); only agents set one
  const project = folderOf(d, b.project ?? b.folder), max = M.maxStatus(CFG)
  if (typeof b.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.id) || b.id.length > 40) throw new Bad('id must be a short name in small letters, digits and dashes, for example "money"')
  const mine = d.status.filter((s) => s.project === project), old = mine.find((s) => s.id === b.id)
  if (!old && onlyUpdate) throw new Bad(`no status line "${b.id}" in ${project}: it was deleted meanwhile`, 404)
  if (!old && mine.length >= max) throw new Bad(`at most ${max} status lines per folder (it has ${mine.length}: ${mine.map((s) => s.id).join(", ")}). Update one of them or delete one first.`)
  if (old?.pending && who !== OWNER) throw new Bad(ownerEdited(old), 409)
  const line = old ? { ...old } : { project, id: b.id, tone: "muted", by: who }
  if (b.label !== undefined || !old) line.label = short(b.label, "label", 120)
  if (b.value !== undefined || !old) line.value = short(b.value, "value", 300)
  if (b.tone !== undefined) { if (!M.TONES.includes(b.tone || "muted")) throw new Bad("tone must be one of: " + M.TONES.join(", ")); line.tone = b.tone || "muted" }
  if (b.icon !== undefined) { if (b.icon && (!M.iconName(b.icon) || b.icon.length > 40)) throw new Bad('icon must be a Lucide icon name, for example "wallet" (see lucide.dev/icons)'); b.icon ? (line.icon = b.icon) : delete line.icon }
  if (b.date !== undefined) {
    if (b.date && !(typeof b.date === "string" && /^\d{4}-\d\d-\d\d$/.test(b.date) && new Date(b.date + "T00:00:00Z").toISOString().slice(0, 10) === b.date)) throw new Bad('date must be a real day written like "2026-12-31"')
    b.date ? (line.date = b.date) : delete line.date
  }
  if (b.detail !== undefined) b.detail ? (line.detail = short(b.detail, "detail", 4000, true)) : delete line.detail
  if (b.form !== undefined) { if (b.form) { line.form = checkForm(b.form); line.formAt = now() } else { delete line.form; delete line.formAt } } // null or "" takes the form away
  // every change keeps the version before it in "history" (oldest first); an owner's change also waits for an agent's reply
  if (old && VERSION.some((k) => old[k] !== line[k])) {
    (line.history = [...(old.history || [])]).push(version(old))
    if (who === OWNER && !old.pending) { line.pending = true; line.pendingFrom = line.history.length - 1; line.pendingDid = "edited the status line" }
  }
  line.updated = now(); line.updatedBy = who
  if (line.pending) line.userAt = line.updated
  old ? d.status.splice(d.status.indexOf(old), 1, line) : d.status.push(line)
  return line
}
const VERSION = ["label", "value", "detail", "tone", "icon", "date"]
// one version of a line: when it was written and by whom, and its fields ("lineDate" is the line's own date)
const version = (s) => ({ date: s.updated || s.created || null, by: s.updatedBy || s.by, label: s.label, value: s.value, detail: s.detail ?? "", tone: s.tone || "muted", icon: s.icon ?? "", lineDate: s.date ?? "" })
const ownerEdited = (s) => `The owner ${s.pendingDid === "answered the form" ? "answered this line's form" : "edited this line"}; reply first via POST /api/status/${s.id}/reply {"project":"${s.project}","by":"<your agent name>","text":"what you changed, or that nothing needed changing"}. Read the old and new versions in GET /api/pending?folder=${encodeURIComponent(s.project)}.`
// a status line the owner changed and no agent answered yet, as /api/pending shows it: the old and new versions side by side
const statusPending = (d, p) => d.status.filter((s) => s.pending && (!p || s.project === p)).map((s) => ({
  kind: "status", id: s.id, project: s.project, label: s.label, value: s.value, userAt: s.userAt, userDid: s.pendingDid || "edited the status line",
  ...(s.pendingDid === "answered the form" ? { answer: s.answers?.at(-1) || null } : { changed: { from: s.history?.[s.pendingFrom ?? s.history.length - 1] || null, to: version(s) } }),
  reply: `POST /api/status/${s.id}/reply {"project":"${s.project}","by":"<your agent name>","text":"..."}`,
}))
// the owner answers the form of a status line: the answer is kept on the line ("answers") and waits for an agent's reply
function answerStatus(d, b) {
  const project = folderOf(d, b.project ?? b.folder), s = d.status.find((x) => x.project === project && x.id === b.id)
  if (!s) throw new Bad(`no status line "${b.id}" in ${project}`, 404)
  const f = M.statusForm(s)
  if (!f) throw new Bad("this status line has no open form (it was answered, or an agent took it away)", 409)
  let a; try { a = M.answerForm(f, b.button, b.values || {}) } catch (e) { throw new Bad(e.message) }
  const t = now()
  ;(s.answers ||= []).push({ date: t, by: OWNER, button: a.button.id, values: a.values, text: a.text })
  Object.assign(s, { pending: true, pendingDid: "answered the form", userAt: t }); delete s.pendingFrom
  return s
}
// an agent answers the owner's change of a status line: the reply is kept on the line and the line is no longer pending
function replyStatus(d, id, b) {
  const by = agentName(b.by), text = short(b.text, "text", 2000, true)
  const L = d.status.filter((s) => s.id === id && (b.project == null && b.folder == null || s.project === canonFolder(d, b.project ?? b.folder)))
  if (!L.length) throw new Bad(`no status line "${id}"${b.project ? " in " + b.project : ""}`, 404)
  if (L.length > 1) throw new Bad(`more than one folder has a status line "${id}": send "project" too`)
  const s = L[0], t = now()
  ;(s.replies ||= []).push({ date: t, by, text })
  s.pending = false; s.handledAt = t; delete s.pendingFrom; delete s.pendingDid
  return s
}
// who: OWNER may remove any line; an agent only a line it made itself
function dropStatus(d, folder, id, who) {
  const project = folderOf(d, folder), i = d.status.findIndex((s) => s.project === project && s.id === id)
  if (i < 0) throw new Bad(`no status line "${id}" in ${project}`, 404)
  if (who !== OWNER && d.status[i].pending) throw new Bad(ownerEdited(d.status[i]), 409)
  if (who !== OWNER && lc(d.status[i].by) !== lc(who)) throw new Bad(`only "${d.status[i].by}" (the agent that made this line) or the owner can delete it. You can still update it with PUT /api/status.`, 403)
  return d.status.splice(i, 1)[0]
}
// ---------- agents' rules: free text "before" and "after" per agent, kept in data.json "agents" beside the items ----------
// before: what the agent does before it starts its work; after: what it does when it is done. Only the length is checked.
const RULE_MAX = 4000
function putAgent(d, folder, name, b) {
  const project = folderOf(d, folder), agent = typeof name === "string" ? name.trim() : ""
  if (!agent || [...agent].length > 60) throw new Bad("the agent name (the last part of the address) must be 1 to 60 characters")
  checkBy(agent)
  for (const k of ["before", "after"]) if (b[k] != null && typeof b[k] !== "string") throw new Bad(`${k} must be a text`)
  if (b.before == null && b.after == null) throw new Bad('send "before" and/or "after" (free text; "" empties it)')
  for (const k of ["before", "after"]) if (b[k] != null && [...b[k]].length > RULE_MAX) throw new Bad(`${k} is too long: at most ${RULE_MAX} characters (you sent ${[...b[k]].length})`)
  let a = d.agents.find((x) => x.project === project && lc(x.agent) === lc(agent))
  if (!a) d.agents.push((a = { project, agent, before: "", after: "" }))
  for (const k of ["before", "after"]) if (b[k] != null) a[k] = clean(b[k].trim())
  a.updated = now()
  return M.agentRules(d, project).find((x) => lc(x.agent) === lc(agent))
}
// the number beside a folder whose badge is {count:["agent"]}: the agent that owns the folder keeps it
function putBadge(d, b) {
  const by = agentName(b.by), project = folderOf(d, b.project ?? b.folder)
  if (!Number.isInteger(b.n) || b.n < 0 || b.n > 99999) throw new Bad("n must be a whole number from 0 to 99999")
  d.badges = d.badges.filter((x) => x.project !== project)
  const o = { project, n: b.n, by, updated: now() }; d.badges.push(o); return o
}
const agentName = (by) => { if (typeof by !== "string" || !by.trim()) throw new Bad("by (your agent name) is required"); checkBy(by.trim()); return short(by, "by", 60) }

// ---------- config.json written by an agent (PUT /api/config): checked, the old one backed up, then used at once ----------
// port, host and token stay as the server runs them: an agent cannot lock the owner out or move the page.
function checkConfig(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new Bad('the config must be an object like {"title":"Agent Inbox","folders":[…],"tags":{…}}')
  if (c.folders != null && !Array.isArray(c.folders)) throw new Bad("folders must be a list")
  const names = new Set()
  for (const f of c.folders || []) {
    if (!f || typeof f !== "object" || typeof f.name !== "string" || !f.name.trim() || [...f.name].length > 60) throw new Bad("every folder needs a name (1 to 60 characters)")
    if (names.has(lc(f.name))) throw new Bad(`two folders are called "${f.name}"`); names.add(lc(f.name))
    if (f.icon != null && !M.iconName(f.icon)) throw new Bad(`folder "${f.name}": icon must be a Lucide icon name, for example "users"`)
    if (f.badge != null) { // the number beside the folder: {count: [...], tabs: [...], label}
      const b = f.badge, bad = (m) => new Bad(`folder "${f.name}": badge ${m}`)
      if (typeof b !== "object" || Array.isArray(b)) throw bad('must be an object like {"count":["asking"],"tabs":[],"label":"Waiting on you"}')
      if (b.count != null && b.count !== "none" && !(Array.isArray(b.count) && b.count.every(M.badgeWhat))) throw bad(`count must be "none" or a list of: ${M.BADGE_WORDS.join(", ")}, stage:<name>, tag:<name>`)
      if (Array.isArray(b.count) && b.count.includes("agent") && b.count.length > 1) throw bad('"agent" cannot be mixed with other words: use {"count":["agent"]} alone')
      if (b.tabs != null && !(Array.isArray(b.tabs) && b.tabs.every((k) => typeof k === "string"))) throw bad("tabs must be a list of tab keys")
      if (b.label != null && (typeof b.label !== "string" || [...b.label].length > 40)) throw bad("label must be text of at most 40 characters")
    }
    if (f.tabs != null && !Array.isArray(f.tabs)) throw new Bad(`folder "${f.name}": tabs must be a list`)
    if ((f.tabs || []).length > M.MAX_TABS) throw new Bad(`folder "${f.name}" has ${f.tabs.length} tabs: at most ${M.MAX_TABS}`)
    const keys = new Set()
    for (const t of f.tabs || []) {
      if (!t || typeof t !== "object" || typeof t.key !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.key)) throw new Bad(`folder "${f.name}": every tab needs a key in small letters, digits and dashes, for example "to-be-sent"`)
      if (keys.has(t.key)) throw new Bad(`folder "${f.name}": two tabs have the key "${t.key}"`); keys.add(t.key)
      if (t.icon != null && !M.iconName(t.icon)) throw new Bad(`tab "${t.key}": icon must be a Lucide icon name, for example "send"`)
      if (t.type != null && !Object.hasOwn(M.TYPES, t.type)) throw new Bad(`tab "${t.key}": type must be one of ${Object.keys(M.TYPES).join(", ")}`)
      if (t.fields != null) { // typed fields of a record: [{id, label, type, options, in, many}]
        if (!Array.isArray(t.fields) || t.fields.length > 40) throw new Bad(`tab "${t.key}": fields must be a list of at most 40 fields`)
        for (const F of t.fields) {
          if (!F || typeof F !== "object" || typeof F.id !== "string" || !/^[A-Za-z][\w-]*$/.test(F.id)) throw new Bad(`tab "${t.key}": every field needs an id in letters and digits, for example "email"`)
          if ([...LOCKED, "id", "title", "project", "folder", "tab", "list", "section", "status", "by", "tags", "dates", "amount", "files", "stage", "assignee", "parent", "related", "text", "note"].includes(F.id)) throw new Bad(`tab "${t.key}": "${F.id}" is a name the inbox uses itself. Pick another id for the field.`)
          if (F.type != null && !M.RECORD_TYPES.includes(F.type)) throw new Bad(`tab "${t.key}", field "${F.id}": type must be one of ${M.RECORD_TYPES.join(", ")}`)
          if (F.type === "select" && !(Array.isArray(F.options) && F.options.length && F.options.every((o) => typeof o === "string"))) throw new Bad(`tab "${t.key}", field "${F.id}": a select needs "options", a list of words`)
        }
      }
      if (t.reply != null) {
        const r = t.reply, bad = (m) => new Bad(`tab "${t.key}": reply ${m}`)
        if (typeof r !== "object" || Array.isArray(r)) throw bad('must be an object like {"show":true,"label":"Reply","placeholder":"Reply…"}')
        if (r.show != null && typeof r.show !== "boolean") throw bad("show must be true or false")
        if (r.label != null && (typeof r.label !== "string" || [...r.label].length > 40)) throw bad("label must be text of at most 40 characters")
        if (r.placeholder != null && (typeof r.placeholder !== "string" || [...r.placeholder].length > 120)) throw bad("placeholder must be text of at most 120 characters")
      }
      if (t.actions != null) {
        const bad = (m) => new Bad(`tab "${t.key}": actions ${m}`), ids = new Set()
        if (!Array.isArray(t.actions) || t.actions.length > 6) throw bad('must be a list of at most 6 buttons like [{"id":"sent","label":"Mark as sent","style":"primary","hint":"what should happen"}]')
        for (const a of t.actions) {
          if (!a || typeof a !== "object" || typeof a.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(a.id)) throw bad("need an id of letters, digits, - and _")
          if (ids.has(a.id)) throw bad(`has the id "${a.id}" twice`); ids.add(a.id)
          if (typeof a.label !== "string" || !a.label.trim() || [...a.label].length > 40) throw bad(`"${a.id}": label must be 1 to 40 characters`)
          if (a.style != null && !["primary", "default", "danger"].includes(a.style)) throw bad(`"${a.id}": style must be primary, default or danger`)
          if (a.hint != null && (typeof a.hint !== "string" || [...a.hint].length > 300)) throw bad(`"${a.id}": hint must be text of at most 300 characters`)
          if (a.fields != null) { // inputs the button asks for when pressed: the same fields as a form
            if (!Array.isArray(a.fields) || a.fields.length > 10) throw bad(`"${a.id}": fields must be a list of at most 10 form fields`)
            if (!a.fields.length) delete a.fields
            else try { a.fields = M.checkForm({ fields: a.fields, buttons: [{ id: "send-it", label: "Send" }] }, STATUSES).fields } catch (e) { throw bad(`"${a.id}": ${e.message}`) }
          }
        }
      }
      if (t.form != null) { try { t.form = M.checkForm(t.form, STATUSES) } catch (e) { throw new Bad(`tab "${t.key}": ${e.message}`) } }
    }
  }
  if (c.quietHours != null && !(Number.isFinite(c.quietHours) && c.quietHours >= 0)) throw new Bad("quietHours must be a number of hours (0 = never show \"No update\")")
  if (c.tags != null && (typeof c.tags !== "object" || Array.isArray(c.tags))) throw new Bad("tags must be an object: name -> {icon, color, meaning}")
  return c
}
const cfgRev = () => stamp()[0] // the version of config.json: it changes with every write, also one by hand
// PUT /api/config: "folders" is replaced as sent; a top-level setting that is left out stays as it is (null takes it away), so a caller
// that never heard of a setting cannot lose it. "rev" (from GET /api/config) is optional: with it, a set-up that changed meanwhile is refused.
function sendConfig({ rev, by, ...b }) {
  if (!Array.isArray(b.folders)) throw new Bad('"folders" is missing, so nothing was changed. This call replaces the whole folder set-up: read it (GET /api/config), change your part, and send all of it back.')
  if (rev != null && rev !== cfgRev()) throw new Bad("the set-up changed since you read it, so nothing was changed. Read it again (GET /api/config), make your change in the new version, and send that with its rev.", 409)
  const c = { ...userCfg, ...b }; delete c.by; delete c.rev
  for (const k of Object.keys(c)) if (c[k] === null) delete c[k]
  return putConfig(c)
}
function putConfig(c) {
  const run = { port: CFG.port, host: CFG.host, token: CFG.token }, file = DATA + "/config.json"
  const next = { ...checkConfig(c), ...run }
  if (fs.existsSync(file)) { fs.mkdirSync(DATA + "/backups", { recursive: true }); fs.copyFileSync(file, `${DATA}/backups/config-${now().replace(/[:.]/g, "-")}.json`) }
  fs.writeFileSync(file + ".tmp", JSON.stringify(next, null, 2)); fs.renameSync(file + ".tmp", file)
  applyCfg(next, run); seen = stamp()
  return next
}
function applyCfg(next, run) { // next: the new config.json (null: none, so the defaults); run: port, host and token stay as the server runs them
  userCfg = next
  for (const k of Object.keys(CFG)) delete CFG[k]
  Object.assign(CFG, DEFAULTS, next || {}, run); blocks(); CFG_V++
}
// A running server notices that config.json changed or vanished (npm run reset, an edit by hand): checked at the start of every request, three stat calls.
// A data file that vanishes while the server runs is a reset: resetAt makes the design page drop an older unsaved browser draft.
const FILES = ["config.json", "data.json", "design.json"]
const stamp = () => FILES.map((f) => { try { const s = fs.statSync(DATA + "/" + f); return s.mtimeMs + ":" + s.size } catch { return "" } })
let seen = stamp(), resetAt = ""
function watchFiles() {
  const now_ = stamp(); if (now_.join("|") === seen.join("|")) return
  if (seen.some((x, i) => x && !now_[i])) resetAt = now()
  if (now_[1] !== seen[1]) { CACHE = null; LOG = null; EXT++ } // data.json changed from outside (a reset, the examples, an edit by hand)
  if (now_[0] !== seen[0]) {
    const next = readJson(CFG_FILE, null)
    if (next) { try { applyCfg(checkConfig(next), { port: CFG.port, host: CFG.host, token: CFG.token }) } catch (e) { console.log("config.json is not accepted (" + e.message + "): keeping the last good config") } }
    else if (now_[0]) console.log("config.json is not valid JSON: keeping the last good config")
    else applyCfg(null, { port: CFG.port, host: CFG.host, token: CFG.token }) // config.json is gone: the defaults, an empty inbox
  }
  seen = now_
}

// ---------- prefs.json: the owner's view settings (column widths, hidden columns, sorting), kept on the server so every browser shows the same ----------
const PREFS = DATA + "/prefs.json", PREF_KEYS = ["colw", "colhide", "colsort"], PREF_MAX = 2000
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v)
function checkPref(name, k, v) {
  const bad = (why) => { throw new Bad(`prefs.${name}["${k.slice(0, 60)}"] ${why}`) }
  if (name === "colw") { if (!isObj(v) || Object.keys(v).length > 100 || Object.entries(v).some(([c, w]) => typeof w !== "number" || !(w >= 36 && w <= 4000))) bad("must be an object of column: width, a number from 36 to 4000") }
  else if (name === "colhide") { if (!Array.isArray(v) || v.length > 100 || v.some((c) => typeof c !== "string")) bad("must be a list of column names") }
  else if (!Array.isArray(v) || v.length > 100 || v.some((x) => !Array.isArray(x) || x.length !== 2 || typeof x[0] !== "string" || (x[1] !== 1 && x[1] !== -1))) bad("must be a list of [column, 1 or -1]")
}
function savePrefs(b) {
  if (!isObj(b)) throw new Bad("send an object like {\"colw\":{…}}")
  const cur = readJson(PREFS, {}), next = { ...cur }
  for (const [name, part] of Object.entries(b)) {
    if (!PREF_KEYS.includes(name)) throw new Bad(`unknown setting "${name.slice(0, 40)}": the allowed ones are ${PREF_KEYS.join(", ")}`)
    if (!isObj(part)) throw new Bad(`${name} must be an object of table key: value (null removes a key)`)
    const m = { ...(isObj(cur[name]) ? cur[name] : {}) }
    for (const [k, v] of Object.entries(part)) { if (v === null) delete m[k]; else { if (!k || k.length > 300) throw new Bad("a table key is too long"); checkPref(name, k, v); m[k] = v } }
    if (Object.keys(m).length > PREF_MAX) throw new Bad(`${name} has too many keys (at most ${PREF_MAX})`)
    next[name] = m
  }
  fs.writeFileSync(PREFS + ".tmp", JSON.stringify(next, null, 2)); fs.renameSync(PREFS + ".tmp", PREFS)
  return next
}

// ---------- the design: a draft of folders, tabs, sample items and forms the owner makes on /design ----------
// Saved in design.json; an agent reads it (GET /api/design), builds the board from it, then says so (POST /api/design/applied).
// An agent may also draft one for the owner (PUT /api/design with "by"): it is "savedBy" that agent until the owner saves it on the page.
const DESIGN = DATA + "/design.json", MAX_DESIGN_FOLDERS = 50 // the examples alone have 22
const readDesign = () => readJson(DESIGN, null)
const HIST = DATA + "/design-history", HISTORY_MAX = 30
const historyIds = () => (fs.existsSync(HIST) ? fs.readdirSync(HIST) : []).filter((f) => /^design-[\dTZ-]+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort().reverse() // newest first: the names are ISO times
function historyList() {
  return historyIds().map((id) => { const v = readJson(`${HIST}/${id}.json`, {}); return { id, savedAt: v.savedAt || "", savedBy: v.savedBy || "", folders: Array.isArray(v.folders) ? v.folders.length : 0, title: v.title || "" } })
}
function saveDesign(b) {
  if (!Array.isArray(b.folders) || b.folders.length > MAX_DESIGN_FOLDERS) throw new Bad(`folders must be a list of at most ${MAX_DESIGN_FOLDERS} folders`)
  for (const f of b.folders) {
    if (!f || typeof f !== "object" || typeof f.name !== "string" || !f.name.trim()) throw new Bad("every folder needs a name")
    if (f.tabs != null && (!Array.isArray(f.tabs) || f.tabs.length > M.MAX_TABS)) throw new Bad(`folder "${f.name}": at most ${M.MAX_TABS} tabs`)
  }
  const by = b.by == null ? "" : agentName(b.by) // the page sends no "by": the owner's own save
  const d = { ...b, state: "saved", savedAt: now(), ...(by ? { savedBy: by } : {}) }; delete d.by; delete d.appliedAt; delete d.appliedBy; delete d.appliedNote
  if (!by) delete d.savedBy
  if (fs.existsSync(DESIGN)) { // the design being replaced goes into design-history/, the newest HISTORY_MAX are kept
    fs.mkdirSync(HIST, { recursive: true })
    let t = Date.now(); while (fs.existsSync(`${HIST}/design-${new Date(t).toISOString().replace(/[:.]/g, "-")}.json`)) t++ // two saves in one millisecond still get two names
    fs.copyFileSync(DESIGN, `${HIST}/design-${new Date(t).toISOString().replace(/[:.]/g, "-")}.json`)
    for (const f of historyIds().slice(HISTORY_MAX)) fs.rmSync(`${HIST}/${f}.json`, { force: true })
  }
  fs.writeFileSync(DESIGN + ".tmp", JSON.stringify(d, null, 2)); fs.renameSync(DESIGN + ".tmp", DESIGN)
  return d
}

// ---------- GET /api/setup: what an agent checks first (version, the owner's design, anything to fix) ----------
function setup(d, host) {
  const problems = [], des = readDesign()
  for (const f of CFG.folders || []) {
    if (f.asksTab) problems.push(`folder "${f.name}" has the old key "asksTab": no tab is special any more. Remove it (an open question or form shows a mark on the item instead).`)
    for (const t of f.tabs || []) if (t.waitingOnAgents) problems.push(`tab "${t.key}" of "${f.name}" has the old key "waitingOnAgents": remove it.`)
  }
  for (const f of M.folders(CFG, d)) {
    const T = M.tabs(CFG, d, f), c = M.folderCfg(CFG, f)
    if (T.length > M.MAX_TABS) problems.push(`folder "${f}" has ${T.length} tabs: at most ${M.MAX_TABS}. Ask the owner which to merge.`)
    if (!c.icon) problems.push(`folder "${f}" has no icon: pick a fitting Lucide icon.`)
    for (const t of T) if (!(c.tabs || []).some((x) => x.key === t.key && x.icon)) problems.push(`tab "${t.label}" of "${f}" has no icon: pick a fitting Lucide icon.`)
  }
  const state = des ? des.state : "none"
  const toCreate = state === "applied" ? (des.folders || []).flatMap((f) => (Array.isArray(f.agents) ? f.agents : []).filter((a) => a && a.have === false && a.name && !(M.agentRules(d, f.name).find((x) => lc(x.agent) === lc(String(a.name))) || {}).before && !(M.agentRules(d, f.name).find((x) => lc(x.agent) === lc(String(a.name))) || {}).after).map((a) => `${a.name} (${f.name})`)) : []
  return {
    app: PKG.name || "agent-inbox", version: PKG.version || "", page: `http://${host}/`, designPage: `http://${host}/design`, dataFolder: DATA, codeFolder: CODE,
    config: userCfg ? "config.json" : "none yet (an empty inbox)",
    design: { state, ...(des ? { savedAt: des.savedAt, savedBy: des.savedBy, appliedAt: des.appliedAt, appliedBy: des.appliedBy } : {}) },
    folders: M.folders(CFG, d).map((f) => ({ name: f, icon: M.folderCfg(CFG, f).icon || "", badge: M.badge(CFG, d, f), tabs: M.tabs(CFG, d, f).map((t) => ({ key: t.key, label: t.label, icon: t.icon, form: !!t.form })), statusLines: M.statusLines(CFG, d, f).length, agents: M.agentRules(d, f) })),
    problems,
    next: state === "saved" && des.savedBy ? `${des.savedBy} drafted a design that the owner has not checked yet. Ask them to open ${"http://" + host}/design, change what they like and press Save; build it only after that.`
      : state === "saved" ? "The owner saved a design that is not built yet: build it (see \"Build the board from the owner's design\" in GET /api), then tell the owner what you made, then ask the opening question."
      : toCreate.length ? `The design names agents that do not exist yet: ${toCreate.join(", ")}. Create them: see "Connect or create the agents" in GET /api (STEP 1 of the prompt). Ask the owner in small questions, show what you write, and save each one's rules. Then ask the opening question.`
      : problems.length ? "Tell the owner about the problems above in plain words, ask how to fix each one, then fix them. Then ask the opening question."
      : !M.folders(CFG, d).length && state === "none" ? "The inbox is empty: ask whether the owner already has agents (read them and draft a design that fits) or wants to design first; see the prompt's empty-inbox step."
      : "Nothing needs attention. Show the owner a short status (folders, tabs, agents), then ask the opening question.",
  }
}

// ---------- the owner's actions (the web page) ----------
function ownerDid(it, did, extra = {}) {
  const t = now()
  Object.assign(it, { pending: true, userAt: t, userDid: did, answeredAt: t, ask: false, ...extra })
  wrote(it, OWNER); delete it.nudgedAt
  return t
}
const idsOf = (b) => (Array.isArray(b.ids) ? b.ids : [b.id]).map(String)
// Undo: what each item was before the owner's last action on it (kept in memory, the newest 500). n: the log counter at that
// moment, so an item an agent changed afterwards is not put back over the agent's work. fresh: the action made the item.
const UNDO = new Map()
function snap(d, its, fresh = false) {
  for (const it of its) { UNDO.delete(it.id); UNDO.set(it.id, { was: fresh ? "" : JSON.stringify(it), at: d.items.indexOf(it), n: d.eventN || 0, fresh }) }
  while (UNDO.size > 500) UNDO.delete(UNDO.keys().next().value)
}
// GET /api/overview: the shape of the inbox in one small answer: folders and lists (type, stages, fields, buttons), the actors
// with when each was last seen and what it is doing, the counts of the two queues, and the newest log number.
function overview(d) {
  const L = log(), seenAt = new Map(), q = M.queues(CFG, d)
  for (const e of L) seenAt.set(lc(e.by), e.at)
  return {
    title: CFG.title, n: d.eventN || 0,
    counts: { needsYou: q.you.length, withAgents: q.agents.length, unsorted: M.folders(CFG, d).includes(M.UNSORTED) ? M.tabs(CFG, d, M.UNSORTED).reduce((n, t) => n + M.rows(CFG, d, M.UNSORTED, t.key).length, 0) : 0, items: d.items.length },
    folders: M.folders(CFG, d).map((f) => ({ name: f, about: M.folderCfg(CFG, f).about || "", agents: M.agentRules(d, f).map((a) => a.agent),
      lists: M.tabs(CFG, d, f).map((t) => ({ key: t.key, label: t.label, type: t.type || (t.lines ? "log" : ""), kind: t.kind, required: t.required, stages: t.stages, buttons: t.buttons, actions: t.actions.map((a) => a.id), items: M.rows(CFG, d, f, t.key).length })) })),
    actors: [{ name: OWNER, kind: "person", waiting: q.you.length }, ...M.actors(d).map((a) => {
      const mine = d.items.filter((x) => M.claimOf(x) && sameName(x.claim.by, a))
      return { name: a, kind: "agent", lastSeen: seenAt.get(lc(a)) || null, doing: mine.map((x) => ({ item: x.id, title: x.title, note: x.claim.note || "", until: x.claim.until })), waiting: M.inbox(CFG, d, a).length, asksYou: q.you.filter((x) => sameName(x.item.by, a) || (x.item.thread || []).some((m) => m.ask && sameName(m.by, a))).length }
    })],
    listTypes: Object.keys(M.TYPES),
  }
}
const ACT = { approved: "Approved", denied: "Denied", done: "Marked as done", open: "Reopened" }
const VERB = { approved: "approved", denied: "denied", done: "ticked", open: "reopened" }

// ---------- /api help page, built from the config and the data ----------
function guide(host) {
  const B = "http://" + host, A = CFG.token ? ` -H "Authorization: Bearer $AGENT_INBOX_TOKEN"` : "", d = read()
  const F = M.folders(CFG, d)[0] || "My Folder", E = encodeURIComponent(F), JL = jobLogs(d)[0]
  const JOB = JSON.stringify({ folder: JL?.folder || "Work log", list: JL?.list || "jobs", title: "Fix the login page", proj: "website", outcome: "Running" }).replaceAll("'", "'\\''")
  const T1 = M.tabs(CFG, d, F)[0]?.key || "my-tab", RUN = M.tabs(CFG, d, F).find((t) => t.lines)?.key || "my-run-tab", max = M.maxStatus(CFG)
  const folders = M.folders(CFG, d).map((f) => {
    const c = M.folderCfg(CFG, f), lines = M.statusLines(CFG, d, f), moved = c.movedTabs && typeof c.movedTabs === "object" ? Object.keys(c.movedTabs) : []
    const tabs = M.tabs(CFG, d, f).map((t) => `  - \`${t.key}\` (${t.label}${t.lines ? ", run items" : ""})${t.kind ? ": " + t.kind : ""}${t.required.length ? ". Needs: " + t.required.map((k) => "`" + k + "`").join(", ") : ""}${t.unique ? ". One item per `" + t.unique + "`" : ""}${t.stages.length ? ". Stages: " + t.stages.join(", ") : ""}`).join("\n")
    return `- **${f}**${c.fixedTabs ? ". Only the tabs below exist here: any other tab name is refused" : ""}.\n${tabs || "  - (no tabs yet)"}` +
      `\n  - Status lines (${lines.length} of ${max}): ${lines.map((s) => "`" + s.id + "` " + s.label + " = " + s.value).join("; ") || "none yet"}` +
      (moved.length ? `\n  - Not tabs any more (a post there is refused with a message that says where it goes now): ${moved.map((k) => "`" + k + "`").join(", ")}` : "") +
      (c.oldLists && Object.keys(c.oldLists).length ? `\n  - Old list names: ${Object.entries(c.oldLists).map(([k, v]) => "`" + k + "` → `" + v + "`").join(", ")}` : "")
  }).join("\n")
  const rules = M.folders(CFG, d).map((f) => `- **${f}**: ` + (M.agentRules(d, f).map((a) => "`" + a.agent + "` before " + (a.before ? JSON.stringify(a.before) : "(none)") + ", after " + (a.after ? JSON.stringify(a.after) : "(none)")).join("; ") || "no agents yet")).join("\n")
  const sites = Object.keys(CFG.sites).map((k) => "`" + k + "`").join(", ") || "(none configured)"
  const tags = Object.keys(CFG.tags).map((t) => "`" + t + "`").join(", ") || "(none configured)"
  const skill = CFG.skill && typeof CFG.skill === "object" && CFG.skill.name ? `\n**Agents: read the skill \`${CFG.skill.name}\` first**${CFG.skill.path ? ` (\`${CFG.skill.path}\`)` : ""}. It is the one place that says how to use Admin. This page is the reference for the calls.\n` : ""
  return `# ${CFG.title}: API for AI agents
${skill}
This page is the full reference. It is built from Admin's own settings and data, so it is always right.

**What it is.** The owner reads Admin at ${B}/. The Folders list on the left lists the folders. Each folder has up to ${max} status lines on top, and tabs. Each tab lists items of ONE kind. Every item is also a conversation (its \`thread\`) between the owner and the agents. The owner answers, adds quick notes and moves things on the page; you do everything through this API: plain JSON in, JSON out, at \`${B}\`. **Send your agent name in the header \`X-Agent\` on every call.**
${CFG.token ? "\n**Auth.** Admin needs a token: send the header `Authorization: Bearer <token>` on every call. The token gives full rights, so keep it secret.\n" : ""}
**Every item has three things:** a folder, a list, and the name of the agent that made it. \`folder\` and \`list\` are also called \`project\` and \`tab\`: every call takes both words. \`"by":"my-agent"\` in the body does the same as the \`X-Agent\` header. \`"${OWNER}"\` is reserved for the owner and is refused.

**What the owner sees first.** In every tab: pinned items, then items with an open question, then the tab's own order (stage, nearest due date, newest change). An item with a message from you that they have not opened has a small dot.

**Folders and tabs.** A folder or a tab appears by itself the first time an item is posted to it, unless the folder says "only the tabs below exist". Use the exact names below (capital letters do not matter).

## The calls in short
The same with more examples is in API.md.
- **The map:** \`curl -s${A} ${B}/api/schema\` returns every folder and list, what each holds, its typed fields and stages, the owner's buttons, the agents' names, and a "to do X, call Y" list. Read it first: it says where things live.
- **What waits for you:** \`curl -s${A} "${B}/api/inbox?for=my-agent"\` (mentions, hand-offs, what the owner wrote on your items, items assigned to you). The whole picture: \`GET /api/overview\`.
- **Find anything:** \`curl -s${A} "${B}/api/items?folder=${E}&list=${T1}&stage=<stage>&<any field>=<value>&q=<words>&sort=-<field>&after=0&limit=50"\`. Any field is a filter; a value may start with \`>\` or \`<\`; \`linked=<id>\` gives what is tied to an item. With \`after\` the answer is \`{total, items, next}\`; there is no cap.
- **One item in full:** \`GET /api/items/<id>\` has its fields, \`thread\`, \`linked\` (what it points at and what points at it) and \`activity\` (who changed what, when).
- **Add or update:** \`POST /api/items\` (below). **Change a few things:** \`PATCH /api/items/<id>\` with only what changes (\`stage\`, \`assignee\`, any field, \`folder\` and \`list\` to move it). Send \`"rev"\` (from the item) to be refused with 409 if someone changed it meanwhile.
- **Write on it:** \`POST /api/items/<id>/messages\` with \`text\` and, when it helps, \`"kind"\`: \`note\`, \`did\` (a step you took), \`result\`, \`error\`; \`"to":"other-agent"\` or \`@other-agent\` in the text hands it over (it shows in their \`/api/inbox\`); \`"ask":true\` asks the owner.
- **Take it first:** \`POST /api/items/<id>/claim\` (yours for 30 minutes; \`"minutes"\` up to 240; another agent's change gets 409, messages are always allowed), \`POST /api/items/<id>/release\` when done. \`POST /api/claim-next {"folder","list"}\` takes the next free one.
- **What changed:** \`GET /api/changes?since=<n>\` (also \`folder=\`, \`item=\`, \`by=\`, \`did=\`): the log of every change, with who and when. Keep the \`n\` it returns for next time.
- **Records (a CRM, or any other kind):** a list with \`fields\` holds records. Field types: ${M.RECORD_TYPES.join(", ")}. Send a field as a plain key (\`"email":"ana@acme.com"\`, \`"value":12000\`); a \`link\` takes the other item's id or exact title. A wrong value is refused in plain words. Tie any item to others with \`"related":["<id>"]\`; a step of a goal sends \`"parent":"<goal id>"\`.
- **A new list or folder:** post the first item with \`"newList":true\` (and \`"newFolder":true\`) and \`"listType"\`: ${Object.keys(M.TYPES).join(", ")}. It is written in the log.
- **A loose thought:** \`POST /api/capture {"text":"…"}\` puts one line in Unsorted for the owner to sort.

## Do this every run
For every job, also a one-minute one: START (steps 1 to 4) before you make or change anything, the work (5 to 7), END (8 to 10), also when it failed, was stopped or waits for the owner.
1. **Read the map** (\`GET /api/schema\`) and use its names. \`you\` says what is left from before; the list with \`"jobLog": true\` is where you log jobs.
2. **Read your own rules:** \`curl -s${A} "${B}/api/agents/${E}/my-agent"\` returns \`before\` and \`after\` (free text, empty when none). Do what \`before\` says before your work and what \`after\` says when you are done.
3. **See what waits for you:** \`curl -s${A} "${B}/api/inbox?for=my-agent"\`. If you look after a whole folder, also \`curl -s${A} "${B}/api/pending?folder=${E}"\`: every item where the owner wrote, pressed a button or ignored it and no agent has handled it yet, and their edits of status lines. Read the whole \`thread\`: the owner's messages have \`"by":"${OWNER}"\`, the newest is last. Each entry of \`/api/inbox\` says in \`do\` what to do. **Close your own leftovers first:** open the log and the files its \`notes\` name; a row of a job that ended gets its true outcome; you looked and nobody can tell: \`Stopped\` and \`Unknown: no record of how it ended\`; it may still be running: leave it. **You started a helper and it ended, failed or was stopped: close its row now,** before new work (\`GET /api/items?by=<helper>&outcome=Running\` finds it).
4. **Add a new row for this job.** ${JL ? `Your job log is folder "${JL.folder}", list "${JL.list}"` : `There is no job log yet, so add \`"newFolder":true,"newList":true,"listType":"jobs"\` to this call once`}: \`curl -s${A} -H "X-Agent: my-agent" -X POST ${B}/api/items -d '${JOB}'\`. Send no \`id\`: the answer has it. Copy it for the calls below, typed in full. Never use a finished row again.
5. **Claim the item** (\`POST /api/items/<id>/claim\`), then do the work.
6. **Write the result on the item, then release it** (\`POST /api/items/<id>/release\`). Only a message marks what the owner wrote as handled; a \`PATCH\` does not:
   - **Done, or done what you can:** \`curl -s${A} -H "X-Agent: my-agent" -X POST ${B}/api/items/<id>/messages -d '{"kind":"result","text":"What I did, in one or two sentences","status":"done"}'\`. Leave out \`status\` unless the item is finished. **If the owner did what was asked (signed in, paid, decided), close it with \`"status":"done"\`.** If you could not do it, say why.
   - **You need something first:** the same call with \`"ask":true\` and \`text\` = one clear question. Ask on the SAME item. The item stays in its list and shows an "Asks you" mark and your question until they answer. A later message without \`"ask":true\` takes the question back.
   - Item marked \`"ignored":true\`: stop all work on it and reply once that you stopped. Never bring it up again.
7. **The owner answers in the chat:** write it on the item at once (a message without \`"ask"\`); that clears the question. Then look for other rows of yours that wait for the same thing, do the same there, and change their \`notes\` that say "Waiting for". **A long job:** send \`PATCH /api/items/<row id>\` with \`{}\` every hour. After ${M.quietHours(CFG)} hours without a sign of life a row shows "No update" (\`quietHours\` in the set-up; 0 = never).
8. **Finish the row:** the same id with \`result\` and \`outcome\` \`Done\`, \`Partly\`, \`Failed\` or \`Stopped\` (only these words; detail goes in \`notes\`), never with \`status\`. The inbox fills in \`finished\` and \`took\`. **You wait for the owner:** \`Partly\`, \`notes\` starts with "Waiting for the owner:", and also ask on the row with \`"ask":true\`; without it they do not see it. A \`WARNING\` in the answer says what is still open. Finishing does not clear a question: do step 3 again and clear the settled ones as in step 7.
9. **Read the row back** (\`GET /api/items/<row id>\`): not \`Running\`, and \`result\` is there.
10. **Only now say "done",** with the row's id in your report. You started helpers? Each logs its own row. You told one not to log: then you log its work. Never write job notes into an instruction file.

**In a chat with the owner about the inbox itself** (set up, change, connect agents), start with \`curl -s${A} ${B}/api/setup\`: it says which version runs, whether the owner saved a design on ${B}/design that is not built yet, and what needs fixing. Its \`next\` field says what to do first. Skip it in an unattended run.

## The one call: add or update an item
\`\`\`
curl -s${A} -X POST ${B}/api/items -d '{
  "id": "my-agent-launch-date",
  "project": "${F}", "tab": "${T1}", "by": "my-agent",
  "title": "Pick a launch date",
  "sub": "The app is ready once you choose",
  "text": "What happened, why it matters, and what you need from the owner."}'
\`\`\`
- Same \`id\` again = update that item (never a duplicate). A new \`text\` is added to its thread as your next message, so send \`text\` again only when there is real news.
- No \`id\` = a new item; the answer gives you its id.
- **One kind of thing per tab.** A tab may say what it holds and which fields every item needs (see "Admin now"). A post that lacks one is refused with a message that names it, for example \`"where" is missing.\`

**Fields** (\`project\`, \`tab\`, \`title\` and \`by\` are always needed; a tab may need more):
- \`title\`: about 60 characters. \`sub\`: one short summary. Every item is ONE line in a table, so the title must say the thing itself.
- \`text\`: your message. Lines starting with "- " show as bullets; a line that is only "What", "Why it matters", "What you need to do", "Details", "Links" or "Files" shows as a heading.
- \`status\`: one of \`${STATUSES.join("`, `")}\`. \`active\` = live and in use.
- \`stage\`: a short label for a plan, one of the tab's stages. \`stageWhy\`: one short reason.
- \`dates\`: due dates shown on the item, nearest first: \`[{"date":"2027-01-11","label":"closes"}]\`.
- \`amount\`: real money only, as numbers: \`{"earned":120,"spent":5,"currency":"USD"}\` (either part may be left out). Leave it out if you are not sure of the number.
- \`where\`: where the thing lives, in a few words. \`link\`: one main link. \`files\`: full file paths, \`["/full/path"]\`. \`links\`: one link per site, \`[{"site":"Instagram","url":"https://…","state":"live"}]\` (at most 12; \`state\` is \`live\` or \`scheduled\`); it replaces the whole list, so send every site.
- \`tags\`: names from the list below (the owner sees each as a small icon). At most ${M.maxIcons(CFG)} tags per item: a longer list is refused with "at most ${M.maxIcons(CFG)} tags per item", and the same tag twice counts once. One to three is usual. \`site\`: a logo from the list below. \`right\`: a very short label (a price, a category).
- \`next\` (optional): the ONE thing the owner must do, one line, 10 words at most ("Sign in to Apify"). Their row shows it as "Next: …". Without it the row shows the first numbered step under "What you need to do" in your newest message, then \`sub\`. Send \`""\` to clear it.
- \`choices\` (optional, with a question): ready answers, 1 to 5 short texts, for example \`["Yes","No","Skip"]\`. They show as buttons above their Reply box; one click sends that text as their answer. Use them only for a real multiple-choice question; otherwise leave them out. Send them with \`"ask":true\` on \`POST /api/items/<id>/messages\`, or with \`text\` on \`POST /api/items\`.
- \`agent\`, \`lastRun\`, \`lastResult\`: an agent's own item. \`agent\` = its name, \`sub\` = what it does in one line, \`lastRun\` = a date and time (\`2026-12-03T19:20:00+04:00\`), \`lastResult\` = \`worked\` or \`failed: why\`. The folder's "Last run: …" in the left list uses the newest \`lastRun\` of the folder's agent items (\`lastResult\` with fail, stop, error or block in it shows as failed); with no agent items it uses the newest run item. In a tab that holds one item per agent, a post that names an agent that already has an item updates that item.

## Forms: ask the owner for anything
Put a \`form\` on any message (with \`text\` on \`POST /api/items\` or \`POST /api/items/<id>/messages\`) or on a status line (\`PUT /api/status\`). The owner sees the fields and buttons under the message; the item gets the "Asks you" mark until they press a button. Their answer comes back in \`/api/pending\` as their message: \`text\` in plain words, and \`answer: {button, values}\` with the exact values.
\`\`\`
curl -s${A} -X POST ${B}/api/items/<id>/messages -d '{"by":"my-agent","text":"Here is the message I drafted. Change it if you like, then pick how to send it.","form":{
  "fields":[
    {"id":"msg","type":"textarea","label":"Message","value":"Hi Sam, long time!","required":true},
    {"id":"via","type":"radio","label":"Send via","options":["LinkedIn","WhatsApp","Email"]},
    {"id":"topics","type":"multi","label":"Mention","options":["New job","Meetup"]},
    {"id":"when","type":"date","label":"Follow up on"}],
  "buttons":[
    {"id":"send","label":"Confirm & send","style":"primary","move":"sent"},
    {"id":"skip","label":"Skip","style":"danger","confirm":"Skip this person?","skipFields":true,"status":"done"}]}}'
\`\`\`
- **Field types:** \`${M.FIELD_TYPES.join("`, `")}\`. \`radio\` and \`select\` pick one, \`multi\` picks several (all three need \`options\`), \`toggle\` is yes/no, \`rating\` is 1 to \`max\` (default 5), \`range\` and \`number\` take \`min\`, \`max\`, \`step\`, \`info\` is read-only \`text\` inside the form. Every field: \`id\`, \`type\`, \`label\`; optional \`required\`, \`value\` (filled in already), \`placeholder\`, \`help\`. At most 20 fields.
- **Buttons** (1 to 6): \`id\`, \`label\`; optional \`style\` (\`primary\`, \`default\`, \`danger\`), \`confirm\` (asks "are you sure" first), \`skipFields\` (sends without the fields, for Skip or Not now), \`move\` (a tab key: the item moves there at once; a stage that tab does not have becomes its first stage), \`status\` (one of \`${STATUSES.join("`, `")}\`: set at once). A form with no fields and one primary button gets that button right in its row.
- Only the newest form can be answered; once answered it locks and shows what they chose. To ask again, send a new form.
- A tab can give every item the same form: config.json tab \`"form"\`. It shows whenever no message form is open.
- On a status line: \`"form"\` in \`PUT /api/status\` (\`null\` takes it away). The answer shows in \`/api/pending\` with \`"kind":"status"\` and \`answer\`; reply with \`POST /api/status/<id>/reply\` as for an edit.

## Buttons in the open item
A tab can have the owner's own buttons (\`actions\` in config.json: \`id\`, \`label\`, \`style\`, \`hint\`; at most 6). When they press one, it comes in \`/api/pending\` as their message: \`text\` is the label plus whatever they typed, and \`action\` is the button's \`id\`. A button with \`fields\` (up to 10, the same fields as a form: text, radio, select, toggle and the rest) first asks the owner for those inputs; the message then also has \`values\` ({fieldId: value}) and \`text\` lists them as "Field: value" lines. Read the button's \`hint\` in \`GET /api/config\` and the owner's notes, then do it: move the item, close it, or reply.

## Status lines: at most ${max} per folder
A status line is one short line on top of the folder, on every tab: a label and a value ("Money: AED 0 earned · AED 0 spent"). The owner clicks it to read its \`detail\`. Use them for the few facts they want to see at a glance. They are not items: they have no thread and they cannot reply there.
\`\`\`
curl -s${A} -X PUT ${B}/api/status -d '{"project":"${F}","id":"money","label":"Money","value":"AED 0 earned · AED 0 spent","by":"my-agent"}'
\`\`\`
- \`PUT /api/status\` adds the line, or updates the one with that \`id\`. On an update, send only what changed.
- Fields: \`id\` (small letters, digits, dashes), \`label\` (one line, at most 120 characters), \`value\` (one line, at most 300), \`tone\` (\`${M.TONES.join("`, `")}\`; leave it \`muted\` unless they must look), \`icon\` (a Lucide name), \`date\` (\`2026-12-31\`: the line then shows a live "N days left", and turns orange in the last 7 days), \`detail\` (longer text shown on click, at most 4000), \`by\`. Send \`""\` to empty \`icon\`, \`date\` or \`detail\`.
- A folder holds at most ${max}. One more is refused: \`at most ${max} status lines per folder (it has ${max}: a, b, c). Update one of them or delete one first.\` So update a line that is there; do not add one for every fact.
- \`GET /api/status?folder=${E}\` lists them, each with \`daysLeft\` when it has a date.
- **The owner edited a line** (it shows in \`/api/pending\` with \`"kind":"status"\` and \`changed: {from, to}\`; every line keeps its old versions in \`history\`): decide whether your own instructions need changing, then answer: \`curl -s${A} -X POST ${B}/api/status/<id>/reply -d '{"project":"${F}","by":"my-agent","text":"What I changed, or that nothing needed changing"}'\`. Until you do, your PUT or DELETE of that line is refused.
- \`DELETE /api/status?folder=${E}&id=<id>&by=my-agent\` removes a line. Only the agent that made it may (the owner can remove any on the page).

## A run = one item
Post what you did in a run to the tab marked "run items" below. Every post there is one line on the run's item, not a new item:
\`\`\`
curl -s${A} -X POST ${B}/api/items -d '{"project":"${F}","tab":"${RUN}","by":"my-agent","text":"Posted the film to 6 sites; 1 failed\\n- one fact per line"}'
\`\`\`
The first line of \`text\` is the short line the owner sees on the item. Posts within ${RUN_HOURS} hours of a run's first line join the same item; later ones start a new item. To choose the item yourself, send the same \`"id"\` from every agent of the run. ONE short line per agent per run, and only when you really ran: no daily "nothing new" lines.

## Other calls
| Call | What it does |
|---|---|
| \`GET /api/inbox?for=\` | What waits for one agent, oldest first |
| \`GET /api/pending?folder=\` | Items where the owner wrote or decided something nobody handled yet, oldest first |
| \`GET /api/items?folder=&tab=&state=&q=&limit=\` | List items (default \`state=all\`, no limit; \`q\` searches titles, messages and fields). Merged items are left out |
| \`GET /api/items/<id>\` | One item with all its messages |
| \`POST /api/items/<id>/messages\` | Reply (\`text\`, optional \`status\`) or ask (\`"ask":true\` + \`text\`, optional \`choices\`) |
| \`PATCH /api/items/<id>\` | Change fields without adding a message (also \`tab\` and \`project\` to move it; the item must fit the tab it lands in, and without a \`stage\` a stage that tab does not have becomes its first stage) |
| \`GET /api/counts?folder=\` | The number each tab shows on the page |
| \`PUT /api/badge\` | Set the number beside your folder when its badge is \`{"count":["agent"]}\` (see "The number beside a folder") |
| \`GET /api/status?folder=\` / \`PUT /api/status\` / \`DELETE /api/status?folder=&id=&by=\` | The folder's status lines (see above) |
| \`GET /api/agents?folder=\` / \`GET /api/agents/<folder>/<agent>\` / \`PUT /api/agents/<folder>/<agent>\` | The agents of a folder and their rules (\`before\`, \`after\`; see below) |
| \`GET /api/config\` | Folders (with their "about" text), tab settings (kind, required fields, columns), tags (icon, colour and meaning) and sites |
| \`PUT /api/config\` | Write config.json: all \`folders\` (other settings you leave out stay; \`null\` takes one away). Send the \`rev\` from \`GET /api/config\` and a set-up that changed meanwhile is refused; see "Build the board from the owner's design" |
| \`GET /api/setup\` / \`GET /api/design\` / \`POST /api/design/applied\` | What to check first; the owner's design; say it is built |
| \`GET /api/prompt\` | The one prompt the owner gives an agent (setup, updates, changes, everyday work) |

**\`state\` values:** \`pending\` (the owner wrote, nobody handled it yet), \`asking\` (an open question for the owner), \`quiet\` (unfinished and no update), \`shown\` / \`hidden\` (on the page, or in the "Hidden" group), \`unread\` (has a reply they have not read), \`closed\` (\`done\`, \`approved\` or \`denied\`), \`ignored\`, \`archived\`, \`all\`.

### Flags the owner sets (read them, never change them)
- \`ignored\`: never bring this up again. Before adding an item, check \`GET /api/items?state=ignored\` so you do not raise it again under a new id.
- \`snoozeUntil\`: hidden until that time; do not nag before then. \`archived\`: filed away. \`pinned\`: important to them.
- \`duplicate_of\`: merged into another item. Write to that one instead.

## Agent rules: before and after
Each agent of a folder can have two free-text rules: \`before\` (what it does before its work) and \`after\` (what it does when it is done). They are kept in Admin, so an agent reads its own at the start of a run (step 2). To change them: \`curl -s${A} -X PUT ${B}/api/agents/${E}/my-agent -d '{"before":"Read the inbox first","after":"Post one run line"}'\`. Send only the one you change; \`""\` empties it; at most ${RULE_MAX} characters each. The folder's info panel shows them read-only.
${rules}

## The number beside a folder
Each folder in the left list shows one number, chosen by the owner. In config.json a folder may have \`"badge":{"count":["asking"],"tabs":[],"label":"Waiting on you"}\`. \`count\` is a list of conditions, OR-ed: \`asking\` (an open question or form for the owner), \`unread\`, \`pending\` (waiting on the agents), \`open\` (not closed), \`all\`, \`due-soon\` (a date in the next 7 days), \`stage:<name>\`, \`tag:<name>\`. \`tabs\` (optional) counts only those tab keys. \`"count":[]\` or \`"none"\` shows no number. Without a \`badge\` the number is \`["asking"]\`. Hidden and merged items never count. \`GET /api/counts?folder=\` returns the number as \`badge: {n, label}\`.

**A number no built-in word fits** (anything the owner can describe, like "replies I still have to write"): use \`"badge":{"count":["agent"],"label":"Replies to write"}\` (\`agent\` cannot be mixed with other words). Then the number is the one the folder's agent sets, on every run, and it stays until it sets another: \`curl -s${A} -X PUT ${B}/api/badge -d '{"project":"${F}","n":7,"by":"my-agent"}'\`. \`n\` is a whole number from 0 to 99999, the folder must exist, and \`by\` is your agent name. Without one it is 0.

## Draft a design for the owner
When the owner describes the board they want in words, draw it for them: \`curl -s${A} -X PUT ${B}/api/design -d '<the design>'\` with your \`by\`. The owner can load any of the last ${HISTORY_MAX} saved versions back on the design page (\`GET /api/design/history\`), so a draft never destroys a good design. Their design page then shows it with "<you> drafted this design"; they check it, change what they like and press Save. Build it only after that (\`GET /api/setup\` says when). Start from \`GET /api/design\` if there is one, and keep what they made. The shape (everything but \`folders[].name\` is optional):
\`\`\`
{"by":"my-agent","title":"My Inbox","notes":"anything else, in the owner's words",
 "folders":[{"name":"Reconnect","icon":"users","color":"#ef4444","how":"what the AI does in this folder, in the owner's words",
  "badge":{"what":"People waiting for my reply"},
  "agents":[{"name":"reconnect-agent","have":true,"where":"~/.claude/skills/reconnect"},{"name":"follow-up-agent","have":false}],
  "status":[{"label":"Sent this week","value":"3 of 20"}],
  "tabs":[{"label":"To be sent","icon":"send","stages":["Found","Drafted"],
    "reply":{"show":true,"label":"Reply","placeholder":"Reply…"},
    "actions":[{"label":"Mark as sent","style":"primary","hint":"move it to Sent and wait for their reply"},{"label":"Reschedule","hint":"set the new date","fields":[{"id":"date","type":"date","label":"New date","required":true}]}],
    "columns":["tags","title","sub","stage","age",{"label":"LinkedIn"}],
    "form":{"fields":[{"type":"textarea","label":"Message to send","required":true},{"type":"radio","label":"Send via","options":["LinkedIn","Email"]}],
            "buttons":[{"label":"Mark as sent","style":"primary","then":"move:Sent"},{"label":"Skip","style":"danger","then":"done","confirm":true,"skipFields":true}]},
    "samples":[{"title":"Sam Lee","note":"Worked together in 2021","stage":"Found","text":"the agent's message","fields":{"linkedin":"linkedin.com/in/sam"}}]}]}]}
\`\`\`
\`badge\` (optional) is the number beside the folder, in the owner's own words: \`{"what":"People waiting for my reply"}\`. Empty or left out means no number. You turn the words into a real rule when you build (see below). Built-in columns: \`tags\`, \`title\`, \`sub\` (Note), \`stage\`, \`due\`, \`age\`, \`date\`, \`where\`, \`amount\`; any \`{"label":"…"}\` is a column of the owner's own (its value on an item is the field named like the label, small letters and dashes). A button's \`then\`: \`""\` (the agent reads the answer), \`"done"\`, or \`"move:<tab label>"\`. Leave \`icon\` and \`color\` empty where the owner said nothing: the page shows "AI" there, and you pick them when you build it. At most ${M.MAX_TABS} tabs per folder, ${max} status lines.

## Build the board from the owner's design
The owner draws the board they want on ${B}/design (or checks the one you drafted): folders, tabs (at most ${M.MAX_TABS} per folder), columns (also their own), stages, the form of each tab, status lines, sample items, and per folder a free-text \`how\`: what the AI should do there. When \`GET /api/setup\` says \`design.state\` is \`saved\`:
1. \`curl -s${A} ${B}/api/design\` and read all of it, each folder's \`how\` and the \`notes\` most of all.
2. **Icons and colours:** use the ones the owner picked. Where an icon is empty, pick a fitting Lucide icon name (lucide.dev/icons: small letters and dashes, e.g. \`users\`, \`send\`, \`circle-check\`); check the name exists. Where a colour is empty, pick one (folders: a calm hex colour; tabs: grey \`#a1a1aa\` unless it marks something good or urgent).
3. Write config.json with \`curl -s${A} -X PUT ${B}/api/config -d '<the whole config>'\`: \`title\`, \`folders\` (each \`{name, icon, color, about, badge, tabs:[{key, label, icon, color, about, columns, stages, form, reply, actions}]}\`), \`tags\`. Start from \`GET /api/config\`, keep what the design does not change, and send its \`rev\` along. \`reply\` (\`{show,label,placeholder}\`) and \`actions\` (the owner's own buttons, \`[{id,label,style,hint,fields}]\`: give each an \`id\` made from its label; a button with \`fields\` asks the owner for those inputs when pressed, and each field needs an \`id\` made from its label too) are copied from the design onto the tab as they are. Tab keys are small letters and dashes made from the label. A column of the owner's own is \`{key, label}\` in the tab's \`columns\`. Write each folder's \`about\` (one line for the owner) from its \`how\`. **The number beside each folder:** the design's \`badge.what\` is the owner's words. Turn them into the config \`badge\` (see "The number beside a folder"): pick built-in words when they fit (\`asking\` for things waiting on the owner, \`unread\`, \`pending\`, \`open\`, \`all\`, \`due-soon\`, \`stage:<name>\`, \`tag:<name>\`), with \`tabs\` (tab keys) if the words name tabs. If none fits, use \`{"count":["agent"]}\` and add to that folder's agent rules (step 5): "after every run, \`PUT /api/badge\` with the number". Set \`label\` to the owner's words, shortened to at most 40 characters. An empty \`what\` means \`"count":"none"\`. The old file is backed up; port, host and token stay as they are. A mistake is refused with what is wrong.
4. Add each sample item with \`POST /api/items\` (its \`text\` as the message, \`note\` as \`sub\`, and its \`fields\` as item fields under the same keys), and each status line with \`PUT /api/status\`.
5. Turn each folder's \`how\` (and the \`notes\`) into rules: \`PUT /api/agents/<folder>/<agent>\` with \`before\` / \`after\` for the agent that will do that work (ask the owner which agent if it is not clear).
6. Connect or create the agents (next section).
7. \`curl -s${A} -X POST ${B}/api/design/applied -d '{"by":"my-agent","note":"what you made, in two or three lines"}'\`, then tell the owner what you made and ask what to change.

## Connect or create the agents
The design may name agents per folder (\`agents: [{name, have, where}]\`), and \`GET /api/setup\` knows the agents that already posted. After building, or when the owner asks to connect agents:
1. For each folder, list those agents. Ask the owner once, in small questions: do you already have an agent for this? Where does it live? Or should I create one?
2. **Existing agent:** read its instructions (file, skill or script; ask if unknown). Add: the inbox address; its folder and its own name; to read its rules (\`GET /api/agents/<folder>/<name>\`) at the start of every run; the steps under "Do this every run"; to post to the folder's tabs with the forms and actions the design defines; to read this page for details. Keep everything else it does. Show the owner the diff and ask before saving.
3. **New agent:** ask the form they prefer (a skill of their agent tool, a script, a scheduled task) and how it should run (by hand, or on a schedule). Write its instructions from the folder's \`how\`, the tabs, forms, actions and sample items, plus the same inbox steps. Show it, ask, then save it.
4. Either way, save the folder's \`how\` as its rules with \`PUT /api/agents/<folder>/<name>\`, run it once if the owner agrees, and check that the items show up.

## Start from existing agents
For an empty inbox (no folders, no design) when the owner already has agents: (1) ask once where they live; (2) read each one's instructions and what it produces; (3) draft a design that fits with \`PUT /api/design\` and your \`by\` (one folder per area of work, tabs for the stages, a form or buttons where the owner must decide, a sample item or two from what the agent really outputs, and per folder a \`how\` in the owner's words: summarise and ask); ask the owner to check it at ${B}/design and press Save; (4) build it, then connect those same agents as above. The order is always design, then build, then agents.

## Admin now
${folders || "(no folders yet: the first posted item makes one)"}

Tags: ${tags}
Sites (field \`site\`): ${sites}

## Keep Admin calm
Add only what the owner must act on or will look up later. Group small things into one item and add later news to the same item. At most one short run line per agent per run.

## Rules
1. Plain words and short sentences. Keep every number, link and full file path.
2. Never edit or delete the owner's messages. Never call \`/api/msg\`, \`/api/answer\`, \`/api/form\`, \`/api/action\`, \`/api/read\`, \`/api/delete\`, \`/api/remove\`, \`/api/flag\`, \`/api/merge\`, \`/api/import\`, \`/api/status/edit\`, \`/api/status/delete\`, \`/api/status/form\`, \`/api/edit\`, \`/api/undo\`, \`/api/nudge\`, \`/api/prefs\`: they are the owner's. (\`PUT /api/design\` is yours only to draft a design, with your \`by\`.)
3. Errors return \`{"error": "..."}\` with a 4xx code that says what is wrong. Read it, fix the call, try again.${CFG.blockedLinkPatterns.length ? `\n4. Some links are refused. A \`link\` that matches is rejected, and the same links inside a message are replaced with a note: ${CFG.blockedLinkNote}` : ""}

## Older routes (they still work)
- \`GET /api/todo?project=\` = \`/api/pending\`. \`POST /api/item\` = \`POST /api/items\`, with \`list\` in place of \`tab\` and \`note\` in place of \`text\`. The same rules apply: one kind of thing per tab, required fields, and a tab the folder gave up is refused.
- \`POST /api/handled {id, by, reply, status}\` = a reply. \`POST /api/ask {id, by, question}\` = a question.
- \`POST /api/log {project, by, title, text}\` adds one line to the folder's current run item. \`GET /api/log?folder=\` reads the run lines.
- \`GET /api/data\` returns everything; each item also has the old \`list\` and \`note\` fields, \`log\` holds the run lines, \`status\` the status lines and \`agents\` the agents' rules.
- \`/api/threads...\` is the same as \`/api/items...\`.
Use the calls at the top for anything new.
`
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  try { // everything is inside: an odd address (GET //) must get an error answer, not stop the server
    const u = new URL(req.url, "http://x"), url = u.pathname, q = u.searchParams, verb = req.method
    watchFiles(); EVQ.length = 0
    res.gz = /\bgzip\b/.test(req.headers["accept-encoding"] || "")
    // who is calling: "by" in the body, or the X-Agent header (names are self-declared; the page sends neither and is the owner)
    const body = async () => { const b = await readBody(req), h = req.headers["x-agent"]; if (b.by == null && typeof h === "string" && h.trim()) b.by = h.trim(); return b }
    const seg = url.split("/").filter(Boolean) // ["api","items",id,"messages"]
    const is = (m, p) => verb === m && url === p
    if (CFG.token) { // optional: one shared token for agents (header) and the web page (cookie, set by opening /?token=...)
      const cookie = (req.headers.cookie || "").match(/(?:^|; )board_token=([^;]+)/)?.[1]
      if (q.get("token") === CFG.token) return send(res, 302, "", "text/plain", { location: "/", "set-cookie": `board_token=${CFG.token}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict` })
      if (req.headers.authorization !== "Bearer " + CFG.token && cookie !== CFG.token) return send(res, 401, { error: "token required: send Authorization: Bearer <token>, or open /?token=<token> once in a browser" })
    }
    const origin = req.headers.origin
    if (verb !== "GET" && origin && (origin === "null" || new URL(origin).host !== req.headers.host)) return send(res, 403, { error: "writes from other websites are refused" })
    if (is("GET", "/")) return send(res, 200, fs.readFileSync(CODE + "/index.html", "utf8"), "text/html")
    if (is("GET", "/design")) return send(res, 200, fs.readFileSync(CODE + "/design.html", "utf8"), "text/html")
    // ----- setup: the one prompt, what to check first, the owner's design, config.json -----
    if (is("GET", "/api/prompt")) { // the text between the --- lines of AGENT-PROMPT.md, with this inbox's own address
      const p = fs.readFileSync(CODE + "/AGENT-PROMPT.md", "utf8").split(/^---$/m)
      return send(res, 200, (p.length >= 3 ? p[1] : p.join("")).trim().replaceAll("localhost:4880", req.headers.host || "localhost:" + CFG.port) + "\n", "text/markdown")
    }
    if (is("GET", "/api/setup")) return send(res, 200, setup(read(), req.headers.host || "localhost:" + CFG.port))
    if (is("GET", "/api/prefs")) return send(res, 200, readJson(PREFS, {}))
    if (is("PUT", "/api/prefs")) return send(res, 200, savePrefs(await body()))
    if (is("GET", "/api/design")) return send(res, 200, readDesign() || { state: "none", folders: [], ...(resetAt ? { resetAt } : {}) })
    if (is("GET", "/api/design/history")) return send(res, 200, historyList())
    if (verb === "GET" && seg[0] === "api" && seg[1] === "design" && seg[2] === "history" && seg[3] && !seg[4]) {
      const id = decodeURIComponent(seg[3])
      if (!historyIds().includes(id)) throw new Bad("no such design version: " + id, 404)
      return send(res, 200, readJson(`${HIST}/${id}.json`, {}))
    }
    if (is("PUT", "/api/design") || is("POST", "/api/design")) { const b = await body(); return send(res, 200, saveDesign(b)) }
    if (is("POST", "/api/design/applied")) {
      const b = await body(), des = readDesign(), by = agentName(b.by)
      if (!des) throw new Bad("there is no saved design", 404)
      Object.assign(des, { state: "applied", appliedAt: now(), appliedBy: by, ...(typeof b.note === "string" && b.note.trim() ? { appliedNote: clean(b.note.trim()).slice(0, 4000) } : {}) })
      fs.writeFileSync(DESIGN + ".tmp", JSON.stringify(des, null, 2)); fs.renameSync(DESIGN + ".tmp", DESIGN); return send(res, 200, des)
    }
    if (is("PUT", "/api/config")) { const b = await body(), c = sendConfig(b); return send(res, 200, { ok: true, rev: cfgRev(), config: c }) }
    if (is("GET", "/model.mjs")) return send(res, 200, fs.readFileSync(CODE + "/model.mjs", "utf8"), "text/javascript")
    if (is("GET", "/api") || is("GET", "/api/") || is("GET", "/api/guide")) return send(res, 200, guide(req.headers.host || "localhost:" + CFG.port), "text/markdown")
    if (is("GET", "/api/config")) return send(res, 200, { title: CFG.title, folders: CFG.folders, tags: CFG.tags, marks: CFG.marks, states: CFG.states, sites: CFG.sites, maxIcons: M.maxIcons(CFG), maxStatusLines: M.maxStatus(CFG), quietHours: M.quietHours(CFG),
      ...Object.fromEntries(["strictNames", "skill", "blockedLinkPatterns", "blockedLinkNote"].filter((k) => userCfg?.[k] != null).map((k) => [k, userCfg[k]])), rev: cfgRev() })
    if (is("GET", "/api/version")) return send(res, 200, { v: fs.statSync(CODE + "/index.html").mtimeMs + fs.statSync(CODE + "/model.mjs").mtimeMs + BOOT + CFG_V, app: PKG.version || "" }) // the page reloads itself when the code or the settings change
    if (is("GET", "/api/data")) { const d = read(); return send(res, 200, { ...d, eventN: d.eventN || 0, ext: EXT, items: d.items.map(withNote), log: logOf(d) }) }
    if (is("GET", "/api/todo") || is("GET", "/api/pending")) { const d = read(), f = q.get("folder") || q.get("project"); const F = f && canonFolder(d, f); return send(res, 200, [...pending(d, F).map(withNote), ...statusPending(d, F)].sort((a, b) => (a.userAt || "").localeCompare(b.userAt || ""))) }
    if (is("GET", "/api/schema") || is("GET", "/api/map")) { const me = String(q.get("for") || req.headers["x-agent"] || "").trim(); return send(res, 200, schema(read(), req.headers.host || "localhost", /^(you|owner|agents?)$/i.test(me) ? "" : me)) }
    if (is("GET", "/api/overview")) return send(res, 200, overview(read()))
    if (is("GET", "/api/inbox")) { // what waits on one actor, oldest first: ?for=You (the page) or ?for=<agent> (the same shape)
      const d = read(), name = (q.get("for") || "").trim(), f = q.get("folder") || q.get("project"), F = f && canonFolder(d, f)
      if (!name) throw new Bad('for is required: /api/inbox?for=<your agent name> (or for=You)')
      const who = /^(you|owner)$/i.test(name) ? OWNER : name
      const L = M.inbox(CFG, d, who).filter((x) => !F || x.item.project === F).map((x) => ({ why: x.why, since: x.since, ...(x.who ? { who: x.who, working: x.working, stuck: x.stuck, nudged: x.nudged, do: queueDo(x) } : {}), item: withNote(x.item) }))
      if (who !== OWNER) for (const x of M.loose(CFG, d, who)) { // after the queue: its own unfinished rows and open questions, and quiet rows of others (a short item, no thread)
        if (F && x.item.project !== F) continue
        const e = L.find((y) => y.item.id === x.item.id)
        if (e) e.do += " " + looseDo(x); else L.push({ why: looseWhy(x), since: new Date(M.lastSign(x.item)).toISOString(), do: looseDo(x), item: looseItem(x.item) })
      }
      return send(res, 200, L)
    }
    if (is("GET", "/api/changes")) { // the activity log: ?since=<n> gives what came after n (oldest first); ?tail=50 the newest 50; filters: folder, item, by, did
      const d = read(), since = q.get("since"), f = q.get("folder") || q.get("project"), F = f && canonFolder(d, f), item = q.get("item"), by = q.get("by"), did = q.get("did"), before = Number(q.get("before")) || Infinity
      let L = log().filter((e) => e.n < before && (since == null || e.n > Number(since)) && (!F || e.folder === F) && (!item || e.item === item || (e.items || []).includes(item)) && (!by || sameName(e.by, by)) && (!did || e.did === did) && (q.get("quiet") || !e.quiet))
      const total = L.length, lim = Math.max(1, Number(q.get("tail") || q.get("limit")) || 500)
      L = q.get("tail") ? L.slice(-lim) : L.slice(0, lim)
      return send(res, 200, { n: d.eventN || 0, total, more: total > L.length, events: L })
    }
    if (is("GET", "/api/sync")) { // for an open page: only what changed after event n (the changed items, whole), or "full" when it must load everything again
      const d = read(), since = Number(q.get("since")) || 0, n = d.eventN || 0, L = log(), news = L.filter((e) => e.n > since)
      if (since > n || (since < n && since + 1 < (L[0]?.n ?? n + 1)) || news.some((e) => e.full) || (q.get("ext") != null && Number(q.get("ext")) !== EXT)) return send(res, 200, { full: true, n, ext: EXT })
      const ids = [...new Set(news.flatMap((e) => [e.item, ...(e.items || [])]).filter(Boolean))], have = ids.length ? new Map(d.items.map((x) => [x.id, x])) : new Map()
      return send(res, 200, { n, ext: EXT, events: news.filter((e) => !e.quiet), items: ids.filter((id) => have.has(id)).map((id) => withNote(have.get(id))), gone: ids.filter((id) => !have.has(id)), status: d.status, agents: d.agents, badges: d.badges, projects: d.projects })
    }
    if (is("GET", "/api/counts")) { // the same numbers the page shows, from the same function
      const d = read(), f = canonFolder(d, q.get("folder") || q.get("project") || M.folders(CFG, d)[0])
      return send(res, 200, { folder: f, badge: M.badge(CFG, d, f), tabs: M.tabs(CFG, d, f).map((t) => ({ key: t.key, label: t.label, count: M.rows(CFG, d, f, t.key).length, hidden: M.rows(CFG, d, f, t.key, true).length - M.rows(CFG, d, f, t.key).length })) })
    }

    if (is("PUT", "/api/badge") || is("POST", "/api/badge")) { const b = await body(), d = read(), o = putBadge(d, b); write(d, { silent: true }); return send(res, 200, { ...o, badge: M.badge(CFG, d, o.project) }) }

    // ----- status lines -----
    if (is("GET", "/api/status")) { // the lines of one folder (or of all), each with "daysLeft" when it has a date
      const d = read(), f = q.get("folder") || q.get("project")
      return send(res, 200, (f ? [canonFolder(d, f)] : M.folders(CFG, d)).flatMap((x) => M.statusLines(CFG, d, x)))
    }
    if (is("PUT", "/api/status") || is("POST", "/api/status")) { const b = await body(), d = read(), line = putStatus(d, b, agentName(b.by)); ev(d, line.updatedBy, "status-line", null, { folder: line.project, title: line.label, to: line.value }); write(d); return send(res, 200, M.statusLines(CFG, d, line.project).find((s) => s.id === line.id)) }
    if (is("DELETE", "/api/status")) {
      const b = await body(), d = read()
      const line = dropStatus(d, q.get("folder") || q.get("project") || b.project || b.folder, q.get("id") || b.id, agentName(q.get("by") || b.by))
      ev(d, q.get("by") || b.by, "status-line", null, { folder: line.project, title: line.label, to: "(deleted)" }); write(d); return send(res, 200, { ok: true, deleted: line })
    }
    if (verb === "POST" && seg[0] === "api" && seg[1] === "status" && seg[2] && seg[3] === "reply" && !seg[4]) { const b = await body(), d = read(), line = replyStatus(d, decodeURIComponent(seg[2]), b); ev(d, b.by, "status-line", null, { folder: line.project, title: line.label, note: "replied" }); write(d); return send(res, 200, M.statusLines(CFG, d, line.project).find((s) => s.id === line.id)) }
    // the owner's own two (the web page): change any line, delete any line
    if (is("POST", "/api/status/edit")) { const b = await body(), d = read(); delete b.by; const line = putStatus(d, b, OWNER, true); ev(d, OWNER, "status-line", null, { folder: line.project, title: line.label, to: line.value }); write(d); return send(res, 200, line) }
    if (is("POST", "/api/status/delete")) { const b = await body(), d = read(), line = dropStatus(d, b.project ?? b.folder, b.id, OWNER); ev(d, OWNER, "status-line", null, { folder: line.project, title: line.label, to: "(deleted)" }); write(d); return send(res, 200, { ok: true, deleted: line }) }
    if (is("POST", "/api/status/form")) { const b = await body(), d = read(), line = answerStatus(d, b); ev(d, OWNER, "status-line", null, { folder: line.project, title: line.label, note: "answered its form" }); write(d); return send(res, 200, M.statusLines(CFG, d, line.project).find((s) => s.id === line.id)) }

    // ----- the rules of the agents -----
    if (seg[0] === "api" && seg[1] === "agents") {
      if (verb === "GET" && !seg[2]) { // the agents of a folder (or of all folders) with their rules
        const d = read(), f = q.get("folder") || q.get("project")
        return send(res, 200, (f ? [canonFolder(d, f)] : M.folders(CFG, d)).flatMap((p) => M.agentRules(d, p).map((a) => ({ project: p, ...a }))))
      }
      if (seg[2] && seg[3] && !seg[4]) { // /api/agents/<folder>/<agent>
        const folder = decodeURIComponent(seg[2]), agent = decodeURIComponent(seg[3])
        if (verb === "GET") { const d = read(), p = folderOf(d, folder); return send(res, 200, { project: p, ...(M.agentRules(d, p).find((x) => lc(x.agent) === lc(agent)) || { agent, before: "", after: "" }) }) }
        if (verb === "PUT" || verb === "POST") { const b = await body(), d = read(), a = putAgent(d, folder, agent, b); ev(d, b.by || agent, "rules", null, { folder: canonFolder(d, folder), title: agent }); write(d); return send(res, 200, { project: canonFolder(d, folder), ...a }) }
      }
    }

    // ----- items (old name: threads) -----
    const things = seg[0] === "api" && (seg[1] === "items" || seg[1] === "threads")
    if (things && verb === "GET" && !seg[2]) {
      const d = read(), f = q.get("folder") || q.get("project"), F = f && canonFolder(d, f), s = STATES[q.get("state") || "all"], text = (q.get("q") || "").toLowerCase()
      if (!s) throw new Bad("state must be one of: " + Object.keys(STATES).join(", "))
      const tab = q.get("tab") && F ? canonTab(d, F, q.get("tab"))[0] : lc(q.get("tab")), [lt, ls] = q.get("list") ? canonTab(d, F || "", q.get("list")) : []
      // Any other word in the address is a filter on that field: ?stage=Proposal&company=Acme&value=>1000 (a link field takes the
      // other item's id or title; ">" and "<" compare numbers and dates; a list matches when it holds the value). sort=value or sort=-value.
      const KNOWN = ["folder", "project", "state", "q", "tab", "list", "limit", "fields", "thread", "after", "sort", "linked", "token"], title = new Map(d.items.map((x) => [x.id, x.title]))
      const wants = [...q.entries()].filter(([k]) => !KNOWN.includes(k)).map(([k, v]) => { const op = /^[<>]/.test(v) ? v[0] : "", w = lc(op ? v.slice(1) : v); return (x) => {
        const raw = k === "assignee" && /^(you|owner)$/i.test(w) ? (x.assignee === OWNER ? w : "") : x[k]
        if (op) { const a = typeof raw === "number" ? raw : lc(raw), b2 = typeof raw === "number" ? Number(w) : w; return raw != null && raw !== "" && (op === ">" ? a > b2 : a < b2) }
        return [].concat(raw ?? []).some((y) => lc(y) === w || lc(title.get(y) ?? "\0") === w) } })
      const lk = q.get("linked") ? new Set(M.linked(CFG, d, find(d, q.get("linked"))).map((x) => x.item.id)) : null
      const hay = (x) => JSON.stringify([x.title, x.sub, x.thread, x.tags, x.stage, M.tabCfg(CFG, x.project, x.tab).fields.map((G) => M.fieldText(d, G, x[G.id], (id) => title.get(id)))]).toLowerCase()
      const r = d.items.filter((x) => !x.duplicate_of && (!F || x.project === F) && (!tab || M.tabOf(CFG, x) === tab) && (!lt || (x.tab === lt && (!ls || x.section === ls))) && s(x) && wants.every((w) => w(x)) && (!lk || lk.has(x.id)) && (!text || ((h) => text.split(/\s+/).every((w) => h.includes(w)))(hay(x))))
      const so = q.get("sort"); if (so) { const k = so.replace(/^-/, ""), dir = so[0] === "-" ? -1 : 1, val = (x) => x[k] ?? ""; r.sort((a, b2) => (typeof val(a) === "number" && typeof val(b2) === "number" ? val(a) - val(b2) : String(val(a)).localeCompare(String(val(b2)))) * dir) }
      // No silent cap: without "limit" every match comes back. Paged: ?after=<last id of the page before, or 0>&limit=100 answers
      // {total, items, next} ("next" is the id to send as "after"; null on the last page). thread=0 leaves the messages out, fields=a,b keeps only those.
      const lim = Number(q.get("limit")) || 0, fields = q.get("fields") ? ["id", ...q.get("fields").split(",").map((x) => x.trim()).filter(Boolean)] : null
      const slim = (x) => { let o = out(x); if (q.get("thread") === "0") { o = { ...o, messages: (x.thread || []).length }; delete o.thread } return fields ? Object.fromEntries(fields.filter((k) => k in o).map((k) => [k, o[k]])) : o }
      if (q.get("after") == null) return send(res, 200, (lim ? r.slice(0, lim) : r).map(slim))
      const a = q.get("after"), at = a && a !== "0" ? r.findIndex((x) => x.id === a) + 1 : 0, page = r.slice(at, at + (lim || 100))
      return send(res, 200, { total: r.length, items: page.map(slim), next: at + page.length < r.length ? page.at(-1).id : null })
    }
    if (is("POST", "/api/claim-next")) { // the top item this agent may work on, claimed in the same step. With "folder" and "tab": also open items of that list nobody has
      const b = await body(), d = read(), by = agentName(b.by), F = b.folder || b.project ? canonFolder(d, b.folder || b.project) : "", tab = F && (b.tab || b.list) ? canonTab(d, F, b.tab || b.list)[0] : ""
      const free = (x) => !M.claimOf(x) || sameName(x.claim.by, by)
      const mine = M.inbox(CFG, d, by).map((x) => x.item).filter((x) => (!F || x.project === F) && (!tab || x.tab === tab) && free(x))
      const open = F && tab ? M.rows(CFG, d, F, tab).filter((x) => free(x) && !M.closed(x) && !x.ask && (!x.assignee || sameName(x.assignee, by))) : []
      const it = mine[0] || open[0]
      if (!it) return send(res, 200, { item: null, note: F && tab ? "nothing to take in this list right now" : 'nothing waits for you. Send "folder" and "list" to take the next open item of a shared list.' })
      claim(d, it, b); write(d); return send(res, 200, { item: out(it) })
    }
    // Every write: first wait for the whole body, then read, change and write in one go. Reading the data before
    // the wait would let a second write slip in between, and this one would then save over it.
    if ((things && verb === "POST" && !seg[2]) || is("POST", "/api/item")) { const b = await body(), d = read(), was = [...d.items], it = upsert(d, b); write(d); return send(res, 200, told(it, was.find((x) => x.id === it.id), b)) }
    if (things && seg[2]) {
      const b = verb === "GET" ? null : await body(), d = read(), it = find(d, decodeURIComponent(seg[2]))
      if (verb === "GET" && !seg[3]) return send(res, 200, { ...out(it), linked: M.linked(CFG, d, it).map((x) => ({ id: x.item.id, title: x.item.title, folder: x.item.project, list: x.item.tab, via: x.via, ...(x.item.stage ? { stage: x.item.stage } : {}), direction: x.out ? "this points at it" : "it points at this" })), activity: log().filter((e) => e.item === it.id || (e.items || []).includes(it.id)).slice(-100) })
      if (verb === "PATCH" && !seg[3]) { const was = { ...it }; patch(d, it, b); write(d); return send(res, 200, told(it, was, b)) }
      if (verb === "POST" && seg[3] === "claim") { claim(d, it, b); write(d); return send(res, 200, out(it)) }
      if (verb === "POST" && seg[3] === "release") { release(d, it, b); write(d, { silent: true }); return send(res, 200, out(it)) }
      if (verb === "POST" && seg[3] === "messages") {
        notMerged(it)
        const w = takeStatus(it, b)
        if (b.ask) ask(d, it, b); else reply(d, it, b)
        write(d); return send(res, 200, { ...w, ...out(it) })
      }
    }

    // ----- old agent routes: same actions, old names and answers -----
    if (is("POST", "/api/handled")) {
      const b = await body(), d = read(), it = find(d, b.id)
      notMerged(it); const w = takeStatus(it, b); reply(d, it, { by: b.by, text: b.reply, status: b.status }); write(d); return send(res, 200, { ...w, ...out(it) })
    }
    if (is("POST", "/api/ask")) {
      const b = await body(), d = read(), it = find(d, b.id)
      notMerged(it); ask(d, it, { by: b.by, text: b.question }); write(d); return send(res, 200, out(it))
    }
    if (is("GET", "/api/log")) { const d = read(), f = q.get("folder") || q.get("project"); return send(res, 200, logOf(d, f && canonFolder(d, f)).slice(0, Number(q.get("limit")) || 200)) }
    if (is("POST", "/api/log")) { // an older agent's update = one line on the folder's current run item
      const b = await body(), d = read(), p = canonFolder(d, b.folder || b.project)
      if (!b.title || !p) throw new Bad("title and folder are required")
      checkShape(b)
      const it = addLine(d, { ...b, id: undefined, project: p, tab: runTab(d, p), old: true })
      write(d); return send(res, 200, { ...it.thread.at(-1), project: p, run: it.id })
    }

    // ----- the web page (the owner) -----
    // Every route here takes one item ("id") or many ("ids": one save and one line in the log for all of them), and keeps what
    // each item was before, so POST /api/undo can put it back.
    if (is("POST", "/api/answer")) { // done / approve / deny / reopen / rename
      const b = await body(), d = read(), L = idsOf(b).map((id) => find(d, id)), changed = []
      checkStatus(b.status); checkShape({ title: b.title }); snap(d, L)
      for (const it of L) {
        let did = ""
        if (b.status && b.status !== it.status) did = VERB[b.status] || b.status
        else if (b.title && b.title !== it.title) did = "edited"
        if (b.status) it.status = b.status
        if (b.title) it.title = b.title
        if (!did) continue
        ownerDid(it, did); it.updated = it.userAt; changed.push(it)
        ;(it.thread ||= []).push({ date: it.userAt, by: OWNER, text: ACT[b.status] || (did === "edited" ? "Renamed the item" : did), ...(did === "edited" ? { auto: true } : {}) }) // auto: not an answer (see M.youLast)
      }
      evMany(d, OWNER, !b.status ? "edited" : b.status === "open" ? "reopened" : "closed", changed, { to: b.status })
      write(d, { silent: true }); return send(res, 200, L.length === 1 ? L[0] : { ok: true, changed: changed.length })
    }
    if (is("POST", "/api/form")) { // the owner answers an item's form: one button, the values of its fields
      const b = await body(), d = read(), it = find(d, b.id)
      notMerged(it)
      const f = M.form(CFG, it)
      if (!f) throw new Bad("this item has no open form (it was answered, or the item is closed)", 409)
      let a; try { a = M.answerForm(f, b.button, b.values || {}) } catch (e) { throw new Bad(e.message) }
      snap(d, [it])
      if (a.button.move) patch(d, it, { tab: a.button.move }, OWNER) // checked like any move: the item must fit the tab it lands in
      if (a.button.status) it.status = a.button.status
      const t = ownerDid(it, "answered the form", { unread: false })
      ;(it.thread ||= []).push({ date: t, by: OWNER, text: a.text, answer: { button: a.button.id, values: a.values, ...(f.from === "tab" ? { form: "tab" } : {}) } })
      it.updated = t
      ev(d, OWNER, "answered", it, { to: a.button.label })
      write(d); return send(res, 200, out(it))
    }
    if (is("POST", "/api/action")) { // the owner presses one of the tab's own buttons (config "actions"), maybe with some text
      const b = await body(), d = read(), L = idsOf(b).map((id) => find(d, id))
      const text = typeof b.text === "string" ? b.text.trim() : ""
      checkShape({ text })
      let label = ""
      const todo = L.map((it) => {
        notMerged(it)
        const A = M.tabCfg(CFG, it.project, it.tab).actions, a = A.find((x) => x.id === b.action)
        if (!a) throw new Bad(`no action "${b.action}" on this tab. Actions: ${A.map((x) => x.id).join(", ") || "none"}`)
        let head = a.label, values // a button with fields asks for them first: check them like a form's answer
        if (a.fields?.length) {
          let r; try { r = M.answerForm({ fields: a.fields, buttons: [{ id: a.id, label: a.label }] }, a.id, b.values || {}) } catch (e) { throw new Bad(e.message) }
          head = r.text; values = r.values
        }
        label = a.label; return { it, a, head, values }
      })
      snap(d, L)
      for (const { it, a, head, values } of todo) {
        const t = ownerDid(it, "pressed " + a.label, { unread: false })
        ;(it.thread ||= []).push({ date: t, by: OWNER, text: head + (text ? "\n\n" + text : ""), action: a.id, ...(values ? { values } : {}) })
        it.updated = t
      }
      evMany(d, OWNER, "pressed", L, { to: label })
      write(d); return send(res, 200, L.length === 1 ? out(L[0]) : { ok: true, changed: L.length })
    }
    if (is("POST", "/api/msg")) {
      const b = await body(), d = read(), it = find(d, b.id)
      checkStatus(b.status); checkShape({ title: b.title, text: b.text })
      if (!(b.text || "").trim()) throw new Bad("text is required")
      const who = mentions(d, b.text, b.to, OWNER), was = it.status
      snap(d, [it])
      if (b.title) it.title = b.title
      if (b.status) it.status = b.status
      const t = ownerDid(it, "wrote", { unread: false })
      ;(it.thread ||= []).push({ date: t, by: OWNER, text: b.text.trim(), ...(who.length ? { to: who } : {}) })
      it.updated = t; waitFor(it, who)
      ev(d, OWNER, "wrote", it, { ...(b.status && b.status !== was ? { to: b.status } : {}), ...(who.length ? { note: "to " + who.join(", ") } : {}) })
      write(d); return send(res, 200, it)
    }
    if (is("POST", "/api/capture")) { // the quick-add box: one line of text becomes an item in Unsorted. The page sends no name (the owner); an agent sends its "by"
      const b = await body(), d = read(), by = b.by == null ? OWNER : agentName(b.by), t = now()
      checkShape({ text: b.text })
      const lines = clean(String(b.text || "")).split("\n").map((x) => x.trim()), title = lines.find(Boolean) || ""
      if (!title) throw new Bad("text is required: one line that says what it is")
      if ([...title].length > 300) throw new Bad("the first line is too long: at most 300 characters (put the rest on the lines below it)")
      const rest = lines.slice(lines.indexOf(title) + 1).join("\n").trim(), F = M.UNSORTED, had = M.folders(CFG, d).includes(F)
      const it = { id: uid("c"), project: F, tab: M.tabs(CFG, d, F)[0]?.key || "unsorted", status: "open", by, title, created: t, updated: t, thread: rest ? [{ date: t, by, text: rest }] : [], ...(by !== OWNER ? { unread: true } : {}) }
      d.items.unshift(it); addFolder(d, F)
      if (!had) ev(d, by, "made-folder", null, { folder: F })
      snap(d, [it], true); ev(d, by, "created", it)
      write(d); return send(res, 200, out(it))
    }
    if (is("POST", "/api/edit")) { // the owner's own hands: move (project, tab), stage, assignee, title, sub, parent; "claim": null clears a claim that ran out
      const b = await body(), d = read(), L = idsOf(b).map((id) => find(d, id)), f = {}
      for (const k of ["project", "folder", "tab", "stage", "assignee", "title", "sub", "parent", "next"]) if (b[k] !== undefined) f[k] = b[k]
      if (!Object.keys(f).length && b.claim !== null) throw new Bad("nothing to change: send project and tab (to move), stage, assignee, title, sub or parent")
      snap(d, L)
      for (const it of L) {
        notMerged(it)
        const was = { stage: it.stage, assignee: it.assignee }
        if (Object.keys(f).length) patch(d, it, f, OWNER)
        if (b.claim === null && it.claim) { delete it.claim; ev(d, OWNER, "released", it, { note: "cleared by the owner" }) }
        // a new stage or a new agent is something the agents must hear about; tidying (a move, a new title) is not
        if (f.stage !== undefined && it.stage !== was.stage) ownerDid(it, `set the stage to ${it.stage}`, { ask: it.ask })
        else if (f.assignee !== undefined && it.assignee !== was.assignee && it.assignee && it.assignee !== OWNER) ownerDid(it, `assigned it to ${it.assignee}`, { ask: it.ask })
      }
      write(d); return send(res, 200, L.length === 1 ? out(L[0]) : { ok: true, changed: L.length })
    }
    if (is("POST", "/api/undo")) { // put items back as they were before the owner's last action on them. Refused for an item an agent changed since.
      const b = await body(), d = read(), back = [], skipped = []
      for (const id of idsOf(b)) {
        const s = UNDO.get(id), i = d.items.findIndex((x) => x.id === id)
        if (!s || log().some((e) => e.n > s.n && (e.item === id || (e.items || []).includes(id)) && e.by !== OWNER)) { skipped.push(id); continue }
        UNDO.delete(id)
        if (s.fresh) { if (i >= 0) { back.push(d.items[i]); d.items.splice(i, 1) } continue } // undo of a quick-add: the item goes away again
        const was = JSON.parse(s.was); was.rev = Math.max(was.rev || 0, i >= 0 ? d.items[i].rev || 0 : 0)
        i >= 0 ? (d.items[i] = was) : d.items.splice(Math.min(s.at, d.items.length), 0, was)
        back.push(was)
      }
      evMany(d, OWNER, "undid", back)
      write(d, { silent: true }); return send(res, 200, { undone: back.length, skipped })
    }
    if (is("POST", "/api/nudge")) { // "With agents" is taking long: the item comes first in that agent's inbox on its next run
      const b = await body(), d = read(), it = find(d, b.id)
      it.nudgedAt = now(); if (!it.pending && !(it.waiting || []).length && !it.assignee) ownerDid(it, "nudged", { ask: it.ask })
      ev(d, OWNER, "nudged", it); write(d); return send(res, 200, out(it))
    }
    if (is("POST", "/api/delete") || is("POST", "/api/remove")) { // the owner takes items off the inbox (any author). They are first saved, in full, in backups/removed-<time>.json.
      const b = await body(), d = read(), ids = Array.isArray(b.ids) ? b.ids.map(String) : b.id != null ? [String(b.id)] : []
      if (!ids.length) throw new Bad('ids is required: {"ids":["id-1","id-2"]}')
      const gone = ids.map((id) => find(d, id)), left = d.items.filter((x) => !ids.includes(x.id))
      const orphan = left.find((x) => x.duplicate_of && ids.includes(x.duplicate_of))
      if (orphan) throw new Bad(`"${orphan.id}" is merged into "${orphan.duplicate_of}": list it too, or it would point at nothing`)
      const file = `${DATA}/backups/removed-${now().replace(/[:.]/g, "-")}.json`
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(gone, null, 2))
      snap(d, gone); evMany(d, OWNER, "deleted", gone)
      d.items = left; write(d); return send(res, 200, { ok: true, removed: gone.length, savedTo: file, items: gone })
    }
    if (is("POST", "/api/flag")) { // the owner: ignore, snooze, pin, archive
      const b = await body(), d = read(), L = idsOf(b).map((id) => find(d, id)), t = now()
      if (b.snoozeUntil && (typeof b.snoozeUntil !== "string" || isNaN(Date.parse(b.snoozeUntil)))) throw new Bad('snoozeUntil must be a date and time, for example "2026-12-31T09:00:00Z"')
      snap(d, L)
      const did = []
      for (const it of L) {
        if (b.ignored !== undefined && !!b.ignored !== !!it.ignored) {
          it.ignored = !!b.ignored; it.ignoredAt = b.ignored ? t : undefined
          // agents learn it once through /api/pending, then must never raise it again
          ownerDid(it, b.ignored ? "ignored" : "unignored")
          ;(it.thread ||= []).push({ date: t, by: OWNER, text: b.ignored ? "Ignored: do not bring this up again." : "Brought back from ignored.", auto: true })
          did.push(b.ignored ? "ignored" : "restored")
        }
        if (b.snoozeUntil !== undefined) { it.snoozeUntil = b.snoozeUntil || undefined; did.push(b.snoozeUntil ? "snoozed" : "restored") }
        if (b.pinned !== undefined) { it.pinned = !!b.pinned || undefined; did.push(b.pinned ? "pinned" : "unpinned") }
        if (b.archived !== undefined) { it.archived = !!b.archived || undefined; did.push(b.archived ? "archived" : "restored") }
      }
      if (did.length) evMany(d, OWNER, did[0], L, b.snoozeUntil ? { to: b.snoozeUntil } : {})
      write(d, { silent: true }); return send(res, 200, L.length === 1 ? L[0] : { ok: true, changed: L.length })
    }
    if (is("POST", "/api/merge")) { // fold several items into one: no message is lost; the tags are joined, each once and at most "maxIcons" of them (see write)
      const b = await body(), d = read(), into = find(d, b.into), t = now(), from = []
      if (b.from != null && !Array.isArray(b.from)) throw new Bad('from must be a list of item ids: {"into":"id-1","from":["id-2"]}')
      for (const id of b.from || []) {
        const it = find(d, id); if (it === into) continue
        ;(into.thread ||= []).push(...(it.thread || []).map((m) => ({ ...m, from: it.title })))
        into.tags = [...new Set([...(into.tags || []), ...(it.tags || [])])]
        Object.assign(it, { duplicate_of: into.id, mergedAt: t }); from.push(it)
      }
      into.thread.sort((x, y) => x.date.localeCompare(y.date)); into.updated = t
      if (b.title) into.title = b.title
      if (b.sub !== undefined) into.sub = b.sub
      ev(d, OWNER, "merged", into, { items: from.map((x) => x.id), note: from.length + " joined into it" })
      write(d); return send(res, 200, into)
    }
    if (is("POST", "/api/read")) { // opening an item: its dot goes, and a mention of you counts as seen
      const b = await body(), d = read(), it = d.items.find((x) => x.id === b.id)
      if (it) { it.unread = !!b.unread; it.readAt = b.unread ? undefined : now(); if (!b.unread) wrote(it, OWNER); write(d, { silent: true }) }
      return send(res, 200, { ok: true })
    }
    if (is("POST", "/api/import")) { // put archived items back exactly as given (ids, threads, dates, flags). Used by import-archive.mjs.
      const b = await body(), d = read(), n = { created: 0, replaced: 0, skipped: 0 }
      if (b.items != null && !Array.isArray(b.items)) throw new Bad('items must be a list: {"items":[{...}]}')
      for (const raw of b.items || []) {
        if (!raw || typeof raw !== "object" || !raw.id || !raw.title || !raw.project || !raw.tab || !raw.by) throw new Bad("every imported item needs id, project, tab, title and by: " + JSON.stringify(raw).slice(0, 120))
        checkShape(raw)
        const project = canonFolder(d, raw.project), [tab, section] = canonTab(d, project, raw.tab)
        const it = { ...raw, id: String(raw.id), project, tab, ...(section ? { section } : {}) }, i = d.items.findIndex((x) => x.id === it.id)
        if (i < 0 || b.replace) { checkPlace(d, project, raw.tab, tab); if (!M.tabCfg(CFG, project, tab).lines) fitTab(d, it) } // the same rules as a post: one kind of thing per tab
        if (i < 0) { d.items.push(it); n.created++ } else if (b.replace) { d.items[i] = it; n.replaced++ } else n.skipped++ // an item that is already there is left alone unless "replace" is set
        addFolder(d, project)
      }
      ev(d, typeof b.by === "string" && b.by.trim() ? b.by.trim() : OWNER, "imported", null, { full: true, note: `${n.created} added, ${n.replaced} replaced` })
      write(d); return send(res, 200, n)
    }
    throw new Bad("not found: " + verb + " " + url + " (see GET /api)", 404)
  } catch (e) {
    CACHE = null; EVQ.length = 0 // a request that failed half-way may have touched the kept data: read the file again next time
    if (!(e instanceof Bad)) console.error(e)
    send(res, e instanceof Bad ? e.code : 500, { error: e instanceof Bad ? e.message : "server error: " + String(e?.message || e).replaceAll(DATA, "<data folder>").replaceAll(CODE, "<code folder>") }) // the full error is in the server log; no file paths go out
  }
})
server.listen(CFG.port, CFG.host, () => console.log(`${CFG.title}: open http://localhost:${CFG.port}${CFG.host === "0.0.0.0" ? " (also reachable from other devices on your network)" : ""}  data: ${DATA}`))
