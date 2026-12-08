// The one place that decides which folder and tab an item is in, which rows a tab shows, and in what order.
// The server, the web page and the tests all call these same functions, so a count can never differ from its list.
// Nothing here is about one folder or one tab: folders and tabs come from the data, their look from config.json.
const lc = (s) => String(s ?? "").trim().toLowerCase()
export const OWNER = "You" // author name of the owner's own messages
export const closed = (i) => ["done", "approved", "denied"].includes(i.status)
export const snoozed = (i, now = Date.now()) => !!i.snoozeUntil && Date.parse(i.snoozeUntil) > now
export const folderCfg = (cfg, name) => (cfg.folders || []).find((f) => f.name === name) || { name }

// folders: the configured ones first (in their order), then every other folder that has data
export function folders(cfg, d) {
  return [...new Set([...(cfg.folders || []).map((f) => f.name), ...(d.projects || []), ...(d.items || []).map((i) => i.project)].filter(Boolean))]
}
// where an item shows: always its own tab (an open question is a mark on the row, it does not move the item)
export const tabOf = (cfg, i) => i.tab || "other"
// a tab's settings; a tab that is not in config.json gets this plain default look
export function tabCfg(cfg, folder, key) {
  key = String(key || "other") // an item with no tab (older data) sits in "other", the same answer tabOf gives
  const t = (folderCfg(cfg, folder).tabs || []).find((x) => x.key === key) || {}
  const like = (cfg.folders || []).flatMap((f) => (Array.isArray(f.tabs) ? f.tabs : [])).find((x) => x && x.key === key) || {} // a tab with no settings looks like the tab of the same key in another folder (the same icon everywhere)
  // "lines": every post to this tab is one line on a run item. Only a tab whose config says lines: true works that way.
  // "kind": the one kind of thing the tab holds, in a few words. "required": the fields every item of the tab must have.
  // "unique": a field that names the item (for example "agent"), so the tab holds one item per value.
  const T = { key, label: key.charAt(0).toUpperCase() + key.slice(1), icon: iconName(like.icon) || "list", color: (typeof like.color === "string" && like.color) || "#a1a1aa", buttons: [], hide: [], stages: [], sections: [], required: [], kind: "", unique: "", lines: false, ...t }
  for (const k of ["buttons", "hide", "stages", "sections", "required"]) if (!Array.isArray(T[k])) T[k] = [] // a wrong shape in config.json must not stop the page
  T.sections = T.sections.filter((s) => s && typeof s === "object")
  T.required = T.required.filter((k) => typeof k === "string" && k)
  for (const k of ["kind", "unique"]) if (typeof T[k] !== "string") T[k] = ""
  return T
}
// tabs of a folder: the configured ones first (in their order), then every other tab that has items, A to Z
export function tabs(cfg, d, folder) {
  const keys = (folderCfg(cfg, folder).tabs || []).map((t) => t.key)
  const found = (d.items || []).filter((i) => i.project === folder && !i.duplicate_of).map((i) => tabOf(cfg, i))
  return [...new Set([...keys, ...found.filter((k) => !keys.includes(k)).sort()])].map((k) => tabCfg(cfg, folder, k))
}
// ---------- one kind of thing per tab ----------
// The fields of a tab's "required" setting that an item does not have. "text" means: it has a first message.
const filled = (v) => (typeof v === "string" ? !!v.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim() : Array.isArray(v) ? v.length > 0 : v != null && v !== false)
export function missing(cfg, i) {
  return tabCfg(cfg, i.project, i.tab).required.filter((k) => (k === "text" ? !(i.thread || []).some((m) => filled(m.text)) : !filled(i[k])))
}

