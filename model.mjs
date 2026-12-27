// The one place that decides which folder and tab an item is in, which rows a tab shows, and in what order.
// The server, the web page and the tests all call these same functions, so a count can never differ from its list.
// Nothing here is about one folder or one tab: folders and tabs come from the data, their look from config.json.
const lc = (s) => String(s ?? "").trim().toLowerCase()
export const OWNER = "You" // author name of the owner's own messages
export const cap = (s) => { s = String(s ?? ""); return s.charAt(0).toLocaleUpperCase() + s.slice(1) } // display only: first letter in capitals
export const closed = (i) => ["done", "approved", "denied"].includes(i.status)
export const snoozed = (i, now = Date.now()) => !!i.snoozeUntil && Date.parse(i.snoozeUntil) > now
// "Unsorted": where a quick-add lands (POST /api/capture). It needs no entry in config.json; one there wins.
export const UNSORTED = "Unsorted"
const UNSORTED_CFG = { name: UNSORTED, icon: "inbox", color: "#a1a1aa", about: "Things you or an agent added quickly and nobody has sorted yet. Move each one to a folder, finish it, or delete it.", tabs: [{ key: "unsorted", label: "Unsorted", type: "inbox" }] }
export const folderCfg = (cfg, name) => (cfg.folders || []).find((f) => f.name === name) || (name === UNSORTED ? UNSORTED_CFG : { name })
// List types: a type only sets good starting values (config.json tab "type"); whatever the tab says itself wins.
// "view": "checklist" draws a tick in front of every row; the "progress" column of a goal counts its linked items ("3 of 7").
export const OUTCOMES = ["Running", "Done", "Partly", "Failed", "Stopped"] // the outcome of a job row
export const TYPES = {
  todo: { icon: "list-todo", buttons: ["done"], hide: ["done"], view: "checklist" },
  tracker: { icon: "kanban" },
  goal: { icon: "target", buttons: ["done"], hide: ["done"], columns: ["tags", "title", "progress", "age"], phone: "progress" },
  log: { icon: "scroll-text", lines: true },
  // jobs: one row per job an agent does. A row whose "outcome" is Running and that nobody updates any more shows "No update" (see quiet)
  jobs: { icon: "notebook-pen", kind: "one job an agent did", required: ["outcome"], fields: [{ id: "proj", label: "Project" }, { id: "day", type: "date" }, { id: "started" }, { id: "finished" }, { id: "took" }, { id: "outcome", type: "select", options: OUTCOMES }, { id: "result" }, { id: "notes" }], columns: ["title", "proj", "day", "started", "finished", "outcome"], phone: "outcome" },
  chat: { icon: "messages-square" },
  inbox: { icon: "inbox", buttons: ["done"], hide: ["done"], columns: ["tags", "title", "sub", "age"] },
  // records, the way a CRM keeps them: every item is one person, one company or one deal, with typed fields that link to each other
  contacts: { icon: "contact", kind: "one person", fields: [{ id: "email", type: "email" }, { id: "phone", type: "phone" }, { id: "company", type: "link" }, { id: "role" }], columns: ["tags", "title", "company", "email", "age"], phone: "company" },
  companies: { icon: "building-2", kind: "one company", fields: [{ id: "website", type: "url" }, { id: "industry" }, { id: "size", type: "select", options: ["1-10", "11-50", "51-200", "201+"] }], columns: ["tags", "title", "industry", "website", "age"], phone: "industry" },
  deals: { icon: "handshake", kind: "one deal", stages: ["Lead", "Qualified", "Proposal", "Won", "Lost"], fields: [{ id: "value", type: "money" }, { id: "company", type: "link" }, { id: "contact", type: "link" }, { id: "closeDate", label: "Close date", type: "date" }], columns: ["tags", "title", "company", "value", "stage", "age"], phone: "stage" },
}
// ---------- typed fields: what makes an item a record ----------
// A list's "fields" setting: [{id, label, type, options, in, many, currency}]. The value sits on the item under the field's id
// ("email": "ana@acme.com"), so any field can be a column, a filter (GET /api/items?email=…) and a sort key.
// type "link" points at another item (its id is kept; "in": "Folder" or "Folder/list" says where those items live; "many": a list of them).
export const RECORD_TYPES = ["text", "number", "money", "date", "email", "phone", "url", "select", "link"]
const cleanFields = (L) => (Array.isArray(L) ? L : []).filter((F) => F && typeof F === "object" && typeof F.id === "string" && /^[A-Za-z][\w-]*$/.test(F.id))
  .map((F) => ({ ...F, label: typeof F.label === "string" && F.label ? F.label : F.id.charAt(0).toUpperCase() + F.id.slice(1), type: RECORD_TYPES.includes(F.type) ? F.type : "text" }))