// ---------- status lines: a few short lines on top of a folder, on every tab ----------
// They are kept in data.json beside the items: "status": [{ project, id, label, value, tone, icon, date, detail, by, updated }].
// A folder shows at most maxStatus(cfg) of them: config.json "maxStatusLines", 1 to 3. Any other value means 3: never more.
export const TONES = ["muted", "green", "orange", "red"]
export const STATUS_MAX = 3
export const maxStatus = (cfg) => (Number.isInteger(cfg.maxStatusLines) && cfg.maxStatusLines >= 1 && cfg.maxStatusLines <= STATUS_MAX ? cfg.maxStatusLines : STATUS_MAX)
// whole days from today to a date ("2026-12-31"): 0 = today, below 0 = the date has passed
export function daysLeft(date, now = Date.now()) {
  return Math.round((Date.parse(date) - Date.parse(new Date(now).toLocaleDateString("en-CA"))) / 864e5)
}
// The lines of a folder, in the order they were added. A line with a date also gets "daysLeft" (worked out now, never stored).
// "toneNow" is the colour to show: the line's own tone, or orange for a grey line whose date is 7 days away or less.
export function statusLines(cfg, d, folder, now = Date.now()) {
  return (Array.isArray(d.status) ? d.status : []).filter((s) => s && s.project === folder).slice(0, maxStatus(cfg)).map((s) => {
    const dated = typeof s.date === "string" && /^\d{4}-\d\d-\d\d$/.test(s.date), days = dated ? daysLeft(s.date, now) : null
    const tone = TONES.includes(s.tone) ? s.tone : "muted"
    return { ...s, tone, ...(dated ? { daysLeft: days } : {}), toneNow: tone === "muted" && dated && days <= 7 ? "orange" : tone }
  })
}
// hidden rows sit in the "Hidden" group at the end of the tab: ignored, archived, snoozed,
// or a status / stage that the tab's "hide" setting lists (for example done, Dropped)
// hiddenKind: why a row is hidden ("" when it is not): ignored, archived, snoozed, then the stage, then the status (all small letters)
export function hiddenKind(cfg, i, now = Date.now()) {
  if (i.ignored) return "ignored"
  if (i.archived) return "archived"
  if (snoozed(i, now)) return "snoozed"
  if (i.ask) return ""
  const hide = tabCfg(cfg, i.project, tabOf(cfg, i)).hide.map(lc)
  return i.stage && hide.includes(lc(i.stage)) ? lc(i.stage) : hide.includes(lc(i.status)) ? lc(i.status) : ""
}
export const hidden = (cfg, i, now = Date.now()) => !!hiddenKind(cfg, i, now)
// how each kind of hidden row looks: a small pill (icon, label, tooltip), struck through or not, how faded (the same fade for every kind). The hidden rows are
// grouped under one small heading per kind, in this order. config.json "states" may change any field or add a kind.
const STATES = {
  done: { icon: "circle-check", color: "green", label: "Done", meaning: "Done — finished, kept for reference", strike: true, opacity: 0.6 },
  archived: { icon: "archive", color: "muted", label: "Archived", meaning: "Archived — put away without finishing", strike: false, opacity: 0.6 },
  dropped: { icon: "circle-x", color: "red", label: "Dropped", meaning: "Dropped — decided not to do it", strike: true, opacity: 0.6 },
  snoozed: { icon: "alarm-clock", color: "muted", label: "Snoozed until", meaning: "Snoozed — hidden until this date", strike: false, opacity: 0.6 },
  ignored: { icon: "eye-off", color: "muted", label: "Ignored", meaning: "Ignored — the agents never bring it up again", strike: false, opacity: 0.6 },
  approved: { icon: "circle-check", color: "green", label: "Approved", meaning: "Approved — you said yes", strike: true, opacity: 0.6 },
  denied: { icon: "circle-x", color: "red", label: "Denied", meaning: "Denied — you said no", strike: true, opacity: 0.6 },
}
export function stateInfo(cfg, key) {
  const s = Object.hasOwn(cfg.states || {}, key) ? cfg.states[key] : null, o = s && typeof s === "object" ? s : {}
  // name: the group heading ("Done (2)"); label: the word in the pill (a snoozed row adds its date)
  const name = key.charAt(0).toUpperCase() + key.slice(1), out = { icon: "eye-off", color: "muted", label: name, meaning: name, strike: false, opacity: 0.6, ...(Object.hasOwn(STATES, key) ? STATES[key] : {}), name, key }
  if (iconName(o.icon)) out.icon = o.icon
  if (colorName(o.color)) out.color = o.color
  for (const f of ["name", "label", "meaning"]) if (typeof o[f] === "string" && o[f]) out[f] = o[f]
  if (typeof o.strike === "boolean") out.strike = o.strike
  if (typeof o.opacity === "number" && o.opacity > 0 && o.opacity <= 1) out.opacity = o.opacity
  return out
}
// the order of the hidden groups: the built-in kinds, then any other kind config.json names
export const stateOrder = (cfg) => [...new Set([...Object.keys(STATES), ...Object.keys(cfg.states || {})])]
// the hidden rows of a tab, one group per kind, in stateOrder; each group's rows in the tab's own order
export function hiddenGroups(cfg, d, folder, tab, now = Date.now()) {
  const list = rows(cfg, d, folder, tab, true, now).filter((i) => hidden(cfg, i, now)), order = stateOrder(cfg)
  return [...new Set([...order, ...list.map((i) => hiddenKind(cfg, i, now))])].map((k) => ({ ...stateInfo(cfg, k), rows: list.filter((i) => hiddenKind(cfg, i, now) === k) })).filter((g) => g.rows.length)
}
// the nearest date of an item that is today or later ("" when it has none)
export function nextDate(i, now = Date.now()) {
  const today = new Date(now).toLocaleDateString("en-CA")
  return (i.dates || []).map((x) => x.date).filter((x) => x >= today).sort()[0] || ""
}
// ---------- an open question, and the rows of a tab ----------
// An agent can ask the owner a question (a message with ask: true; the item's "ask" flag). The item stays in its own tab and shows
// the "Asks you" mark and the question in its row. The owner's answer clears the flag (the server does that), and so the mark.
export const question = (i) => (i.ask ? [...(i.thread || [])].reverse().find((m) => m.ask && m.by !== OWNER)?.text || "" : "") // the open question's text
// THE list of a tab. all = also the hidden rows (they come last). Order of every list: pinned, open questions, then the tab's own order (see sortRows).
export function rows(cfg, d, folder, tab, all = false, now = Date.now()) {
  return sortRows(cfg, folder, tab, (d.items || []).filter((i) => !i.duplicate_of && i.project === folder && tabOf(cfg, i) === tab && (all || !hidden(cfg, i, now))), now)
}
// THE one sort function: every list on the page and every count comes through it (rows, hiddenGroups).
// Hidden kinds last, then pinned, then an open question first. After that: the tab's stage order, then the nearest date, then the newest change.
export function sortRows(cfg, folder, tab, list, now = Date.now()) {
  const order = tabCfg(cfg, folder, tab).stages.map(lc)
  const stage = (i) => { const n = order.indexOf(lc(i.stage)); return n < 0 ? order.length : n }
  const base = stateOrder(cfg), groups = [...base, ...[...new Set(list.map((i) => hiddenKind(cfg, i, now)))].filter((k) => k && !base.includes(k)).sort()] // a kind not in "states" still gets its own place
  const kind = (i) => { const k = hiddenKind(cfg, i, now); return k ? 1 + groups.indexOf(k) : 0 }
  const key = (i) => [kind(i), i.pinned ? 0 : 1, i.ask ? 0 : 1, stage(i)]
  const changed = (i) => String(i.updated || i.created || "")
  return list
    .sort((a, b) => {
      const x = key(a), y = key(b)
      for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k] - y[k]
      return (nextDate(a, now) || "9999").localeCompare(nextDate(b, now) || "9999") || changed(b).localeCompare(changed(a))
    })
}
// ---------- what to do next, and how to answer faster ----------
const byDate = (a, b) => String(a.date || "").localeCompare(String(b.date || ""))
export const HEADS = /^(What|Why it matters|What you need to do|What you can do \(optional\)|Details|Links|Files|Who|Last contact|Message to send|Next|Status|Done|Rule|Money|Next step)$/ // the headings of an agent's message (the page uses this same list)
// The one step to show on a row: the item's own "next" field, else the first numbered step under "What you need to do"
// in the newest agent message. "" when there is neither (the row then shows the sub line).
export function nextStep(i) {
  if (typeof i.next === "string" && i.next.trim()) return i.next.trim().replace(/\s+/g, " ")
  const m = (i.thread || []).filter((x) => x.by !== OWNER && !x.auto).sort(byDate).at(-1)
  let on = false
  for (const l of String(m?.text || "").split("\n")) {
    const x = l.trim()
    if (HEADS.test(x)) on = x === "What you need to do"
    else if (on) { const n = x.match(/^\d+[.)]\s+(.+)$/); if (n) return n[1].trim() }
  }
  return ""
}
// When the owner wrote last on an open item ("" if an agent did, or nobody did).
export function youLast(i) {
  const t = (i.thread || []).filter((x) => !x.auto).sort(byDate), m = t.at(-1)
  if (t.some((x) => x.by !== OWNER && x.date >= m?.date)) return "" // an agent message at the same time (an import's filler line) is not a reply
  return m && m.by === OWNER && !closed(i) ? m.date || "" : ""
}
// The ready answers of the open question: "choices" of the newest agent message, until the owner writes after it.
export function choices(i) {
  const t = (i.thread || []).filter((x) => !x.auto).sort(byDate), m = [...t].reverse().find((x) => x.by !== OWNER)
  return m && Array.isArray(m.choices) && !t.slice(t.indexOf(m) + 1).some((x) => x.by === OWNER) ? m.choices.filter((c) => typeof c === "string" && c) : []
}
// When an agent ran and how it went. An agent's own item stores lastRun and lastResult; if that agent wrote in this folder
// more than 3 hours after that, it has clearly run again, so the newer time is used instead. null = not an agent's item.
export function runOf(d, i) {
  if (!i.agent && !i.lastRun) return null
  let seen = ""
  if (i.agent) for (const x of d.items || []) if (x.project === i.project) for (const m of x.thread || []) if (m.by === i.agent && m.date > seen) seen = m.date
  const newer = seen && (!i.lastRun || Date.parse(seen) - Date.parse(i.lastRun) > 3 * 36e5), t = newer ? seen : i.lastRun || "", res = !t ? "" : newer ? "posted an update here" : i.lastResult || ""
  return { t, res, bad: /fail|stop|error|block/i.test(res) }
}
// The last run of a folder, for the left list: the most recent run of any agent of its items that have an "agent" field, or (none)
// the newest item of its run tabs (tabs with lines: true). { t, bad, list: [{agent, t, bad, res}], old } or null. old = more than 7 days ago. Result is worked / failed.
export function folderRun(cfg, d, folder, now = Date.now()) {
  const mine = (d.items || []).filter((i) => i.project === folder && !i.duplicate_of)
  const list = mine.filter((i) => i.agent).map((i) => ({ agent: i.agent, ...runOf(d, i) })).filter((r) => r.t && !isNaN(Date.parse(r.t))).sort((a, b) => Date.parse(b.t) - Date.parse(a.t))
  let t = list[0]?.t, bad = !!list[0]?.bad
  if (!t) {
    t = mine.filter((i) => tabCfg(cfg, i.project, i.tab).lines).map((i) => [...(i.thread || []).map((m) => m.date), i.updated, i.created].filter(Boolean).sort().at(-1)).filter(Boolean).sort().at(-1)
    bad = false
  }
  return t ? { t, bad, list, old: now - Date.parse(t) > 7 * 864e5, fromAgents: list.length > 0 } : null
}
// earned and spent per currency, from the structured "amount" field of the given rows
export function totals(list) {
  const t = Object.create(null) // a currency may have any name, even "__proto__", without touching every other object
  for (const i of list) {
    const a = i.amount
    if (!a || !a.currency) continue
    for (const k of ["earned", "spent"]) if (typeof a[k] === "number") (t[a.currency] ||= { earned: 0, spent: 0 })[k] += a[k]
  }
  return { ...t }
}

// ---------- how a tab's table looks: its columns, tag icons, and the folder's "about" text ----------
// A column is a name the page knows how to draw (tags, title, sub, due, date, when, age, amount, earned, where, stage,
// agents, updates, lastRun, result, sites) or any field of the item. config.json may give a plain name or {key, label, width}.
const LABEL = { tags: "Tags", title: "Title", sub: "Note", due: "Due", date: "Date", when: "Date", age: "Age", amount: "Earned / spent", earned: "Earned", where: "Where", stage: "Stage", agents: "Agents", updates: "Updates", lastRun: "Last run", result: "Result", sites: "Sites" }
// The columns of a tab (or of one section of it, when that section has its own). A tab without settings gets tags, title,
// date, age; a run tab gets tags, date, title, agents, updates. "phone" names the one column a phone keeps beside tags and title
// (default: the last one); the page hides the rest on a small screen.
export function columns(cfg, folder, tab, section) {
  const T = tabCfg(cfg, folder, tab), S = (section && T.sections.find((s) => s.key === section)) || {}
  const good = (x) => (Array.isArray(x) ? x.map((c) => (typeof c === "string" ? { key: c } : c)).filter((c) => c && typeof c.key === "string" && c.key) : []) // odd entries are dropped
  const own = good(S.columns).length ? S : T, set = good(own.columns).length > 0
  const list = (set ? good(own.columns) : good(T.lines ? ["tags", "when", "title", "agents", "updates"] : ["tags", "title", "date", "age"]))
    .map((c) => ({ ...c, label: String(c.label ?? (Object.hasOwn(LABEL, c.key) ? LABEL[c.key] : c.key.charAt(0).toUpperCase() + c.key.slice(1))) }))
  const side = list.filter((c) => c.key !== "tags" && c.key !== "title"), keep = side.find((c) => c.key === (own.phone || (!set && T.lines && "when"))) || side.at(-1)
  return list.map((c) => ({ ...c, phone: c.key === "tags" || c.key === "title" || c === keep }))
}
// a tag's icon, colour and meaning. config.json "tags": name -> {icon, color, meaning, label} (or just the icon name).
// label: the word the page shows for the tag, when it is not the tag's own name ("Deadline" shows as "Due").
// icon: a Lucide name (https://lucide.dev/icons). color: muted, orange, red or green; colour is only for what needs attention.
// No entry, or an icon that is not written like a name: the "tag" icon in grey. A name Lucide does not have draws nothing.
const COLORS = ["muted", "orange", "red", "green"]
export const iconName = (x) => (typeof x === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x) ? x : "")
const colorName = (x) => (COLORS.includes(x) ? x : "")
export function tagInfo(cfg, name) {
  const tags = cfg.tags || {}, t = Object.hasOwn(tags, name) ? tags[name] : null, o = t && typeof t === "object" ? t : { icon: t }
  return { name: (typeof o.label === "string" && o.label) || String(name), icon: iconName(o.icon) || "tag", color: colorName(o.color) || "muted", meaning: (typeof o.meaning === "string" && o.meaning) || "" }
}
// the key of a folder: every tag its items use (most used first), then the other tags of config.json
export function tagKey(cfg, d, folder) {
  const n = new Map()
  for (const i of d.items || []) if (i.project === folder && !i.duplicate_of) for (const t of i.tags || []) n.set(t, (n.get(t) || 0) + 1)
  const used = [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || a.localeCompare(b))
  return [...used, ...Object.keys(cfg.tags || {}).filter((t) => !n.has(t))].map((t) => ({ ...tagInfo(cfg, t), used: n.has(t) }))
}
// status marks: icons that sit in the tags column with the tags. config.json "marks" may change an icon, a colour, a name or a meaning.
const MARKS = {
  pinned: { icon: "pin", color: "muted", name: "Pinned", meaning: "You pinned it to the top" },
  ask: { icon: "circle-help", color: "orange", name: "Asks you", meaning: "An agent needs your answer" },
  soon: { icon: "calendar-clock", color: "orange", name: "Due soon", meaning: "Due in the next 7 days" },
  reply: { icon: "message-circle", color: "green", name: "New reply", meaning: "The agents wrote something you have not read yet" },
  pending: { icon: "bot", color: "muted", name: "With the agents", meaning: "They read your message on their next run" },
  snoozed: { icon: "alarm-clock", color: "muted", name: "Snoozed", meaning: "Hidden until the time you picked" },
  ignored: { icon: "eye-off", color: "muted", name: "Ignored", meaning: "The agents never bring it up again" },
  archived: { icon: "archive", color: "muted", name: "Archived", meaning: "Filed away" },
}
export const markKey = (cfg) => Object.keys(MARKS).map((k) => {
  const m = Object.hasOwn(cfg.marks || {}, k) ? cfg.marks[k] : null, o = m && typeof m === "object" ? m : { icon: m }, out = { ...MARKS[k], key: k }
  if (iconName(o.icon)) out.icon = o.icon
  if (colorName(o.color)) out.color = o.color
  for (const f of ["name", "meaning"]) if (typeof o[f] === "string" && o[f]) out[f] = o[f] // only real text replaces a built-in value
  return out
})
export function marks(cfg, i, now = Date.now()) {
  const next = nextDate(i, now), on = {
    pinned: i.pinned, ask: i.ask, reply: i.unread && !i.ask, soon: !!next && Date.parse(next) - now < 7 * 864e5 && !closed(i),
    pending: i.pending && !i.ask, snoozed: snoozed(i, now), ignored: i.ignored, archived: i.archived,
  }
  return markKey(cfg).filter((m) => on[m.key])
}
// the icons of a row, the most important first: asks you, the coloured tags (Blocker), the other coloured marks (due soon,
// new reply), then the grey marks and the grey tags. A row shows the first "max" (config.json "maxIcons", 10) of them and "+more" only for an item that has even more.
// tags = false: only the status marks (for a tab that has no tags column).
export const maxIcons = (cfg) => (Number.isInteger(cfg.maxIcons) && cfg.maxIcons > 0 ? cfg.maxIcons : 10) // the one limit: icons in a row, and tags on an item
// the tags an item may keep: no tag twice, and at most "max". Over the limit the coloured ones (Blocker) are kept first,
// then the others in their order. The server runs every item through this before it saves.
export function capTags(cfg, tags, max = maxIcons(cfg)) {
  const u = [...new Set(tags || [])]
  if (u.length <= max) return u
  const keep = new Set([...new Set([...u.filter((t) => tagInfo(cfg, t).color !== "muted"), ...u])].slice(0, max))
  return u.filter((t) => keep.has(t))
}
export function rowIcons(cfg, i, max = maxIcons(cfg), now = Date.now(), tags = true) {
  const k = hiddenKind(cfg, i, now), m = marks(cfg, i, now).filter((x) => x.key !== k), t = tags ? (i.tags || []).map((x) => tagInfo(cfg, x)) : [], loud = (x) => x.color !== "muted", ask = (x) => x.key === "ask"
  const all = [...m.filter(ask), ...t.filter(loud), ...m.filter((x) => loud(x) && !ask(x)), ...m.filter((x) => !loud(x) && !ask(x)), ...t.filter((x) => !loud(x))]
  return { all, show: all.slice(0, max), more: Math.max(0, all.length - max) }
}
// The agents of a folder with their rules: every name that wrote in it (an item's "by", a message's "by", an "agent" field), plus any
// agent that has rules stored in data.json "agents": [{ project, agent, before, after, updated }]. before / after are free text
// (what the agent does before and after its work); "" when none is stored.
export function agentRules(d, folder) {
  const names = new Map(), add = (n) => { n = String(n ?? "").trim(); if (n && n !== OWNER && !/^agents?$/i.test(n) && !names.has(lc(n))) names.set(lc(n), n) }
  const stored = (Array.isArray(d.agents) ? d.agents : []).filter((a) => a && a.project === folder)
  for (const i of d.items || []) if (i.project === folder && !i.duplicate_of) { add(i.by); add(i.agent); for (const m of i.thread || []) add(m.by) }
  for (const a of stored) add(a.agent)
  return [...names].map(([k, agent]) => { const s = stored.find((a) => lc(a.agent) === k); return { agent, before: s?.before || "", after: s?.after || "" } }).sort((a, b) => a.agent.localeCompare(b.agent))
}
// what the folder's ⓘ panel says: the folder's "about" and "run" lines, its status lines, one line per tab, its agents
// (every shown item that has an "agent" field), the agents' rules (only those that have some) and "places" (config.json: [{ label, path }], where its files are kept).
// All of it is optional: a folder with no settings still lists its tabs and agents.
export function about(cfg, d, folder, now = Date.now()) {
  const c = folderCfg(cfg, folder), T = tabs(cfg, d, folder)
  return {
    about: c.about || "", run: c.run || "",
    status: statusLines(cfg, d, folder, now), maxStatus: maxStatus(cfg),
    tabs: T.map((t) => ({ key: t.key, label: t.label, icon: t.icon, color: t.color, about: t.about || "", kind: t.kind })),
    agents: T.flatMap((t) => rows(cfg, d, folder, t.key, false, now)).filter((i) => i.agent),
    rules: agentRules(d, folder).filter((a) => a.before || a.after),
    places: (Array.isArray(c.places) ? c.places : []).filter((p) => p && typeof p.label === "string" && typeof p.path === "string"),
  }
}