// the items an item points at (its link fields, "related", its goal) and the ones that point at it: [{item, via, out}]
export function linked(cfg, d, i) {
  const by = new Map((d.items || []).map((x) => [x.id, x])), out = [], seen = new Set()
  const add = (x, via, o) => { if (x && !x.duplicate_of && x.id !== i.id && !seen.has(x.id + via)) { seen.add(x.id + via); out.push({ item: x, via, out: o }) } }
  const ids = (x, F) => [].concat(x[F.id] ?? []).filter((v) => typeof v === "string")
  for (const F of tabCfg(cfg, i.project, i.tab).fields) if (F.type === "link") for (const id of ids(i, F)) add(by.get(id), F.label, true)
  for (const id of [].concat(i.related ?? [])) add(by.get(id), "Related", true)
  for (const x of d.items || []) {
    if (x.id === i.id || x.duplicate_of) continue
    for (const F of tabCfg(cfg, x.project, x.tab).fields) if (F.type === "link" && ids(x, F).includes(i.id)) add(x, tabCfg(cfg, x.project, x.tab).label, false)
    if ([].concat(x.related ?? []).includes(i.id)) add(x, "Related", false)
  }
  return out
}
// a field's value as short text: a link shows the other item's title, money gets its currency
export function fieldText(d, F, v, titleOf = (id) => (d.items || []).find((x) => x.id === id)?.title) {
  if (v == null || v === "") return ""
  if (F.type === "link") return [].concat(v).map((id) => titleOf(id) || "(gone)").join(", ")
  if (F.type === "money") return (F.currency || "$") + (/^[A-Za-z]/.test(F.currency || "") ? " " : "") + Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })
  return String(v)
}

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
  const P = typeof t.type === "string" && Object.hasOwn(TYPES, t.type) ? TYPES[t.type] : {}
  // a tab with no settings looks like the tab of the same key in another folder (the same icon everywhere); not looked up when the tab has its own
  const like = (typeof t.icon === "string" && typeof t.color === "string" ? null : (cfg.folders || []).flatMap((f) => (Array.isArray(f.tabs) ? f.tabs : [])).find((x) => x && x.key === key)) || {}
  // "lines": every post to this tab is one line on a run item. Only a tab whose config says lines: true works that way.
  // "kind": the one kind of thing the tab holds, in a few words. "required": the fields every item of the tab must have.
  // "unique": a field that names the item (for example "agent"), so the tab holds one item per value.
  const T = { key, label: key.charAt(0).toUpperCase() + key.slice(1), icon: iconName(like.icon) || P.icon || "list", color: (typeof like.color === "string" && like.color) || "#a1a1aa", buttons: [], actions: [], hide: [], stages: [], sections: [], required: [], kind: "", unique: "", lines: false, form: null, view: "", fields: [], ...P, ...(iconName(like.icon) ? { icon: like.icon } : {}), ...t }
  if (typeof T.view !== "string") T.view = ""
  T.fields = cleanFields(T.fields)
  for (const k of ["buttons", "actions", "hide", "stages", "sections", "required"]) if (!Array.isArray(T[k])) T[k] = [] // a wrong shape in config.json must not stop the page
  // "reply": the reply box of an open item: {show, label, placeholder}; placeholder "" keeps the page's own words
  const r = T.reply && typeof T.reply === "object" && !Array.isArray(T.reply) ? T.reply : {}
  T.reply = { show: r.show !== false, label: typeof r.label === "string" && r.label ? r.label : "Reply", placeholder: typeof r.placeholder === "string" ? r.placeholder : "" }
  T.actions = T.actions.filter((a) => a && typeof a === "object" && typeof a.id === "string" && typeof a.label === "string")
  T.sections = T.sections.filter((s) => s && typeof s === "object")
  T.required = T.required.filter((k) => typeof k === "string" && k)
  for (const k of ["kind", "unique"]) if (typeof T[k] !== "string") T[k] = ""
  return T
}
// a list for job rows (the map says "jobLog"): it has the fields "started" and "outcome". A run list ("lines") is not one: its items are made of lines
export const jobLog = (T) => !T.lines && ["started", "outcome"].every((k) => T.fields.some((F) => F.id === k))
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
  const HK = new Map(list.map((i) => [i, hiddenKind(cfg, i, now)])) // every key is worked out once per row, not once per comparison: a tab may hold thousands
  const base = stateOrder(cfg), groups = [...base, ...[...new Set(HK.values())].filter((k) => k && !base.includes(k)).sort()] // a kind not in "states" still gets its own place
  const K = new Map(list.map((i) => { const k = HK.get(i); return [i, [k ? 1 + groups.indexOf(k) : 0, i.pinned ? 0 : 1, i.ask ? 0 : 1, stage(i), nextDate(i, now) || "9999", String(i.updated || i.created || "")]] }))
  return list
    .sort((a, b) => {
      const x = K.get(a), y = K.get(b)
      for (let k = 0; k < 4; k++) if (x[k] !== y[k]) return x[k] - y[k]
      return x[4].localeCompare(y[4]) || y[5].localeCompare(x[5])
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
// ---------- forms: inputs and buttons an agent asks the owner to fill in ----------
// A form = { title?, fields: [...], buttons: [...] }. It sits on an agent's message (POST /api/items, /messages), on a status line
// (PUT /api/status), or on a tab (config.json "form": every item of the tab gets it while no message form is open).
// A field: { id, type, label, options?, required?, value?, placeholder?, min?, max?, step?, text? (info) }.
// A button: { id, label, style? (primary, default, danger), confirm?, skipFields?, move? (a tab key), status? }.
export const FIELD_TYPES = ["text", "textarea", "number", "date", "time", "radio", "select", "multi", "toggle", "rating", "range", "info"]
export const MAX_TABS = 7 // tabs per folder
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i, OPTS = ["radio", "select", "multi"]
const txt = (v, name, max, need = true) => {
  if (v == null || v === "") { if (need) throw new Error(`${name} is required`); return undefined }
  if (typeof v !== "string") throw new Error(`${name} must be a text`)
  if ([...v].length > max) throw new Error(`${name} is too long: at most ${max} characters`)
  return v.trim()
}
const num = (v, name) => { if (v == null) return undefined; if (typeof v !== "number" || !isFinite(v)) throw new Error(`${name} must be a number`); return v }
// Checks a form and returns a clean copy (only the known keys), or throws an Error that says what is wrong.
// statuses: the item statuses a button may set.
export function checkForm(f, statuses = ["open", "done", "approved", "denied", "active"]) {
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error('form must be an object: {"fields":[…],"buttons":[{"id":"ok","label":"OK"}]}')
  const fields = f.fields ?? [], buttons = f.buttons ?? [], seen = new Set()
  if (!Array.isArray(fields) || fields.length > 20) throw new Error("form.fields must be a list of at most 20 fields")
  if (!Array.isArray(buttons) || buttons.length < 1 || buttons.length > 6) throw new Error('form.buttons must be a list of 1 to 6 buttons, for example [{"id":"ok","label":"Confirm"}]')
  const id = (x, what) => { if (typeof x.id !== "string" || !ID.test(x.id)) throw new Error(`${what} id must be a short name (letters, digits, - or _), for example "msg"`); if (seen.has(x.id)) throw new Error(`"${x.id}" is used twice in the form: every field and button needs its own id`); seen.add(x.id); return x.id }
  const out = { fields: [], buttons: [] }
  if (f.title != null) out.title = txt(f.title, "form.title", 80)
  for (const x of fields) {
    if (!x || typeof x !== "object") throw new Error("every field must be an object")
    const name = `field "${x.id}"`, F = { id: id(x, "a field's"), type: x.type }
    if (!FIELD_TYPES.includes(x.type)) throw new Error(`${name}: type must be one of ${FIELD_TYPES.join(", ")}`)
    if (x.type === "info") { F.text = txt(x.text ?? x.label, name + " text", 2000); out.fields.push(F); continue }
    F.label = txt(x.label, name + " label", 80)
    if (OPTS.includes(x.type)) {
      if (!Array.isArray(x.options) || !x.options.length || x.options.length > 30 || !x.options.every((o) => typeof o === "string" && o.trim() && [...o].length <= 80)) throw new Error(`${name}: options must be a list of 1 to 30 short texts`)
      F.options = [...new Set(x.options.map((o) => o.trim()))]
    }
    if (x.required != null) F.required = !!x.required
    for (const k of ["placeholder", "help"]) if (x[k] != null) F[k] = txt(x[k], `${name} ${k}`, 160, false)
    for (const k of ["min", "max", "step"]) if (x[k] != null) F[k] = num(x[k], `${name} ${k}`)
    if (x.type === "rating" && F.max != null && !(Number.isInteger(F.max) && F.max >= 2 && F.max <= 10)) throw new Error(`${name}: max of a rating is 2 to 10`)
    if (x.value !== undefined && x.value !== null) F.value = answerOf(F, x.value, name + " value")
    out.fields.push(F)
  }
  for (const x of buttons) {
    if (!x || typeof x !== "object") throw new Error("every button must be an object")
    const name = `button "${x.id}"`, B = { id: id(x, "a button's"), label: txt(x.label, name + " label", 40) }
    if (x.style != null) { if (!["primary", "default", "danger"].includes(x.style)) throw new Error(`${name}: style must be primary, default or danger`); B.style = x.style }
    if (x.confirm != null) B.confirm = txt(x.confirm, name + " confirm", 160)
    if (x.skipFields != null) B.skipFields = !!x.skipFields
    if (x.move != null) B.move = txt(x.move, name + " move", 60)
    if (x.status != null) { if (!statuses.includes(x.status)) throw new Error(`${name}: status must be one of ${statuses.join(", ")}`); B.status = x.status }
    out.buttons.push(B)
  }
  return out
}
// one answer, checked against its field (throws an Error). "" / null / [] = no answer.
function answerOf(F, v, name = `"${F.label}"`) {
  const no = v == null || v === "" || (Array.isArray(v) && !v.length)
  if (no) return undefined
  switch (F.type) {
    case "text": case "textarea": return txt(v, name, 4000)
    case "number": case "range": case "rating": {
      const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v
      if (typeof n !== "number" || !isFinite(n)) throw new Error(`${name} must be a number`)
      const max = F.type === "rating" ? F.max ?? 5 : F.max, min = F.type === "rating" ? 1 : F.min
      if (F.type === "rating" && !Number.isInteger(n)) throw new Error(`${name} must be a whole number`)
      if ((min != null && n < min) || (max != null && n > max)) throw new Error(`${name} must be between ${min ?? "…"} and ${max ?? "…"}`)
      return n
    }
    case "date": if (typeof v !== "string" || !/^\d{4}-\d\d-\d\d$/.test(v)) throw new Error(`${name} must be a date like 2027-01-31`); return v
    case "time": if (typeof v !== "string" || !/^\d\d:\d\d$/.test(v)) throw new Error(`${name} must be a time like 09:30`); return v
    case "radio": case "select": if (!F.options.includes(v)) throw new Error(`${name} must be one of: ${F.options.join(", ")}`); return v
    case "multi": { const L = Array.isArray(v) ? v : [v]; if (!L.every((o) => F.options.includes(o))) throw new Error(`${name}: pick from ${F.options.join(", ")}`); return [...new Set(L)] }
    case "toggle": if (typeof v !== "boolean") throw new Error(`${name} must be true or false`); return v
  }
  return undefined
}
// The owner's answer to a form: checks every value (required ones unless the button skips the fields) and returns
// { button, values, text }: text is the answer in plain words for the thread. Throws an Error that says what is wrong.
export function answerForm(form, buttonId, values = {}) {
  const b = (form.buttons || []).find((x) => x.id === buttonId)
  if (!b) throw new Error(`no button "${buttonId}" in this form. Buttons: ${(form.buttons || []).map((x) => x.id).join(", ")}`)
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("values must be an object: {fieldId: value}")
  const out = {}, lines = [b.label]
  for (const F of form.fields || []) {
    if (F.type === "info") continue
    const v = b.skipFields ? undefined : answerOf(F, values[F.id])
    if (v === undefined) { if (F.required && !b.skipFields) throw new Error(`"${F.label}" is required`); continue }
    out[F.id] = v
    lines.push(`${F.label}: ${Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : v}`)
  }
  return { button: b, values: out, text: lines.join("\n") }
}
// The open form of an item: the form of the newest agent message until the owner writes after it; else the tab's own form
// (config.json "form"). null when the item is closed or there is none. from: "message" or "tab".
export function form(cfg, i) {
  if (closed(i)) return null
  const t = (i.thread || []).filter((x) => !x.auto).sort(byDate), m = [...t].reverse().find((x) => x.by !== OWNER)
  if (m && m.form && !t.slice(t.indexOf(m) + 1).some((x) => x.by === OWNER)) return { ...m.form, from: "message" }
  const T = tabCfg(cfg, i.project, tabOf(cfg, i))
  if (T.form && typeof T.form === "object") { try { return { ...checkForm(T.form), from: "tab" } } catch { return null } } // a wrong form in config.json shows nothing, never breaks the page
  return null
}
// The open form of a status line: its form until the owner answers it (an answer after the form was set).
export const statusForm = (s) => (s && s.form && !(s.answers || []).some((a) => a.date >= (s.formAt || "")) ? s.form : null)
// A form a row can answer with one click: no field to fill in and one primary button. That button, or null.
export function quickButton(f) {
  if (!f || (f.fields || []).some((x) => x.type !== "info")) return null
  return (f.buttons || []).find((b) => b.style === "primary" && !b.confirm) || null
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
const LABEL = { progress: "Progress", tags: "Tags", title: "Title", sub: "Note", due: "Due", date: "Date", when: "Date", age: "Age", amount: "Amount", earned: "Earned", where: "Where", stage: "Stage", agents: "Agents", updates: "Updates", lastRun: "Last run", result: "Result", sites: "Sites" }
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
  mention: { icon: "at-sign", color: "orange", name: "Mentions you", meaning: "An agent asked you to look at this" },
  working: { icon: "loader", color: "muted", name: "Being worked on", meaning: "An agent has claimed it" },
  stuck: { icon: "triangle-alert", color: "orange", name: "Stuck", meaning: "An agent claimed it and its time ran out with no hand-over" },
  quiet: { icon: "clock-alert", color: "orange", name: "No update", meaning: "Not finished, and no agent has updated it for a while. The agents check it; you do not have to" },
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
    mention: (i.waiting || []).includes(OWNER) && !i.ask, working: !!claimOf(i, now), stuck: stuck(i, now) && !closed(i) && !quiet(cfg, i, now), quiet: quiet(cfg, i, now),
  }
  const c = i.claim || {}
  return markKey(cfg).filter((m) => on[m.key]).map((m) => (m.key === "working" ? { ...m, meaning: `${c.by} is working on it${c.note ? ": " + c.note : ""}` } : m.key === "stuck" ? { ...m, meaning: `${c.by} claimed it and the time ran out with no hand-over` } : m.key === "quiet" ? { ...m, meaning: `${m.meaning}. Last update ${Math.floor((now - lastSign(i)) / 36e5)} h ago, by ${holder(i)}` } : m))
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

// ---------- the number beside a folder, chosen by the owner (config.json folder "badge") ----------
// badge: { count: [<what>…], tabs: [<tab keys>], label: "short meaning" }. The conditions are OR-ed; an item counts if it matches any.
// what: asking, unread, pending, open, all, due-soon, stage:<name>, tag:<name>. "none" or [] = no number. Default: ["asking"] (waiting on the owner).
// Hidden items and merged items never count. The server, the page and the tests all use this one function.
// "agent" (alone): the number is the one an agent sets with PUT /api/badge, for anything the other words cannot say.
export const BADGE_WORDS = ["asking", "unread", "pending", "open", "all", "due-soon", "agent"]
export const badgeWhat = (w) => typeof w === "string" && (BADGE_WORDS.includes(w) || /^(stage|tag):\S.{0,59}$/.test(w))
const BADGE_NAME = { asking: "Waiting on you", unread: "Unread", pending: "Waiting on the agents", open: "Open", all: "Everything", "due-soon": "Due soon", agent: "Set by the agent" }
export function badge(cfg, d, folder, now = Date.now()) {
  const b = folderCfg(cfg, folder).badge, o = b && typeof b === "object" && !Array.isArray(b) ? b : {}
  const none = o.count === "none" || (Array.isArray(o.count) && !o.count.length)
  const count = none ? [] : Array.isArray(o.count) && o.count.filter(badgeWhat).length ? o.count.filter(badgeWhat) : ["asking"]
  const tabsOnly = Array.isArray(o.tabs) ? o.tabs.filter((k) => typeof k === "string" && k) : []
  const is = {
    asking: (i) => !!i.ask, unread: (i) => !!i.unread, pending: (i) => !!i.pending, open: (i) => !closed(i), all: () => true,
    "due-soon": (i) => { const n = nextDate(i, now); return !!n && Date.parse(n) - now < 7 * 864e5 && !closed(i) },
  }
  const test = (w, i) => w.startsWith("stage:") ? lc(i.stage) === lc(w.slice(6)) : w.startsWith("tag:") ? (i.tags || []).includes(w.slice(4)) : is[w](i)
  const n = count.includes("agent") ? ((d.badges || []).find((x) => x.project === folder)?.n ?? 0) : count.length ? (d.items || []).filter((i) => i.project === folder && !i.duplicate_of && (!tabsOnly.length || tabsOnly.includes(tabOf(cfg, i))) && !hidden(cfg, i, now) && count.some((w) => test(w, i))).length : 0
  const label = typeof o.label === "string" && o.label.trim() ? o.label.trim() : o.count === undefined || !count.length ? BADGE_NAME.asking : count.map((w) => BADGE_NAME[w] || w.replace(":", " ")).join(", ")
  return { n, label, asking: count.includes("asking") }
}

// ---------- the safety net: unfinished work that nobody updates any more ("No update") ----------
// A job row is an item with an "outcome": "Running" until its agent finishes it (Done, Partly, Failed, Stopped). Worked out when read, never stored.
// config.json "quietHours": after how many hours without a sign of life (default 6: longer than a normal long job; 0 = never).
export const QUIET_HOURS = 6
export const quietHours = (cfg) => (Number.isFinite(cfg.quietHours) && cfg.quietHours >= 0 ? cfg.quietHours : QUIET_HOURS)
export const isJob = (i) => typeof i.outcome === "string" && !!i.outcome.trim()
export const running = (i) => lc(i.outcome) === "running"
export const finished = (i) => closed(i) || (isJob(i) && !running(i))
export const unfinished = (i) => !i.duplicate_of && !i.archived && !i.ignored && !finished(i) && (running(i) || !!i.claim)
// The last sign of life, in ms: the newest change, message or claim of any agent. What the owner did last does not count.
// ponytail: a move or a new title by the owner does count (it leaves no mark of its own); store an agent's own time if that ever matters.
export const lastSign = (i) => Math.max(0, ...[i.created, i.handledAt, i.claim?.at, i.userAt && i.userAt === i.updated ? "" : i.updated, ...(i.thread || []).filter((m) => m.by !== OWNER).map((m) => m.date)].map((t) => Date.parse(t)).filter((t) => t > 0))
export const quiet = (cfg, i, now = Date.now()) => unfinished(i) && !claimOf(i, now) && quietHours(cfg) > 0 && now - lastSign(i) > quietHours(cfg) * 36e5
export const holder = (i) => (running(i) ? i.by : i.claim?.by) || "Agents" // whose unfinished work it is
// What an agent should look at beside its queue: [{ item, row, ask, quiet, mine }]. row: its own unfinished job row; ask: its own question that is
// still open; else a quiet row of someone else in a folder it works in (the 5 newest). The caller says what to do about each.
export function loose(cfg, d, name, now = Date.now()) {
  const me = (n) => lc(n) === lc(name), here = new Map(), works = (f) => { if (!here.has(f)) here.set(f, agentRules(d, f).some((a) => me(a.agent))); return here.get(f) }
  const mine = [], others = []
  for (const i of d.items || []) {
    if (i.duplicate_of || i.archived || i.ignored || (!i.ask && !unfinished(i))) continue
    const row = running(i) && unfinished(i) && me(i.by), ask = !!i.ask && me([...(i.thread || [])].reverse().find((m) => m.ask && m.by !== OWNER)?.by ?? i.by), q = quiet(cfg, i, now)
    if (row || ask) mine.push({ item: i, row, ask, quiet: q, mine: true })
    else if (q && !me(holder(i)) && works(i.project)) others.push({ item: i, row: false, ask: false, quiet: true, mine: false })
  }
  const old = (a, b) => lastSign(a.item) - lastSign(b.item)
  return [...mine.sort(old), ...others.sort(old).slice(-5)]
}

// ---------- people and agents: who an item waits on, claims, the two queues ----------
// A claim: { by, at, until, minutes, note }. It is alive until "until"; one that ran out with no release is "stuck".
export const claimOf = (i, now = Date.now()) => (i.claim && Date.parse(i.claim.until) > now ? i.claim : null)
export const stuck = (i, now = Date.now()) => !!i.claim && !claimOf(i, now)
const isAgent = (n) => typeof n === "string" && !!n.trim() && n !== OWNER && !/^agents?$/i.test(n.trim())
// every agent name the inbox knows (all folders): anyone who wrote, made an item, has rules or is assigned
export function actors(d) {
  const names = new Map(), add = (n) => { if (isAgent(n) && !names.has(lc(n))) names.set(lc(n), n.trim()) }
  for (const a of Array.isArray(d.agents) ? d.agents : []) add(a?.agent)
  for (const i of d.items || []) { add(i.by); add(i.agent); add(i.assignee); for (const m of i.thread || []) add(m.by) }
  return [...names.values()].sort((a, b) => a.localeCompare(b))
}
// Who an item waits on. you: "asked" (a question or form), "mentioned" (a message to you), "assigned" (yours to finish) or "".
// agents: the names it waits on (your message nobody handled yet, a mention, an item assigned to an agent). since: from when.
// folderAgents: the agents of the item's folder (agentRules), for a message of yours on an item no agent owns.
export function waitsOn(cfg, d, i, folderAgents = [], now = Date.now()) {
  const w = Array.isArray(i.waiting) ? i.waiting : [], off = !!i.duplicate_of || hidden(cfg, i, now)
  const you = off ? "" : i.ask ? "asked" : w.includes(OWNER) ? "mentioned" : i.assignee === OWNER && !closed(i) ? "assigned" : ""
  const agents = new Set(w.filter(isAgent))
  if (i.pending && !i.duplicate_of) for (const n of isAgent(i.assignee) ? [i.assignee] : isAgent(i.by) ? [i.by] : folderAgents) agents.add(n)
  if (isAgent(i.assignee) && !closed(i) && !i.ask && !off) agents.add(i.assignee)
  return { you, agents: [...agents], since: (i.pending && i.userAt) || i.updated || i.created || "", why: i.pending ? "you " + (i.userDid || "wrote") : w.some(isAgent) ? "mentioned" : "assigned" }
}
// The two queues of Home, oldest first: you = waiting on the owner, agents = waiting on an agent (with who, and the claim).
export function queues(cfg, d, now = Date.now()) {
  const FA = new Map(), fa = (f) => { if (!FA.has(f)) FA.set(f, agentRules(d, f).map((a) => a.agent)); return FA.get(f) }
  const you = [], agents = []
  for (const i of d.items || []) {
    if (i.duplicate_of || (!i.ask && !i.pending && !i.assignee && !i.waiting && !i.claim)) continue // nothing waits: the usual case, kept cheap
    const w = waitsOn(cfg, d, i, i.pending ? fa(i.project) : [], now), c = claimOf(i, now)
    if (w.you) you.push({ item: i, why: w.you, since: w.since })
    if (w.agents.length || c || (stuck(i, now) && !closed(i))) agents.push({ item: i, who: c ? [c.by] : w.agents.length ? w.agents : [i.claim.by], why: w.why, since: w.since, working: !!c, stuck: stuck(i, now), note: i.claim?.note || "", nudged: !!i.nudgedAt })
  }
  const old = (a, b) => String(a.since).localeCompare(String(b.since))
  return { you: you.sort(old), agents: agents.sort(old) }
}
// What waits on one actor, oldest first (a nudged item first). The page asks for "You", an agent for its own name: the same shape.
// An agent does not get an item another agent has a live claim on, or one the owner snoozed.
export function inbox(cfg, d, name, now = Date.now()) {
  const q = queues(cfg, d, now)
  if (name === OWNER) return q.you
  const c = (i) => claimOf(i, now)
  return q.agents.filter((x) => x.who.some((n) => lc(n) === lc(name))).filter((x) => !(c(x.item) && lc(c(x.item).by) !== lc(name)) && !(snoozed(x.item, now) && !x.item.pending))
    .sort((a, b) => (b.nudged ? 1 : 0) - (a.nudged ? 1 : 0))
}
// The one chip of a row or an open item: with you, worked on by <agent>, stuck, or with <agent>. null when nothing waits.
export function chip(cfg, d, i, folderAgents = [], now = Date.now()) {
  const c = claimOf(i, now), w = waitsOn(cfg, d, i, folderAgents, now)
  if (w.you) return { kind: "you", label: "With you", color: "orange" }
  if (c) return { kind: "working", label: "Worked on by " + c.by, color: "muted", note: c.note || "", until: c.until }
  if (quiet(cfg, i, now)) return { kind: "quiet", label: "No update (" + holder(i) + ")", color: "orange" }
  if (stuck(i, now) && !closed(i)) return { kind: "stuck", label: "Stuck (" + i.claim.by + ")", color: "orange" }
  if (w.agents.length) return { kind: "agent", label: "With " + (w.agents.length > 2 ? w.agents.slice(0, 2).join(", ") + " +" + (w.agents.length - 2) : w.agents.join(", ")), color: "muted" }
  return null
}
// A goal counts the items that point at it with "parent": { done, total } ("3 of 7"). Nobody types a number.
export function progress(d, i) { // ponytail: one scan of the items per goal row; index by parent when a goal list passes a few hundred rows
  const kids = (d.items || []).filter((x) => x.parent === i.id && !x.duplicate_of)
  return { done: kids.filter(closed).length, total: kids.length }
}
