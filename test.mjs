// Runs the server on a temp folder and checks the data-driven board end to end. Usage: node test.mjs
// Covers: table columns, tag icons (with colour, the "tag" fallback, at most 10 per row, "maxIcons"), at most 10 tags per item on every write route (no tag twice) and "about" text from config.json (with their fallbacks),
// a new folder and tab appear from data alone, counts equal their lists, the owner <-> agent loop,
// run items, the old routes of older agents, an old config.json with keys that mean nothing now, the import route, safety (two writes at once, odd input, a broken data file) and the token.
// Open questions: the "Asks you" mark stays on the item in its own tab and clears when the owner answers; no tab or folder name has a meaning of its own (any name works).
// Agent rules: before / after saved through PUT /api/agents/<folder>/<agent>, read back, in the data and the help page. The page has no New button and calls no route that adds an item.
// Status lines: at most 3 per folder (the exact refusal), update by id, delete, who may delete, bad input, the days left.
// One kind of thing per tab (optional config): required fields, one item per agent, fixed tabs, tabs a folder gave up, on every write route.
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import assert from "node:assert/strict"
import * as M from "./model.mjs"

const code = new URL(".", import.meta.url).pathname
const cfg = JSON.parse(fs.readFileSync(code + "config.example.json", "utf8"))
cfg.blockedLinkPatterns = ["messenger\\.com"]

// ----- the table settings: columns, tag icons, status marks and the folder's "about" text. Pure functions, no server. -----
{
  const keys = (cols) => cols.map((c) => c.key), phone = (cols) => cols.filter((c) => c.phone).map((c) => c.key)
  const c = { folders: [{ name: "F", about: "What F is for", run: "By hand", tabs: [
    { key: "alpha", label: "Alpha", about: "Only what you must do", columns: ["tags", "title", { key: "sub", label: "Note", width: "40%" }, "due", "age"], phone: "due" },
    { key: "beta", columns: ["title", "lastRun"], sections: [{ key: "rules", columns: ["tags", "title", "age"] }, { key: "plain" }] },
    { key: "odd", columns: ["title", 7, null, { label: "no key" }, "madeUp"] }, { key: "empty", columns: [] }, { key: "log", lines: true }, { key: "gamma", lines: true, phone: "agents" }] }],
    tags: { Old: "octagon-x", New: { icon: "key-round", meaning: "You need to sign in" }, Half: { meaning: "no icon given" }, Stop: { icon: "octagon-x", color: "red", meaning: "Stuck" },
      Emoji: { emoji: "🔑", meaning: "an entry from before the icons" }, Bad: { icon: "<b>not a name</b>", color: "pink" } }, marks: { ask: { icon: "hand" }, reply: "mail", soon: { color: "red" } } }
  // columns: from the tab's settings, else a default
  assert.deepEqual(keys(M.columns(c, "F", "alpha")), ["tags", "title", "sub", "due", "age"], "a tab's columns come from config.json, in order")
  assert.deepEqual(M.columns(c, "F", "alpha")[2], { key: "sub", label: "Note", width: "40%", phone: false }, "a column may carry its own label and width")
  assert.deepEqual(M.columns(c, "F", "alpha").map((x) => x.label), ["Tags", "Title", "Note", "Due", "Age"], "known columns get a heading by themselves")
  assert.deepEqual(phone(M.columns(c, "F", "alpha")), ["tags", "title", "due"], "a phone keeps tags, title and the one column the tab names")
  assert.deepEqual(keys(M.columns(c, "F", "never-configured")), ["tags", "title", "date", "age"], "a tab without settings: tags, title, date, age")
  assert.deepEqual(phone(M.columns(c, "F", "never-configured")), ["tags", "title", "age"], "…and a phone keeps the last column")
  assert.deepEqual(keys(M.columns(c, "Unknown Folder", "x")), ["tags", "title", "date", "age"], "a folder without settings gets the same default")
  assert.deepEqual(keys(M.columns(c, "F", "empty")), ["tags", "title", "date", "age"], "an empty columns list counts as no setting")
  assert.deepEqual(keys(M.columns(c, "F", "log")), ["tags", "when", "title", "agents", "updates"], "a run tab without settings: tags, date, title, agents, updates")
  assert.deepEqual(phone(M.columns(c, "F", "log")), ["tags", "when", "title"], "…and a phone keeps the date")
  assert.deepEqual(phone(M.columns(c, "F", "gamma")), ["tags", "title", "agents"], "phone works without a columns setting too")
  assert.deepEqual(M.columns(c, "F", "odd").map((x) => [x.key, x.label]), [["title", "Title"], ["madeUp", "MadeUp"]], "odd entries are dropped; an unknown name is a field of the item")
  const junk = { folders: [{ name: "F", tabs: [{ key: "t", columns: [null, { label: "no key" }, 7] }, { key: "p", columns: ["title", "constructor"] }] }], marks: { ask: { key: "pinned", icon: "", name: 7, color: "pink" }, soon: null, reply: "not a name!", constructor: "x" } }
  assert.deepEqual(keys(M.columns(junk, "F", "t")), ["tags", "title", "date", "age"], "a columns list with nothing usable in it counts as no setting: rows never lose all their cells")
  assert.deepEqual(M.columns(junk, "F", "p").map((x) => x.label), ["Title", "Constructor"], "a column may have any name")
  assert.deepEqual(M.markKey(junk).map((m) => [m.key, m.icon, m.color, m.name]), M.markKey({}).map((m) => [m.key, m.icon, m.color, m.name]), "odd values in marks change nothing")
  assert.deepEqual(keys(M.columns(c, "F", "beta", "rules")), ["tags", "title", "age"], "a section may have its own columns")
  assert.deepEqual(keys(M.columns(c, "F", "beta", "plain")), ["title", "lastRun"], "a section without them uses the tab's")
  assert.deepEqual(keys(M.columns(c, "F", "beta", "no-such-section")), ["title", "lastRun"])
  // tags: icon, colour and meaning from the map; the grey "tag" icon when a tag has no entry or no usable icon
  assert.deepEqual(M.tagInfo(c, "New"), { name: "New", icon: "key-round", color: "muted", meaning: "You need to sign in" }, "no colour given: grey")
  assert.deepEqual(M.tagInfo(c, "Stop"), { name: "Stop", icon: "octagon-x", color: "red", meaning: "Stuck" })
  assert.deepEqual(M.tagInfo(c, "Old"), { name: "Old", icon: "octagon-x", color: "muted", meaning: "" }, "the short form (just the icon name) works")
  assert.deepEqual(M.tagInfo(c, "Never heard of"), { name: "Never heard of", icon: "tag", color: "muted", meaning: "" }, "a tag with no entry gets the grey tag icon")
  assert.equal(M.tagInfo(c, "Half").icon, "tag"); assert.equal(M.tagInfo(c, "constructor").icon, "tag", "a tag may have any name")
  assert.deepEqual(M.tagInfo(c, "Emoji"), { name: "Emoji", icon: "tag", color: "muted", meaning: "an entry from before the icons" }, "an old emoji entry shows the tag icon, never the emoji")
  assert.deepEqual([M.tagInfo(c, "Bad").icon, M.tagInfo(c, "Bad").color], ["tag", "muted"], "an icon that is not a name, or a colour that is not one of the four, falls back")
  assert.equal(M.tagInfo({}, "x").icon, "tag", "no tags map at all")
  const d = { items: [
    { id: "a", project: "F", tab: "alpha", title: "A", by: "x", tags: ["Mystery", "New"] }, { id: "b", project: "F", tab: "alpha", title: "B", by: "x", tags: ["New"] },
    { id: "dup", project: "F", tab: "alpha", title: "D", by: "x", tags: ["Gone"], duplicate_of: "a" }, { id: "o", project: "Other", tab: "t", title: "O", by: "x", tags: ["Elsewhere"] },
    { id: "ag", project: "Other", tab: "beta", title: "bot-1", agent: "bot-1", sub: "Does things", by: "x" }, { id: "ag2", project: "Other", tab: "beta", title: "bot-2", agent: "bot-2", by: "x", archived: true }] }
  assert.deepEqual(M.tagKey(c, d, "F").map((t) => [t.name, t.icon, t.used]), [["New", "key-round", true], ["Mystery", "tag", true], ["Old", "octagon-x", false], ["Half", "tag", false], ["Stop", "octagon-x", false], ["Emoji", "tag", false], ["Bad", "tag", false]],
    "the key: tags this folder uses first (most used first, a tag with no entry still listed), then the rest of the map")
  assert.deepEqual(M.tagKey(c, d, "Other").filter((t) => t.used).map((t) => t.name), ["Elsewhere"]); assert.deepEqual(M.tagKey({}, { items: [] }, "F"), [])
  // status marks: icons that sit with the tags; config.json may change them
  const soon = new Date(Date.now() + 2 * 864e5).toLocaleDateString("en-CA"), far = new Date(Date.now() + 30 * 864e5).toLocaleDateString("en-CA")
  assert.deepEqual(M.marks(c, { pinned: true, ask: true, unread: true, dates: [{ date: soon }] }).map((m) => m.key), ["pinned", "ask", "soon"], "a question outranks the plain reply mark")
  assert.deepEqual(M.marks(c, { unread: true, pending: true, dates: [{ date: far }] }).map((m) => m.icon), ["mail", "bot"], "a date far away is no mark; a plain icon name in marks works")
  assert.deepEqual(M.marks(c, { status: "done", dates: [{ date: soon }] }), [], "a closed item is not due soon")
  assert.deepEqual(M.marks(c, { ignored: true, archived: true, snoozeUntil: "2999-01-01T00:00:00Z" }).map((m) => m.key), ["snoozed", "ignored", "archived"])
  assert.equal(M.markKey(c).find((m) => m.key === "ask").icon, "hand"); assert.deepEqual([M.markKey(c).find((m) => m.key === "ask").name, M.markKey(c).find((m) => m.key === "ask").color], ["Asks you", "orange"], "config changes only what it names")
  assert.deepEqual([M.markKey(c).find((m) => m.key === "soon").icon, M.markKey(c).find((m) => m.key === "soon").color], ["calendar-clock", "red"], "…a colour alone too")
  assert.equal(M.markKey({}).length, 8); assert.ok(M.markKey({}).every((m) => /^[a-z-]+$/.test(m.icon) && m.name && m.meaning), "every mark has an icon, a name and a meaning without any config")
  assert.deepEqual(M.markKey({}).filter((m) => m.color !== "muted").map((m) => [m.key, m.icon, m.color]), [["ask", "circle-help", "orange"], ["soon", "calendar-clock", "orange"], ["reply", "message-circle", "green"]], "colour only for what needs attention")
  // the icons of a row: at most 10 (the "maxIcons" setting), the most important first (asks you, a coloured tag, due soon, new reply, then the rest), "+N" for the others
  const busy = { pinned: true, ask: true, pending: true, dates: [{ date: soon }], tags: ["New", "Stop", "Mystery"] }
  assert.deepEqual(M.rowIcons({ tags: c.tags }, busy).all.map((x) => x.name), ["Asks you", "Stop", "Due soon", "Pinned", "New", "Mystery"])
  let ri = M.rowIcons({ tags: c.tags }, busy)
  assert.deepEqual([ri.show.map((x) => x.icon), ri.more], [["circle-help", "octagon-x", "calendar-clock", "pin", "key-round", "tag"], 0], "6 icons fit in the 10: all show, no +N")
  ri = M.rowIcons({ tags: c.tags, maxIcons: 5 }, busy)
  assert.deepEqual([ri.show.map((x) => x.icon), ri.more], [["circle-help", "octagon-x", "calendar-clock", "pin", "key-round"], 1], "with the limit at 5: 5 icons and +1")
  const many = { pinned: true, ask: true, pending: true, dates: [{ date: soon }], tags: ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "Stop"] } // asks you, due soon, pinned + 10 tags = 13 icons (a question hides the "with the agents" mark)
  ri = M.rowIcons({ tags: c.tags }, many)
  assert.deepEqual([ri.show.length, ri.more, ri.show.slice(0, 4).map((x) => x.name)], [10, 3, ["Asks you", "Stop", "Due soon", "Pinned"]], "more than 10 icons: the 10 most important and +3")
  assert.equal(M.maxIcons({}), 10); assert.equal(M.maxIcons({ maxIcons: 3 }), 3); assert.equal(M.maxIcons({ maxIcons: "x" }), 10, "a wrong setting falls back to 10")
  // the tags an item may keep: no tag twice, at most 10; over that the coloured ones stay first, then the others in their order
  const nums = (n) => Array.from({ length: n }, (_, k) => "t" + (k + 1))
  assert.deepEqual(M.capTags({ tags: c.tags }, ["a", "b", "a", "c", "b"]), ["a", "b", "c"], "a tag that is there twice is kept once")
  assert.deepEqual(M.capTags({ tags: c.tags }, nums(10)), nums(10), "10 tags stay as they are")
  assert.deepEqual(M.capTags({ tags: c.tags }, [...nums(11), "Stop"]), [...nums(9), "Stop"], "over 10: the coloured tag stays, the last grey ones go")
  assert.deepEqual(M.capTags({ tags: c.tags, maxIcons: 2 }, ["a", "Stop", "b"]), ["a", "Stop"]); assert.deepEqual(M.capTags({}, undefined), [])
  assert.equal(M.rowIcons({ tags: c.tags, maxIcons: 2 }, busy).more, 4, "the setting changes the limit")
  ri = M.rowIcons({ tags: c.tags }, { unread: true, dates: [{ date: soon }], tags: ["New"] })
  assert.deepEqual([ri.show.map((x) => x.name), ri.more], [["Due soon", "New reply", "New"], 0], "due soon comes before a new reply, grey tags last")
  assert.deepEqual([M.rowIcons({}, { tags: ["A", "B"] }).show.map((x) => x.icon), M.rowIcons({}, { tags: ["A", "B"] }).more], [["tag", "tag"], 0], "icons within the limit: no +N")
  assert.deepEqual(M.rowIcons({}, {}), { all: [], show: [], more: 0 }, "nothing to show")
  assert.deepEqual(M.rowIcons({ tags: c.tags }, busy, 2, Date.now(), false).all.map((x) => x.key), ["ask", "soon", "pinned"], "a tab without a tags column shows only the status marks")
  assert.ok(M.rowIcons({ tags: c.tags }, busy).all.every((x) => x.icon && x.name), "every icon has a name to show on hover")
  // about: the folder's text, one line per tab, and its agents; all optional
  let a = M.about(c, d, "F")
  assert.equal(a.about, "What F is for"); assert.equal(a.run, "By hand")
  assert.deepEqual(a.tabs.slice(0, 2).map((t) => [t.label, t.about]), [["Alpha", "Only what you must do"], ["Beta", ""]], "a tab without an about line still shows")
  assert.deepEqual(a.agents, [])
  a = M.about(c, d, "Other")
  assert.equal(a.about, ""); assert.equal(a.run, "", "a folder without about text gets empty text, not an error")
  assert.deepEqual(a.tabs.map((t) => t.key), ["beta", "t"], "…and still lists its tabs"); assert.deepEqual(a.agents.map((i) => i.agent), ["bot-1"], "…and its agents (not the hidden ones)")
  assert.deepEqual(M.about({}, { items: [] }, "Nothing"), { about: "", run: "", status: [], maxStatus: 3, tabs: [], agents: [], rules: [], places: [] })
  assert.deepEqual(M.tabCfg(c, "F", "x").buttons, [], "a tab without settings has no Done button")
  const wrong = { folders: [{ name: "F", tabs: [{ key: "t", columns: "nope", sections: "nope", buttons: "done", hide: 7, stages: null }, { key: "u", sections: [null, "x", { key: "ok" }] }] }] }
  assert.deepEqual([M.tabCfg(wrong, "F", "t").sections, M.tabCfg(wrong, "F", "t").buttons, M.tabCfg(wrong, "F", "t").hide, M.tabCfg(wrong, "F", "t").stages], [[], [], [], []], "settings of the wrong shape count as not set")
  assert.deepEqual(M.tabCfg(wrong, "F", "u").sections, [{ key: "ok" }]); assert.deepEqual(keys(M.columns(wrong, "F", "t", "s")), ["tags", "title", "date", "age"])
  assert.equal(M.rows(wrong, { items: [{ id: "1", project: "F", tab: "t", title: "x" }] }, "F", "t").length, 1, "…and the rows still show")
  // status lines: at most 3 per folder, the days left worked out now, orange in the last week
  {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA")
    const line = (id, x = {}) => ({ project: "S", id, label: id, value: "v", tone: "muted", by: "a", ...x })
    assert.deepEqual([M.maxStatus({}), M.maxStatus({ maxStatusLines: 2 }), M.maxStatus({ maxStatusLines: 9 }), M.maxStatus({ maxStatusLines: 0 }), M.maxStatus({ maxStatusLines: "2" })], [3, 2, 3, 3, 3], "the setting may lower the limit; it can never go over 3")
    assert.deepEqual([M.daysLeft(day(0)), M.daysLeft(day(28)), M.daysLeft(day(-2))], [0, 28, -2], "days left: today is 0, a past date is below 0")
    const sd = { status: [line("a"), line("goal", { date: day(28) }), line("other-folder", { project: "T" }), line("soon", { date: day(7) }), line("fourth")] }
    let L = M.statusLines({}, sd, "S")
    assert.deepEqual(L.map((x) => x.id), ["a", "goal", "soon"], "the lines of this folder only, in the order they were added, never more than 3")
    assert.deepEqual(L.map((x) => [x.daysLeft, x.toneNow]), [[undefined, "muted"], [28, "muted"], [7, "orange"]], "a line with a date gets the days left; grey turns orange 7 days before")
    assert.ok(!("daysLeft" in L[0]), "no date: no countdown")
    assert.equal(M.statusLines({ maxStatusLines: 1 }, sd, "S").length, 1)
    L = M.statusLines({}, { status: [line("r", { tone: "red", date: day(2) }), line("g", { tone: "green", date: day(40) }), line("odd", { tone: "pink", date: "soon" })] }, "S")
    assert.deepEqual(L.map((x) => [x.tone, x.toneNow, "daysLeft" in x]), [["red", "red", true], ["green", "green", true], ["muted", "muted", false]], "a line's own colour stays; an odd tone is grey, an odd date is no date")
    assert.equal(M.statusLines({}, { status: [line("p", { date: day(-1) })] }, "S")[0].toneNow, "orange", "a date that has passed is flagged too")
    assert.deepEqual([M.statusLines({}, {}, "S"), M.statusLines({}, { status: "x" }, "S"), M.statusLines({}, { status: [null, 7] }, "S")], [[], [], []], "no lines, or a wrong shape: nothing to show, no error")
    assert.deepEqual(M.about({}, sd, "S").status.map((x) => x.id), ["a", "goal", "soon"], "the info panel gets the folder's lines")
    assert.deepEqual(M.about({ folders: [{ name: "S", places: [{ label: "Goal", path: "/x/GOAL.md" }, { label: "no path" }, null] }] }, sd, "S").places, [{ label: "Goal", path: "/x/GOAL.md" }], "…and where its files are kept")
  }
  // one kind of thing per tab: what a tab needs, and what an item lacks
  {
    const kc = { folders: [{ name: "K", tabs: [{ key: "alpha", required: ["title", "text"] }, { key: "ideas", required: ["title", "stage"], stages: ["New", "Trying"] }, { key: "products", required: ["title", "where"] },
      { key: "beta", kind: "one item per agent", required: ["agent", "sub", "lastRun", "lastResult"], unique: "agent" }, { key: "runs", lines: true }, { key: "odd", required: "title", kind: 7, unique: {} }, { key: "nostage", required: ["stage"] }] }] }
    assert.deepEqual(M.missing(kc, { project: "K", tab: "alpha", title: "T" }), ["text"], "text = the item has a first message")
    assert.deepEqual(M.missing(kc, { project: "K", tab: "alpha", title: "T", thread: [{ text: "  " }] }), ["text"]); assert.deepEqual(M.missing(kc, { project: "K", tab: "alpha", title: "T", thread: [{ text: "why" }] }), [])
    assert.deepEqual(M.missing(kc, { project: "K", tab: "beta", agent: "bot", sub: " " }), ["sub", "lastRun", "lastResult"], "an empty text counts as missing")
    assert.deepEqual(M.missing(kc, { project: "K", tab: "plain", title: "" }), [], "a tab without the setting asks for nothing")
    assert.deepEqual([M.tabCfg(kc, "K", "odd").required, M.tabCfg(kc, "K", "odd").kind, M.tabCfg(kc, "K", "odd").unique, M.tabCfg(kc, "K", "beta").unique], [[], "", "", "agent"], "settings of the wrong shape count as not set")
  }
  console.log("ok: columns (settings, defaults, phone, sections), status lines (at most 3, days left, colour), one kind per tab (required fields), tag icons with colour and the tag-icon fallback, tag key, status marks, at most 10 icons per row, at most 10 tags without repeats, about text and its fallback")
}

async function boot(port, extra = {}, data) {
  const dir = fs.mkdtempSync(os.tmpdir() + "/inbox-")
  fs.writeFileSync(dir + "/config.json", JSON.stringify({ ...cfg, ...extra }))
  if (data !== undefined) fs.writeFileSync(dir + "/data.json", data)
  const p = spawn("node", [code + "server.mjs"], { env: { ...process.env, DATA_DIR: dir, PORT: String(port) }, stdio: "ignore" })
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${port}/api/config`); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  return { p, dir, base: `http://localhost:${port}` }
}
const call = (base, method, path, body, headers = {}) =>
  fetch(base + path, { method, body: body && JSON.stringify(body), headers }).then(async (r) => ({ code: r.status, json: await r.json().catch(() => null), headers: r.headers }))
// a request sent by hand: the body goes in two halves with a pause between them (a slow agent, or a letter cut in two by the network)
const slow = (port, method, path, body, gap = 300, inLetter = false) => new Promise((ok) => {
  const buf = Buffer.from(body === undefined ? "" : JSON.stringify(body)), s = net.connect(port, "127.0.0.1")
  let cut = buf.length >> 1
  if (inLetter) { while ((buf[cut] & 0xc0) !== 0x80) cut++; assert.equal(buf[cut] & 0xc0, 0x80, "the cut is inside a letter") } // a byte 10xxxxxx is the middle of a letter
  let got = ""; s.on("data", (c) => (got += c)); s.on("error", () => {}); s.on("close", () => ok(Number(got.split(" ")[1]) || 0))
  s.write(`${method} ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nContent-Length: ${buf.length}\r\nConnection: close\r\n\r\n`); s.write(buf.subarray(0, cut))
  setTimeout(() => s.end(buf.subarray(cut)), gap)
})
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// ----- open questions, the order of a tab, what to do next (pure functions): no tab or key has a meaning of its own -----
{
  const c = { folders: [{ name: "F", tabs: [{ key: "tab-one", label: "Tab one", hide: ["done"] }, { key: "tab-two", label: "Tab two" }] }] }
  const ag = (text, extra = {}) => ({ date: "2026-12-01T00:00:00Z", by: "Agents", text, ...extra }), me = (text) => ({ date: "2026-12-02T00:00:00Z", by: "You", text })
  const items = [
    { id: "plain", project: "F", tab: "tab-one", status: "open", thread: [ag("Sign in to X")] },
    { id: "iWrote", project: "F", tab: "tab-one", status: "open", thread: [ag("Sign in to X"), me("I signed in")] },
    { id: "asked", project: "F", tab: "tab-one", status: "open", ask: true, thread: [ag("Record a video"), me("AI voice?"), ag("Record it yourself, or skip?", { ask: true })] },
    { id: "ask2", project: "F", tab: "tab-two", status: "open", ask: true, thread: [ag("Go on with it?", { ask: true })] },
    { id: "closed", project: "F", tab: "tab-one", status: "done", thread: [ag("Pay")] },
  ], d = { items }, ids = (l) => l.map((i) => i.id)
  assert.deepEqual(ids(M.rows(c, d, "F", "tab-one")), ["asked", "plain", "iWrote"], "every item stays in its own tab; an open question comes first")
  assert.deepEqual(ids(M.rows(c, d, "F", "tab-two")), ["ask2"], "a question never moves an item to another tab")
  assert.deepEqual(ids(M.rows(c, d, "F", "tab-one", true)).slice(-1), ["closed"], "a closed item is in the hidden rows of its own tab")
  assert.equal(M.tabOf(c, items[2]), "tab-one"); assert.equal(M.tabOf(c, {}), "other", "an item with no tab sits in other")
  assert.equal(M.question(items[2]), "Record it yourself, or skip?", "the row note and the opened item show the open question")
  assert.equal(M.question(items[0]), ""); assert.equal(M.question({ ...items[2], ask: false }), "", "an answered question is not shown")
  assert.deepEqual(M.marks(c, items[2]).map((m) => [m.key, m.name]), [["ask", "Asks you"]], "an open question is a mark on the row"); assert.deepEqual(M.marks(c, { ...items[2], ask: false }), [], "…and no mark once answered")
  assert.deepEqual(ids(M.rows({ folders: [{ name: "F", tabs: [{ key: "tab-one", hide: ["open"] }] }] }, d, "F", "tab-one")), ["asked", "closed"], "an open question is never hidden by the tab's hide setting (the other open items are)")
  // an odd tab name is just a name
  for (const k of ["Tab one", "constructor", "__proto__x", "ünïcode tab", "a/b", "9"]) assert.deepEqual(M.tabs({}, { items: [{ id: "1", project: "F", tab: k }] }, "F").map((t) => t.key), [k], "any tab name: " + k)
  assert.deepEqual(M.tabs({ folders: [{ name: "F", tabs: [{ key: "z", label: "Zed" }, { key: "a" }] }] }, { items: [{ id: "1", project: "F", tab: "m" }] }, "F").map((t) => t.key), ["z", "a", "m"], "the order of the tabs is the config's, then the others A to Z")
  assert.deepEqual([M.tabCfg({}, "F", "runs").lines, M.tabCfg({}, "F", "team").required, M.tabCfg({}, "F", "needs").buttons, M.tabCfg({}, "F", "Tab one").label], [false, [], [], "Tab one"], "no tab name has a meaning of its own")
  { // order: pinned, open question, stage, nearest date, newest change
    const mk = (id, extra) => ({ id, project: "F", tab: "tab-one", status: "open", updated: "2026-11-01T00:00:00Z", thread: [ag("x")], ...extra })
    const u = [mk("old"), mk("new", { updated: "2026-11-20T00:00:00Z" }), mk("due", { dates: [{ date: "2999-01-01" }] }), mk("pin", { pinned: true }), mk("q", { ask: true, thread: [ag("Sure?", { ask: true })] })]
    assert.deepEqual(M.rows(c, { items: u }, "F", "tab-one").map((i) => i.id), ["pin", "q", "due", "new", "old"], "pinned, open question, nearest date, newest change")
  }
  // what to do next, the answer state, ready answers, the last run of a folder
  assert.equal(M.nextStep({ next: "  Sign in  to X ", thread: [ag("What you need to do\n1. Other")] }), "Sign in to X", "the item's own next step wins")
  assert.equal(M.nextStep({ thread: [ag("old\nWhat you need to do\n1. Old step"), ag("What\nA thing\nWhat you need to do\n- bullet\n2) Open the form\n3. Send it\nLinks\n1. not me")] }), "Open the form", "else the first numbered step under What you need to do, of the newest agent message")
  assert.equal(M.nextStep({ sub: "x", thread: [ag("no steps")] }), "")
  assert.equal(M.youLast(items[1]), "2026-12-02T00:00:00Z", "he wrote last"); assert.equal(M.youLast(items[0]), ""); assert.equal(M.youLast(items[4]), "", "a closed item is not waiting")
  assert.equal(M.youLast({ thread: [ag("a"), me("b"), { ...me("Renamed"), auto: true }] }), "2026-12-02T00:00:00Z", "a rename is not what he wrote last")
  assert.deepEqual(M.choices({ thread: [ag("Go?", { ask: true, choices: ["Yes", "No"] })] }), ["Yes", "No"]); assert.deepEqual(M.choices({ thread: [ag("Go?", { choices: ["Yes"] }), me("Yes")] }), [], "answered: no buttons"); assert.deepEqual(M.choices({ thread: [ag("Go?", { ask: true })] }), [], "no choices given: none invented")
  const dr = { items: [{ id: "a1", project: "F", tab: "tab-two", agent: "a1", lastRun: new Date(Date.now() - 10 * 864e5).toISOString(), lastResult: "worked" }, { id: "a2", project: "F", tab: "tab-two", agent: "a2", lastRun: new Date(Date.now() - 9 * 864e5).toISOString(), lastResult: "failed: x" }] }
  const fr = M.folderRun(c, dr, "F"); assert.deepEqual([fr.list.map((x) => x.agent), fr.bad, fr.old, fr.fromAgents], [["a2", "a1"], true, true, true], "the most recent run of any agent; more than 7 days = old")
  assert.equal(M.folderRun(c, { items: [] }, "F"), null)
  // the rules of the agents: every name that wrote in a folder, with the stored before / after (free text)
  const rd = { items: [{ id: "1", project: "F", tab: "t", by: "bot-1", thread: [{ by: "bot-1", text: "x" }, { by: "You", text: "y" }, { by: "bot-2", text: "z" }] }, { id: "2", project: "F", tab: "t", by: "Agents", agent: "bot-3", thread: [] }, { id: "3", project: "G", tab: "t", by: "other", thread: [] }],
    agents: [{ project: "F", agent: "BOT-1", before: "read first", after: "" }, { project: "F", agent: "silent", before: "", after: "report" }, { project: "G", agent: "other", before: "g" }] }
  assert.deepEqual(M.agentRules(rd, "F"), [{ agent: "bot-1", before: "read first", after: "" }, { agent: "bot-2", before: "", after: "" }, { agent: "bot-3", before: "", after: "" }, { agent: "silent", before: "", after: "report" }], "agents found in the folder plus those with stored rules, never the owner or the default name")
  assert.deepEqual(M.about({}, rd, "F").rules.map((r) => r.agent), ["bot-1", "silent"], "the info panel lists only the agents that have rules"); assert.deepEqual(M.agentRules({}, "F"), [])
}
{ // hidden rows: why each is hidden (one kind per row), the pill of each kind (config.json "states"), one group per kind, in order
  const c = { folders: [{ name: "F", tabs: [{ key: "needs", hide: ["done", "approved", "denied"] }, { key: "ideas", stages: ["New", "Dropped", "Done"], hide: ["Dropped", "Done"] }] }] }
  const later = "2999-01-01T00:00:00Z", ag = { by: "a", text: "x" }
  const items = [
    { id: "open", project: "F", tab: "needs", status: "open", thread: [ag] },
    { id: "done", project: "F", tab: "needs", status: "done", thread: [ag] },
    { id: "arch", project: "F", tab: "needs", status: "open", archived: true, thread: [ag] },
    { id: "archDone", project: "F", tab: "needs", status: "done", archived: true, thread: [ag] }, // archived wins over done
    { id: "ign", project: "F", tab: "needs", status: "done", ignored: true, archived: true, thread: [ag] }, // ignored wins over all
    { id: "snz", project: "F", tab: "needs", status: "open", snoozeUntil: later, thread: [ag] },
    { id: "drop", project: "F", tab: "ideas", status: "done", stage: "Dropped" }, // the stage wins over the status
    { id: "idDone", project: "F", tab: "ideas", status: "open", stage: "Done" },
    { id: "idNew", project: "F", tab: "ideas", status: "open", stage: "New" },
  ], d = { items }, kind = (id) => M.hiddenKind(c, items.find((i) => i.id === id))
  assert.deepEqual(items.map((i) => i.id).map(kind), ["", "done", "archived", "archived", "ignored", "snoozed", "dropped", "done", ""])
  assert.ok(items.every((i) => M.hidden(c, i) === !!M.hiddenKind(c, i)), "hidden() and hiddenKind() always agree")
  const g = M.hiddenGroups(c, d, "F", "needs")
  assert.deepEqual(g.map((x) => [x.key, x.rows.map((i) => i.id).sort().join(",")]), [["done", "done"], ["archived", "arch,archDone"], ["snoozed", "snz"], ["ignored", "ign"]], "Done, then Archived, Snoozed, Ignored")
  assert.equal(g.reduce((n, x) => n + x.rows.length, 0), M.rows(c, d, "F", "needs", true).length - M.rows(c, d, "F", "needs").length, "the groups hold every hidden row once")
  assert.deepEqual(M.rows(c, d, "F", "needs", true).map((i) => kind(i.id)), ["", "done", "archived", "archived", "snoozed", "ignored"], "the list puts each group together, in group order, after the shown rows")
  assert.deepEqual(M.hiddenGroups(c, d, "F", "ideas").map((x) => x.key + ":" + x.rows.length), ["done:1", "dropped:1"])
  const done = M.stateInfo(c, "done"), arch = M.stateInfo(c, "archived")
  assert.deepEqual([done.icon, done.label, done.strike, done.name, arch.icon, arch.label, arch.strike], ["circle-check", "Done", true, "Done", "archive", "Archived", false], "done is struck through, archived is not")
  assert.equal(arch.opacity, done.opacity, "every hidden row has the same fade")
  assert.match(done.meaning, /^Done — finished/); assert.match(arch.meaning, /^Archived — put away without finishing/)
  assert.deepEqual(["dropped", "snoozed", "ignored"].map((k) => [M.stateInfo(c, k).icon, M.stateInfo(c, k).strike]), [["circle-x", true], ["alarm-clock", false], ["eye-off", false]])
  const own = { ...c, states: { done: { icon: "check", label: "Finished", strike: false, opacity: 2 }, archived: { icon: "Not An Icon!", color: "pink" }, later: { label: "Later" } } }
  assert.deepEqual([M.stateInfo(own, "done").icon, M.stateInfo(own, "done").label, M.stateInfo(own, "done").strike, M.stateInfo(own, "done").opacity], ["check", "Finished", false, 0.6], "config.json changes a pill; a wrong opacity is ignored")
  assert.deepEqual([M.stateInfo(own, "archived").icon, M.stateInfo(own, "archived").color], ["archive", "muted"], "a bad icon or colour keeps the default")
  assert.deepEqual([M.stateInfo(own, "later").label, M.stateInfo(own, "later").icon, M.stateOrder(own).at(-1)], ["Later", "eye-off", "later"], "a new kind from config.json works and comes last")
  assert.deepEqual(M.rowIcons(c, items.find((i) => i.id === "arch")).all.map((x) => x.key), [], "the pill says Archived: no archive icon beside it")
  assert.deepEqual(M.rowIcons(c, items.find((i) => i.id === "ign")).all.map((x) => x.key), ["archived"], "only the mark the pill shows is dropped")
  { // two hidden kinds that "states" does not name: each still sits together, once
    const x = { folders: [{ name: "X", tabs: [{ key: "t", hide: ["waiting", "blocked"] }] }] }, it = [["b2", "blocked", "4"], ["w1", "waiting", "3"], ["b1", "blocked", "2"], ["w2", "waiting", "1"]].map(([id, status, u]) => ({ id, project: "X", tab: "t", status, updated: u }))
    const k = M.rows(x, { items: it }, "X", "t", true).map((i) => i.status)
    assert.deepEqual(k, ["blocked", "blocked", "waiting", "waiting"], "unknown kinds do not interleave")
    assert.deepEqual(M.hiddenGroups(x, { items: it }, "X", "t").map((g) => g.key + ":" + g.rows.length), ["blocked:2", "waiting:2"])
  }
  console.log("ok: hidden rows: one kind per row (ignored, archived, snoozed, stage, status), groups Done, Archived, Dropped, Snoozed, Ignored with every hidden row once, pills from config.json \"states\" (strike, opacity, tooltip), no duplicate icon")
}

// the example folder plus two folders that only have a run tab (the old /api/log goes to the first tab with lines: true)
const s = await boot(4991, { folders: [...cfg.folders, { name: "Tag Runs", tabs: [{ key: "tab-four", lines: true }] }, { name: "Fresh Folder", tabs: [{ key: "tab-four", lines: true }] }] })
try {
  const B = s.base, c = (m, p, b) => call(B, m, p, b), A = "Folder%20one"
  const counts = async (f) => Object.fromEntries((await c("GET", "/api/counts?folder=" + f)).json.tabs.map((t) => [t.key, t.count]))
  // every tab's number must equal the rows of that tab, three ways: the server's count, the server's list, and the page's own function on /api/data
  const countsMatch = async (f) => {
    const n = await counts(f), d = (await c("GET", "/api/data")).json, name = decodeURIComponent(f)
    for (const [tab, count] of Object.entries(n)) {
      assert.equal((await c("GET", `/api/items?folder=${f}&tab=${tab}&state=shown`)).json.length, count, `list of ${tab} = its count`)
      assert.equal(M.rows(cfg, d, name, tab).length, count, `page rows of ${tab} = its count`)
    }
    return n
  }

  // ----- an empty board works -----
  let r = await c("GET", "/api/counts?folder=" + A)
  assert.deepEqual(r.json.tabs.map((t) => [t.key, t.count]), [["tab-one", 0], ["tab-two", 0], ["tab-three", 0], ["tab-four", 0], ["tab-five", 0]], "configured tabs show, in order, with 0")
  assert.deepEqual((await c("GET", "/api/pending?folder=" + A)).json, [])
  assert.deepEqual((await c("GET", "/api/todo?project=Never%20Seen")).json, [], "an unknown folder is just empty, never an error")
  assert.match((await c("GET", "/api/config")).headers.get("cache-control"), /no-store/, "nothing is cached")
  assert.match((await fetch(B + "/")).headers.get("cache-control"), /no-store/)
  assert.equal((await fetch(B + "/model.mjs")).status, 200)
  // the page gets the table settings from /api/config: columns, tags with a meaning, status marks, about text
  r = (await c("GET", "/api/config")).json
  assert.deepEqual(r.tags.Urgent, cfg.tags.Urgent); assert.ok(r.tags.Urgent.icon && r.tags.Urgent.color && r.tags.Urgent.meaning, "the example tags carry an icon, a colour and a meaning")
  assert.ok(Object.keys(r.tags).every((t) => !JSON.stringify(r.tags[t]).includes("emoji") && M.tagInfo(r, t).icon === r.tags[t].icon), "no example tag is left on an emoji")
  assert.deepEqual(r.marks, {}, "marks are passed on, empty when config.json has none")
  assert.deepEqual(r.states, cfg.states, "the pills of hidden rows (states) are passed on"); assert.equal(r.states.archived.strike, false)
  assert.ok(r.folders[0].about && r.folders[0].tabs.every((t) => t.about && t.columns.length), "the example folder shows every table setting")
  assert.deepEqual(M.columns(r, "Folder one", "tab-one").map((x) => x.key), ["tags", "title", "sub", "due", "age"])
  const page = await (await fetch(B + "/")).text()
  assert.ok(page.includes("uk-table") && !page.includes('type="checkbox"'), "the page draws tables, and has no checkbox")

  // ----- a new folder and a new tab appear from data alone: no config, no code -----
  r = await c("POST", "/api/items", { project: "Brand New", tab: "Leads", title: "First lead", by: "agent-9", text: "hello" })
  assert.equal(r.code, 200); assert.equal(r.json.tab, "leads"); assert.equal(r.json.by, "agent-9"); assert.equal(r.json.project, "Brand New")
  let d = (await c("GET", "/api/data")).json
  assert.ok(M.folders(cfg, d).includes("Brand New"), "the folder shows in the menu")
  assert.deepEqual(M.tabs(cfg, d, "Brand New").map((t) => [t.key, t.label, t.icon]), [["leads", "Leads", "list"]], "the tab shows with the plain default look")
  assert.deepEqual(await countsMatch("Brand%20New"), { leads: 1 })
  r = await c("POST", "/api/items", { project: "brand new", tab: "LEADS", title: "Second", by: "agent-9" }); assert.equal(r.json.project, "Brand New", "capitals do not make a second folder"); assert.equal(r.json.tab, "leads")
  r = await c("POST", "/api/items", { project: "Folder one", tab: "Posted", title: "A tab nobody configured", by: "agent-1" }); assert.equal(r.json.tab, "posted")
  assert.equal((await counts(A)).posted, 1, "an unknown tab in a configured folder shows after the configured ones")
  // ----- at most 10 tags per item, no tag twice, on every route that can set tags -----
  const T = (n) => Array.from({ length: n }, (_, k) => "tag" + (k + 1)), REFUSED = "at most 10 tags per item (you sent 11). Keep the 10 that matter most."
  const tagsOf = async (id) => (await c("GET", "/api/items/" + id)).json.tags
  r = await c("POST", "/api/items", { project: "Folder one", tab: "tab-one", title: "Too many", by: "a", tags: T(11) }); assert.equal(r.code, 400); assert.equal(r.json.error, REFUSED, "11 tags are refused, in plain words")
  r = await c("POST", "/api/items", { id: "ten", project: "Folder one", tab: "scratch10", title: "Ten tags", by: "a", tags: T(10) }); assert.equal(r.code, 200, "10 tags are fine"); assert.deepEqual(r.json.tags, T(10))
  r = await c("POST", "/api/items", { id: "ten", project: "Folder one", tab: "scratch10", tags: T(11) }); assert.equal(r.code, 400, "an update to 11 tags is refused too"); assert.equal(r.json.error, REFUSED)
  r = await c("POST", "/api/items", { id: "ten", tags: [...T(10), "tag1", "tag2", "tag10"] }); assert.equal(r.code, 200, "a tag sent twice counts once"); assert.deepEqual(r.json.tags, T(10))
  r = await c("PATCH", "/api/items/ten", { tags: T(11) }); assert.equal(r.code, 400, "PATCH refuses 11 tags"); assert.equal(r.json.error, REFUSED)
  r = await c("PATCH", "/api/items/ten", { tags: ["x", "y", "x", "x"] }); assert.deepEqual(r.json.tags, ["x", "y"], "PATCH keeps each tag once")
  await c("PATCH", "/api/items/ten", { tags: T(10) })
  r = await c("POST", "/api/items/ten/messages", { by: "a", text: "a reply cannot carry tags", tags: T(11) }); assert.equal(r.code, 200); assert.deepEqual(r.json.tags, T(10), "a message leaves the tags alone")
  r = await c("POST", "/api/items/ten/messages", { by: "a", text: "nor can a question", ask: true, tags: T(11) }); assert.deepEqual(r.json.tags, T(10))
  r = await c("POST", "/api/handled", { id: "ten", by: "a", reply: "old reply", tags: T(11) }); assert.deepEqual(r.json.tags, T(10), "the old reply route leaves the tags alone")
  r = await c("POST", "/api/ask", { id: "ten", by: "a", question: "old question?", tags: T(11) }); assert.deepEqual(r.json.tags, T(10), "…and so does the old question route")
  r = await c("POST", "/api/answer", { id: "ten", status: "done", tags: T(11) }); assert.deepEqual(r.json.tags, T(10)); await c("POST", "/api/answer", { id: "ten", status: "open" })
  r = await c("POST", "/api/msg", { id: "ten", text: "the owner writes", tags: T(11) }); assert.deepEqual(r.json.tags, T(10))
  r = await c("POST", "/api/flag", { id: "ten", pinned: true, tags: T(11) }); assert.deepEqual(r.json.tags, T(10)); await c("POST", "/api/flag", { id: "ten", pinned: false })
  await c("POST", "/api/read", { id: "ten", tags: T(11) }); assert.deepEqual(await tagsOf("ten"), T(10), "the owner's own routes (answer, msg, flag, read) cannot set tags")
  r = await c("POST", "/api/item", { project: "Folder one", list: "tab-one", title: "Old route, too many", tags: T(11) }); assert.equal(r.code, 400, "the old item route refuses 11 tags"); assert.equal(r.json.error, REFUSED)
  r = await c("POST", "/api/item", { id: "ten-old", project: "Folder one", list: "scratch10", title: "Old route", tags: ["a", "a", "b"] }); assert.deepEqual(r.json.tags, ["a", "b"])
  r = await c("POST", "/api/threads", { project: "Folder one", tab: "scratch10", title: "Old name of the route", by: "a", tags: T(11) }); assert.equal(r.code, 400); r = await c("PATCH", "/api/threads/ten", { tags: T(11) }); assert.equal(r.code, 400, "/api/threads is the same route")
  assert.equal((await c("POST", "/api/new", { project: "Folder one", tab: "scratch10", title: "x", tags: ["a"] })).code, 404, "the owner has no route to add an item: only agents do")
  r = await c("POST", "/api/log", { project: "Tag Runs", by: "a", title: "A run line with too many tags", tags: T(11) }); assert.equal(r.code, 400); assert.equal(r.json.error, REFUSED)
  r = await c("POST", "/api/log", { project: "Tag Runs", by: "a", title: "A run line", tags: ["a", "a"] }); assert.deepEqual(r.json.tags, ["a"], "a run line keeps each tag once")
  r = await c("POST", "/api/items", { project: "Tag Runs", tab: "tab-four", by: "a", text: "A run line the new way", tags: T(11) }); assert.equal(r.code, 400, "a run line posted the new way is checked too")
  const imp = (id, tags) => ({ id, project: "Folder one", tab: "scratch10", title: "Imported " + id, by: "a", tags })
  r = await c("POST", "/api/import", { items: [imp("imp-ok", ["a"]), imp("imp-11", T(11))] }); assert.equal(r.code, 400, "import refuses an item with 11 tags"); assert.equal(r.json.error, REFUSED)
  assert.equal((await c("GET", "/api/items/imp-ok")).code, 404, "…and then saves nothing of that call")
  r = await c("POST", "/api/import", { items: [imp("imp-10", [...T(10), "tag3"])] }); assert.equal(r.json.created, 1); assert.deepEqual(await tagsOf("imp-10"), T(10), "import keeps each tag once")
  r = await c("POST", "/api/import", { replace: true, items: [imp("imp-10", T(11))] }); assert.equal(r.code, 400, "import with replace is checked too"); assert.deepEqual(await tagsOf("imp-10"), T(10))
  // a merge joins the tags of the items: no tag twice, never more than 10, the coloured ones (Blocker) kept first
  await c("POST", "/api/items", { id: "mg1", project: "Folder one", tab: "scratch10", title: "Merge into me", by: "a", tags: T(8) })
  await c("POST", "/api/items", { id: "mg2", project: "Folder one", tab: "scratch10", title: "Merge me", by: "a", tags: ["tag1", "tag8", "n1", "n2", "n3", "Urgent"] })
  await c("POST", "/api/items", { id: "mg3", project: "Folder one", tab: "scratch10", title: "Merge me too", by: "a", tags: T(10) })
  r = await c("POST", "/api/merge", { into: "mg1", from: ["mg2", "mg3"] })
  assert.deepEqual(r.json.tags, [...T(8), "n1", "Urgent"], "merge: 8 + 6 + 10 tags become the 10 that matter most"); assert.deepEqual(await tagsOf("mg1"), [...T(8), "n1", "Urgent"], "…and that is what is saved")
  r = await c("POST", "/api/merge", { into: "ten", from: ["ten-old"] }); assert.deepEqual(r.json.tags, T(10), "merge into an item that is full adds no tag")
  d = (await c("GET", "/api/data")).json
  assert.ok(d.items.every((i) => (i.tags || []).length <= 10 && new Set(i.tags || []).size === (i.tags || []).length), "no item on the board has more than 10 tags or a tag twice")
  await c("POST", "/api/items/ten/messages", { by: "a", text: "read it" }) // nothing of this part is left waiting for an agent
  for (const id of ["ten", "ten-old", "imp-10", "mg1", "mg2", "mg3"]) await c("PATCH", "/api/items/" + id, { status: "done", tab: "scratch10" })
  assert.equal((await c("GET", "/api/config")).json.maxIcons, 10, "the limit is passed to the page")
  r = await c("POST", "/api/items", { project: "Folder one", title: "x", by: "a" }); assert.equal(r.code, 400); assert.match(r.json.error, /tab is required.*tab-one/)
  r = await c("POST", "/api/items", { project: "Folder one", tab: "Tab one", title: "By its label", by: "a" }); assert.equal(r.json.tab, "tab-one", "a tab label works as well as its key")

  // ----- the owner <-> agent loop -----
  r = await c("POST", "/api/items", { id: "t1", project: "Folder one", tab: "tab-one", title: "Sign in", text: "Please sign in", by: "agent-1" })
  assert.equal(r.json.thread.length, 1); assert.equal(r.json.folder, "Folder one")
  r = await c("POST", "/api/items", { id: "t1", text: "Please sign in", by: "agent-2" }); assert.equal(r.json.thread.length, 1, "same text twice must not duplicate"); assert.equal(r.json.by, "agent-1", "by stays the agent that made it")
  assert.equal((await c("GET", "/api/pending")).json.length, 0, "nothing from the owner yet")
  assert.equal((await c("POST", "/api/msg", { id: "t1", text: "ok, do it" })).code, 200)
  r = await c("GET", "/api/pending?folder=" + A); assert.equal(r.json.length, 1); assert.equal(r.json[0].thread.at(-1).by, "You")
  r = await c("POST", "/api/items/t1/messages", { by: "agent-1", text: "Done", status: "done" })
  assert.equal(r.json.pending, false); assert.equal(r.json.unread, true); assert.equal(r.json.status, "done")
let n = await countsMatch(A); assert.ok(!(await c("GET", `/api/items?folder=${A}&tab=tab-one&state=shown`)).json.some((x) => x.id === "t1"), "a done item leaves its tab's rows (it sits behind Show hidden)")
  assert.ok((await c("GET", `/api/items?folder=${A}&state=hidden`)).json.some((x) => x.id === "t1"))
  const inOne = n["tab-one"]
  r = await c("POST", "/api/items/t1/messages", { by: "agent-1", text: "Which account?", ask: true })
  assert.equal(r.json.ask, true); assert.equal(r.json.status, "open", "a question reopens a closed item")
  assert.equal((await countsMatch(A))["tab-one"], inOne + 1, "the item is back in its own tab")

// ----- an open question stays in its own tab with its mark, and the owner's answer clears it -----
  await c("POST", "/api/items", { id: "idea1", project: "Folder one", tab: "tab-three", title: "Sell hats", by: "agent-1", stage: "Trying", status: "active" })
  await c("POST", "/api/items", { id: "idea2", project: "Folder one", tab: "tab-three", title: "Sell socks", by: "agent-1", stage: "Dropped" })
  n = await countsMatch(A); assert.equal(n["tab-three"], 1, "a Dropped idea is hidden by the tab's hide setting")
  r = await c("POST", "/api/items/idea1/messages", { by: "agent-1", text: "Red or blue?", ask: true }); assert.equal(r.json.status, "active", "asking does not change a live status")
  n = await countsMatch(A); assert.equal(n["tab-three"], 1, "the question does not move the item"); assert.equal(n["tab-one"], inOne + 1, "…and no other tab counts it")
  assert.ok((await c("GET", `/api/items?folder=${A}&state=asking`)).json.some((x) => x.id === "idea1")); assert.equal((await c("GET", `/api/items?folder=${A}&tab=tab-three&state=asking`)).json[0].tab, "tab-three")
  assert.deepEqual([M.question(r.json), M.marks(cfg, r.json).map((m) => m.key)], ["Red or blue?", ["ask"]], "an open question shows its mark and its text")
  assert.ok(M.rowIcons(cfg, r.json).all.some((x) => x.key === "ask"), "the row of the item shows the question mark")
  r = await c("POST", "/api/msg", { id: "idea1", text: "Blue" }); assert.deepEqual([r.json.ask, M.question(r.json), r.json.status, M.marks(cfg, r.json).map((m) => m.key)], [false, "", "active", ["pending"]], "the answer clears the question and its mark")
  assert.ok(!(await c("GET", `/api/items?folder=${A}&state=asking`)).json.some((x) => x.id === "idea1"))
  n = await countsMatch(A); assert.equal(n["tab-three"], 1)

  // ----- structured fields: dates sort nearest first, money adds up -----
  await c("POST", "/api/items", { id: "m1", project: "Folder one", tab: "tab-two", title: "Sale", by: "a", amount: { earned: 120, currency: "USD" } })
  await c("POST", "/api/items", { id: "m2", project: "Folder one", tab: "tab-two", title: "Fee", by: "a", amount: { spent: 5, currency: "USD" }, dates: [{ date: "2099-01-02", label: "due" }] })
  await c("POST", "/api/items", { id: "m3", project: "Folder one", tab: "tab-two", title: "No amount, later date", by: "a", dates: [{ date: "2099-06-01", label: "closes" }] })
  d = (await c("GET", "/api/data")).json
  const money = M.rows(cfg, d, "Folder one", "tab-two")
  assert.deepEqual(money.map((x) => x.id), ["m2", "m3", "m1"], "nearest date first, items without a date after")
  assert.deepEqual(M.totals(money), { USD: { earned: 120, spent: 5 } })

  // ----- a run is one card: every post is a line on it -----
  r = await c("POST", "/api/items", { project: "Folder one", tab: "tab-four", by: "agent-1", text: "Sent 20 emails\n- all delivered" }); const run = r.json.id
  r = await c("POST", "/api/items", { project: "Folder one", tab: "tab-four", by: "agent-2", text: "Checked replies: none" }); assert.equal(r.json.id, run, "a second post joins the same run item"); assert.equal(r.json.thread.length, 2)
  assert.equal((await countsMatch(A))["tab-four"], 1)
  r = await c("POST", "/api/items", { id: "run-x", project: "Folder one", tab: "tab-four", by: "agent-1", title: "Night run", text: "Built a page" }); assert.equal(r.json.title, "Night run"); assert.equal((await counts(A))["tab-four"], 2, "an id of your own starts its own card")

  // ----- the old routes of older agents still work, mapped onto the new model -----
  r = await c("POST", "/api/item", { id: "o1", project: "Folder one", list: "tab-one", title: "Old style", note: "What\nx\n\n----------\nMy answer: " })
  assert.equal(r.json.thread[0].text, "What\nx"); assert.equal(r.json.tab, "tab-one"); assert.equal(r.json.by, "Agents", "no by given: a default"); assert.equal(r.json.list, "tab-one")
  r = await c("POST", "/api/item", { id: "o2", project: "Folder one", list: "old-rules", title: "Always be kind", note: "Rule" })
  assert.equal(r.json.tab, "tab-five"); assert.equal(r.json.section, "section-one"); assert.equal(r.json.list, "old-rules", "an old list name -> a section of a tab, and old readers still see the old list name")
  assert.ok((await c("GET", `/api/items?folder=${A}&list=old-rules`)).json.some((x) => x.id === "o2"))
r = await c("POST", "/api/item", { id: "o3", project: "Folder one", list: "tab-three", kind: "needs", title: "Old question on an idea", note: "Yes or no?" }); assert.ok(!r.json.ask, "an old kind:needs post is only a field: a question is ask:true")
  await c("PATCH", "/api/items/o3", { tab: "tab-two" })
  r = await c("POST", "/api/item", { id: "o3", project: "Folder one", list: "tab-three", title: "Old question on an idea" }); assert.equal(r.json.tab, "tab-two", "an old agent re-sending the same list does not move an item back")
  await c("POST", "/api/msg", { id: "o1", text: "yes" })
  r = await c("GET", "/api/todo?project=" + A); assert.ok(r.json.some((x) => x.id === "o1" && /My answer: yes/.test(x.note)))
  r = await c("POST", "/api/handled", { id: "o1", by: "old-agent", reply: "Done", status: "done" }); assert.equal(r.json.pending, false)
  r = await c("POST", "/api/ask", { id: "o1", by: "old-agent", question: "More?" }); assert.equal(r.json.ask, true)
  r = await c("POST", "/api/log", { project: "Folder one", by: "old-agent", title: "Did a thing", text: "- fact" })
  assert.equal(r.code, 200); assert.equal(r.json.title, "Did a thing"); assert.equal(r.json.project, "Folder one"); assert.ok(r.json.id && r.json.date)
  assert.equal(r.json.run, "run-x", "an old daily update lands on the newest open run item")
  assert.equal((await counts(A))["tab-four"], 2, "…and makes no new card")
  r = await c("GET", "/api/log?folder=" + A); assert.ok(r.json.some((e) => e.title === "Did a thing" && e.text === "- fact")); assert.ok(r.json.some((e) => e.title === "Sent 20 emails"))
  d = (await c("GET", "/api/data")).json
  assert.ok(d.items.every((i) => "note" in i && "list" in i)); assert.ok(d.log.some((e) => e.title === "Did a thing"), "/api/data still has the log")
  r = await c("POST", "/api/log", { project: "Fresh Folder", by: "x", title: "First ever update" }); assert.equal(r.code, 200)
  assert.deepEqual(await countsMatch("Fresh%20Folder"), { "tab-four": 1 })
  r = await c("POST", "/api/log", { project: "Brand New", by: "x", title: "No run tab here" }); assert.equal(r.code, 400); assert.match(r.json.error, /Brand New has no run tab/, "an old /api/log needs a tab with lines: true")
  assert.equal((await c("GET", "/api/threads/t1")).json.id, "t1", "/api/threads is the same as /api/items")
  assert.equal((await c("POST", "/api/threads/t1/messages", { by: "a", text: "still here" })).code, 200)

  // ----- helpful errors, blocked links -----
  r = await c("POST", "/api/items", { project: "Folder one", tab: "tab-one", title: "x", by: "a", link: "https://www.messenger.com/t/1" }); assert.equal(r.code, 400)
  r = await c("POST", "/api/items", { id: "t2", project: "Folder one", tab: "tab-one", title: "x", by: "a", text: "see https://www.messenger.com/t/1 ok" }); assert.ok(!r.json.thread[0].text.includes("messenger.com"))
  assert.equal((await c("GET", "/api/items/none")).code, 404)
  assert.equal((await c("POST", "/api/log", undefined)).code, 400)
  assert.equal((await c("GET", "/api/items?state=zzz")).code, 400)

// ----- an open question over the API: its mark shows in its own tab, the owner's answer clears it, a reply with status done closes it -----
  {
    const n = async () => (await counts(A))["tab-one"]
    const n0 = await n()
    await c("POST", "/api/items", { id: "nv1", project: "Folder one", tab: "tab-one", title: "Sign in to Z", text: "Please sign in to Z", by: "a" })
    assert.equal((await countsMatch(A))["tab-one"], n0 + 1, "a new agent request is in its tab")
    await c("POST", "/api/msg", { id: "nv1", text: "I signed in" })
    assert.equal(await n(), n0 + 1, "the owner's answer does not move it or take it out of the count")
    await c("POST", "/api/items/nv1/messages", { by: "a", text: "Thanks, noted" })
    assert.equal((await c("GET", "/api/items/nv1")).json.ask, false, "a plain reply raises no question")
    await c("POST", "/api/items/nv1/messages", { by: "a", text: "Now pay US$5?", ask: true })
    assert.deepEqual([(await c("GET", "/api/items/nv1")).json.ask, await n()], [true, n0 + 1], "ask:true raises a question, in the same tab")
    assert.ok((await c("GET", `/api/items?folder=${A}&state=asking`)).json.some((x) => x.id === "nv1"))
    await c("POST", "/api/msg", { id: "nv1", text: "paid" }); assert.equal((await c("GET", "/api/items/nv1")).json.ask, false, "his answer clears it")
    r = await c("POST", "/api/items/nv1/messages", { by: "a", text: "You did it; closed.", status: "done" }); assert.equal(r.json.status, "done", "a reply can close it")
    assert.equal(await n(), n0, "closed: it leaves the rows"); assert.ok(!(await c("GET", `/api/items?folder=${A}&state=asking`)).json.some((x) => x.id === "nv1"), "closed: no question left")
    await c("POST", "/api/items", { id: "nv2", project: "Folder one", tab: "tab-one", title: "Pay Y", text: "Please pay Y", by: "a" }); await c("POST", "/api/msg", { id: "nv2", text: "paid" })
    r = await c("POST", "/api/handled", { id: "nv2", by: "old-agent", reply: "Thanks, closed", status: "done" }); assert.equal(r.json.status, "done", "the old /api/handled closes too")
    assert.equal((await countsMatch(A))["tab-one"], n0)
    // housekeeping: a rename or an ignore and un-ignore leaves the item in its tab; merged items and run items stay put
    await c("POST", "/api/items", { id: "nv3", project: "Folder one", tab: "tab-one", title: "Sign in to W", text: "Please sign in to W", by: "a" })
    await c("POST", "/api/answer", { id: "nv3", title: "Sign in to W (renamed)" }); await c("POST", "/api/flag", { id: "nv3", ignored: true }); await c("POST", "/api/flag", { id: "nv3", ignored: false })
    assert.equal(await n(), n0 + 1, "a rename or an ignore and un-ignore leaves it in its tab")
    r = await c("POST", "/api/items", { id: "nv4", project: "Folder one", tab: "tab-three", kind: "needs", title: "Old-style question", text: "Go on with X?", by: "old" })
    assert.ok(!r.json.ask, "no field value makes a question: only ask:true does")
    await c("POST", "/api/merge", { into: "nv3", from: ["nv4"] })
    assert.equal((await c("POST", "/api/items/nv4/messages", { by: "a", text: "Still?", ask: true })).code, 400, "a merged item takes no question")
    assert.equal((await c("POST", "/api/handled", { id: "nv4", by: "a", reply: "x" })).code, 400); assert.equal((await c("POST", "/api/ask", { id: "nv4", by: "a", question: "x" })).code, 400)
    const run = (await c("POST", "/api/items", { project: "Folder one", tab: "tab-four", by: "a", text: "Did a run thing" })).json.id
    assert.equal((await c("POST", "/api/items", { id: run, project: "Folder one", tab: "tab-three", by: "a", title: "x" })).code, 400, "a run item cannot leave the run tab through POST")
    assert.equal((await c("PUT", "/api/status", { project: "Folder one", id: "zw", label: "x", value: "\u200b\u200b", by: "a" })).code, 400, "a value of invisible letters is empty")
    for (const id of ["nv3"]) await c("POST", "/api/answer", { id, status: "done" })
    // next and choices
    r = await c("POST", "/api/items", { id: "ch1", project: "Folder one", tab: "tab-one", title: "Pick one", text: "Which one?", by: "a", next: "Pick one", choices: ["Yes", "No", "Yes"] })
    assert.equal(r.code, 200); assert.equal(r.json.next, "Pick one"); assert.equal(r.json.choices, undefined, "choices live on the message, not on the item"); assert.deepEqual(r.json.thread[0].choices, ["Yes", "No"], "the same choice twice counts once")
    r = await c("POST", "/api/items/ch1/messages", { by: "a", text: "Sure?", ask: true, choices: ["Yes", "No", "Skip"] }); assert.deepEqual(M.choices(r.json), ["Yes", "No", "Skip"])
    assert.equal((await c("POST", "/api/items/ch1/messages", { by: "a", text: "x", ask: true, choices: ["1", "2", "3", "4", "5", "6"] })).code, 400, "at most 5 choices")
    assert.equal((await c("POST", "/api/items/ch1/messages", { by: "a", text: "x", ask: true, choices: [7] })).code, 400); assert.equal((await c("POST", "/api/items/ch1/messages", { by: "a", text: "x", ask: true, choices: ["y".repeat(41)] })).code, 400, "a choice is short")
    assert.equal((await c("POST", "/api/items/ch1/messages", { by: "a", text: "x", choices: ["Yes"] })).code, 400, "choices only go with a question"); assert.equal((await c("PATCH", "/api/items/ch1", { choices: ["Yes"] })).code, 400)
    assert.equal((await c("PATCH", "/api/items/ch1", { next: "two\nlines" })).code, 400, "next is one line"); assert.equal((await c("PATCH", "/api/items/ch1", { next: "" })).code, 200, "an empty next clears it")
    await c("POST", "/api/msg", { id: "ch1", text: "Yes" }); assert.deepEqual(M.choices((await c("GET", "/api/items/ch1")).json), [], "answered: no buttons")
    assert.ok((await c("GET", "/api/pending?folder=Folder%20one")).json.find((x) => x.id === "ch1").thread.some((m) => m.choices?.length === 3), "/api/pending returns the choices")
    await c("POST", "/api/items/ch1/messages", { by: "a", text: "Done", status: "done" })
  }

  // ----- the old review's fixes: __proto__ keys, merge links locked -----
  {
    await c("POST", "/api/items", { id: "pr1", project: "Folder one", tab: "tab-one", title: "Proto", text: "x", by: "a" })
    r = await c("PATCH", "/api/items/pr1", { "__proto__": { title: "" }, sub: "ok" }); assert.equal(r.code, 200); assert.equal(r.json.title, "Proto", "a __proto__ key changes nothing")
    r = await c("POST", "/api/items", { id: "pr1", project: "Folder one", tab: "tab-one", by: "a", "__proto__": { polluted: 1 } }); assert.equal(r.code, 200); assert.equal(({}).polluted, undefined)
    r = await c("PATCH", "/api/items/pr1", { duplicate_of: "t1", mergedAt: "2026-01-01" }); assert.equal(r.json.duplicate_of, undefined, "agents cannot merge or hide an item")
    await c("POST", "/api/answer", { id: "pr1", status: "done" })
  }

  // ----- owner tools: no route to add an item, delete (only their own, older items), ignore, snooze, pin, archive, merge -----
  assert.equal((await c("POST", "/api/new", { project: "Folder one", tab: "tab-one", title: "Mine" })).code, 404, "there is no owner route that adds an item")
  assert.equal((await c("POST", "/api/import", { items: [{ id: "mine-1", project: "Folder one", tab: "tab-three", title: "Mine", by: "You" }] })).json.created, 1, "an owner's item from older data (imported)")
  assert.equal((await c("POST", "/api/delete", { id: "t1" })).code, 404, "agents' items cannot be deleted")
  assert.equal((await c("POST", "/api/delete", { id: "mine-1" })).code, 200, "their own item can be deleted")
  await c("POST", "/api/items", { id: "f1", project: "Folder one", tab: "tab-one", title: "A", text: "one", by: "a" })
  await c("POST", "/api/items", { id: "f2", project: "Folder one", tab: "tab-one", title: "B", text: "two", tags: ["Test"], by: "a" })
  const before = (await counts(A))["tab-one"]
  r = await c("POST", "/api/flag", { id: "f2", ignored: true }); assert.equal(r.json.ignored, true); assert.equal(r.json.pending, true, "agents must hear about an ignore once")
  assert.equal((await countsMatch(A))["tab-one"], before - 1, "ignored leaves the list")
  assert.ok((await c("GET", "/api/items?state=ignored")).json.some((x) => x.id === "f2"))
  r = await c("POST", "/api/flag", { id: "f1", snoozeUntil: "2099-01-01T00:00:00Z", pinned: true }); assert.equal(r.json.pinned, true)
  assert.equal((await countsMatch(A))["tab-one"], before - 2, "snoozed leaves the list")
  r = await c("POST", "/api/merge", { into: "f1", from: ["f2"], title: "A and B" })
  assert.equal(r.json.thread.length, 3); assert.deepEqual(r.json.tags, ["Test"]); assert.equal(r.json.title, "A and B")
  assert.ok(!(await c("GET", "/api/items")).json.some((x) => x.id === "f2"), "a merged item is hidden")

  // ----- import: puts items back as they were, and running it again changes nothing -----
  const old = { id: "old-1", project: "Folder one", tab: "tab-five", section: "section-one", title: "Old rule", by: "Agents", created: "2020-01-01T00:00:00.000Z", pinned: true, thread: [{ date: "2020-01-01T00:00:00.000Z", by: "You", text: "my own words" }] }
  assert.deepEqual((await c("POST", "/api/import", { items: [old] })).json, { created: 1, replaced: 0, skipped: 0 })
  await c("POST", "/api/msg", { id: "old-1", text: "a later note" })
  assert.deepEqual((await c("POST", "/api/import", { items: [old] })).json, { created: 0, replaced: 0, skipped: 1 }, "a second run leaves it alone")
  r = await c("GET", "/api/items/old-1"); assert.equal(r.json.thread.length, 2, "…so the later note survives"); assert.equal(r.json.created, "2020-01-01T00:00:00.000Z"); assert.equal(r.json.thread[0].by, "You")
  assert.equal((await c("POST", "/api/import", { items: [{ id: "bad" }] })).code, 400)

  // ----- safety -----
  r = await c("POST", "/api/items", { project: "Folder one", tab: "tab-one", title: "x", by: "You" }); assert.equal(r.code, 400, "agents may not post as the owner")
  r = await c("POST", "/api/items/f1/messages", { by: "You", text: "x" }); assert.equal(r.code, 400)
  r = await c("POST", "/api/items/f1/messages", { by: "a", text: "x", status: "finished" }); assert.equal(r.code, 400); assert.match(r.json.error, /done/)
  r = await c("POST", "/api/items", { id: "t1", by: "a", thread: [], pending: true, ask: true, created: "1999" }); assert.ok(r.json.thread.length > 0 && !r.json.pending && r.json.created !== "1999", "agents cannot overwrite the thread or the owner's flags")
  r = await call(B, "POST", "/api/items", { project: "Folder one", tab: "tab-one", title: "x", by: "a" }, { origin: "http://evil.example" }); assert.equal(r.code, 403, "other websites cannot write")
  r = await call(B, "POST", "/api/items", { project: "Folder one", tab: "tab-one", title: "y", by: "a" }, { origin: B }); assert.equal(r.code, 200, "the board's own page can write")
  await countsMatch(A)

  // ----- the owner's flags are his: agents read them, their calls cannot change them -----
  await c("POST", "/api/items", { id: "fl", project: "Folder one", tab: "tab-one", title: "Flags", by: "a" })
  await c("POST", "/api/flag", { id: "fl", ignored: true, pinned: true })
  r = await c("PATCH", "/api/items/fl", { ignored: false, pinned: false, archived: true, snoozeUntil: "2099-01-01T00:00:00Z", sub: "still organised" })
  assert.deepEqual([r.json.ignored, r.json.pinned, r.json.archived, r.json.snoozeUntil, r.json.sub], [true, true, undefined, undefined, "still organised"], "PATCH leaves the owner's flags alone")
  r = await c("POST", "/api/items", { id: "fl", by: "a", ignored: false, pinned: false }); assert.deepEqual([r.json.ignored, r.json.pinned], [true, true], "…and so does POST")
  assert.equal((await c("PATCH", "/api/items/fl", { project: "  " })).code, 400, "an item cannot be moved to a folder with no name")

  // ----- sections: kept when sent with a tab, and not lost when a card's own tab is sent again -----
  r = await c("POST", "/api/items", { id: "sec1", project: "Folder one", tab: "tab-five", section: "section-one", title: "A rule", by: "a" }); assert.equal(r.json.section, "section-one")
  r = await c("POST", "/api/items", { id: "sec1", tab: "tab-five", text: "news", by: "a" }); assert.equal(r.json.section, "section-one", "the same tab again keeps the section")
  assert.equal((await c("PATCH", "/api/items/sec1", { tab: "tab-five" })).json.section, "section-one", "…with PATCH too")
  r = await c("POST", "/api/items", { id: "sec1", text: "more news", by: "a" }); assert.equal(r.json.unread, true); assert.equal(r.json.thread.length, 2)
  await c("POST", "/api/read", { id: "sec1" })
  r = await c("POST", "/api/items", { id: "sec1", text: "more news", by: "a" }); assert.equal(r.json.thread.length, 2); assert.equal(r.json.unread, false, "the same text again is not a new reply")
  assert.equal((await c("PATCH", "/api/items/sec1", { tab: "tab-three" })).json.section, undefined); await c("PATCH", "/api/items/sec1", { tab: "tab-five", section: "section-one" })
  r = await c("POST", "/api/items", { id: "sec1", tab: "tab-three", by: "a" }); assert.equal(r.json.section, undefined, "moving to another tab drops it")

  // ----- odd input gets a clear error and never breaks the board -----
  for (const bad of [{ tags: "Test" }, { files: "/tmp/x" }, { dates: "2027-01-11" }, { dates: [{ label: "no date" }] }]) {
    assert.equal((await c("POST", "/api/items", { project: "Folder one", tab: "tab-three", title: "odd", by: "a", ...bad })).code, 400, "refused: " + JSON.stringify(bad))
    assert.equal((await c("PATCH", "/api/items/fl", bad)).code, 400)
  }
  for (const body of ["null", "[1,2]", '"text"']) assert.equal((await fetch(B + "/api/items/fl", { method: "PATCH", body })).status, 400, "a body that is not {...} is refused: " + body)
  r = await c("POST", "/api/items", { id: 77, project: "Folder one", tab: "tab-three", title: "Number id", by: "a" }); assert.equal(r.json.id, "77"); assert.equal((await c("GET", "/api/items/77")).code, 200)
  assert.equal((await c("POST", "/api/handled", { id: 77, by: "a", reply: "did it" })).code, 200, "the old routes find a number id too")
  assert.equal((await c("POST", "/api/import", { items: [{ id: "odd-import", project: "Folder one", tab: "tab-three", title: "x", by: "a", tags: "Test" }] })).code, 400, "import checks the shape too")
  r = await c("POST", "/api/items", { project: "Folder one", tab: "constructor", title: "Odd tab name", by: "a" }); assert.equal(r.json.tab, "constructor")
  await c("POST", "/api/items", { id: "cur", project: "Folder one", tab: "tab-two", title: "Odd currency", by: "a", amount: { earned: 1, currency: "__proto__" } })
  M.totals((await c("GET", "/api/data")).json.items); assert.equal({}.earned, undefined, "an odd currency name changes no other object")
  await c("PATCH", "/api/items/cur", { amount: null })
  await slow(4991, "GET", "//"); assert.equal((await c("GET", "/api/config")).code, 200, "an odd address does not stop the server")
  assert.match((await c("GET", "/nope")).headers.get("cache-control"), /no-store/, "errors are not cached either")
  const bn = "বাংলা লেখা 🙂 ".repeat(30) + "শেষ"
  assert.equal(await slow(4991, "POST", "/api/items", { id: "bn", project: "Folder one", tab: "tab-three", title: "bn", by: "a", text: bn }, 100, true), 200)
  assert.equal((await c("GET", "/api/items/bn")).json.thread[0].text, bn, "a letter of several bytes that is cut in two by the network arrives whole")
  // a wrong shape on any route (agent or owner) is a 400 that names it, never a 500, and changes nothing: the page reads every one of these fields
  const flBefore = JSON.stringify((await c("GET", "/api/items/fl")).json)
  for (const [m, p, b] of [
    ["POST", "/api/items", { id: "shape", project: "Folder one", tab: "tab-three", title: "x", by: "a", text: 5 }], ["POST", "/api/item", { id: "shape", project: "Folder one", list: "tab-three", title: "x", by: "a", note: [] }],
    ["POST", "/api/items", { id: "shape", project: "Folder one", tab: "tab-three", title: "x", by: "a", link: { a: 1 } }], ["POST", "/api/items", { project: "Folder one", tab: "tab-four", by: "a", text: "ran", link: ["x"] }],
    ["POST", "/api/items", { id: "shape", project: "Folder one", tab: "tab-three", title: "x", by: "a", dates: [{ date: "2027-01-01", label: 5 }] }],
    ["POST", "/api/items/fl/messages", { by: "a", text: { x: 1 } }], ["POST", "/api/items/fl/messages", { by: "a", ask: true, text: 7 }],
    ["POST", "/api/handled", { id: "fl", by: "a", reply: [1] }], ["POST", "/api/ask", { id: "fl", by: "a", question: 7 }],
    ["POST", "/api/msg", { id: "fl", text: 7 }], ["POST", "/api/msg", { id: "fl", text: "ok", status: "nope" }],
    ["POST", "/api/answer", { id: "fl", status: "<b>x</b>" }], ["POST", "/api/answer", { id: "fl", title: { a: 1 } }],
    ["POST", "/api/flag", { id: "fl", snoozeUntil: { x: 1 } }], ["POST", "/api/flag", { id: "fl", snoozeUntil: "soon" }],
    ["POST", "/api/merge", { into: "fl", from: "bn" }], ["POST", "/api/import", { items: [null] }], ["POST", "/api/import", { items: "x" }],
    ["POST", "/api/items", { project: "Folder one", tab: "tab-four", by: "a" }],
  ]) { const x = await c(m, p, b); assert.equal(x.code, 400, "refused: " + m + " " + p + " " + JSON.stringify(b) + " -> " + JSON.stringify(x.json)) }
  assert.equal(JSON.stringify((await c("GET", "/api/items/fl")).json), flBefore, "…and the item is as it was")
  assert.equal((await c("GET", "/api/items/shape")).code, 404, "…and no item was made")
  // "__proto__" in a body is dropped at every depth: it never reaches an item or data.json
  for (const [p, body] of [["/api/items", '{"id":"pp","project":"Folder one","tab":"tab-three","title":"x","by":"a","amount":{"__proto__":{"earned":1},"currency":"USD"},"__proto__":{"ignored":true}}'],
    ["/api/import", '{"items":[{"id":"pp2","project":"Folder one","tab":"tab-three","title":"x","by":"a","thread":[],"__proto__":{"ignored":true}}]}']]) assert.equal((await fetch(B + p, { method: "POST", body })).status, 200)
  for (const id of ["pp", "pp2"]) { const t = await (await fetch(B + "/api/items/" + id)).text(); assert.ok(!t.includes("__proto__") && !JSON.parse(t).ignored, "no prototype key kept: " + id) }
  // the owner's own item cannot be deleted while another item is merged into it
  const ownItem = "own-2"; await c("POST", "/api/import", { items: [{ id: ownItem, project: "Folder one", tab: "tab-one", title: "Mine", by: "You" }] })
  await c("POST", "/api/items", { id: "into-mine", project: "Folder one", tab: "tab-one", title: "Joins mine", text: "x", by: "a" }); await c("POST", "/api/merge", { into: ownItem, from: ["into-mine"] })
  assert.equal((await c("POST", "/api/delete", { id: ownItem })).code, 400, "deleting it would leave a merged item pointing at nothing"); assert.equal((await c("GET", "/api/items/" + ownItem)).code, 200)
  assert.equal((await c("GET", "/nope")).headers.get("x-content-type-options"), "nosniff", "answers are never read as another type")

  // ----- two writes at once: the slow one must not save over the fast one -----
  for (const [m, path, body] of [["POST", "/api/items", { id: "slow1", project: "Folder one", tab: "tab-three", title: "Slow", by: "a" }], ["POST", "/api/item", { id: "slow1", note: "old route", by: "a" }], ["PATCH", "/api/items/slow1", { sub: "slow patch" }], ["POST", "/api/items/slow1/messages", { by: "a", text: "slow reply" }]]) {
    const going = slow(4991, m, path, body), mine = "said while " + m + " " + path + " was on its way"
    await wait(100); assert.equal((await c("POST", "/api/msg", { id: "t1", text: mine })).code, 200)
    assert.equal(await going, 200)
    assert.ok((await c("GET", "/api/items/t1")).json.thread.some((x) => x.text === mine), "the owner's message survives a slow " + m + " " + path)
  }
  r = await c("GET", "/api/items/slow1"); assert.equal(r.json.sub, "slow patch"); assert.ok(r.json.thread.some((x) => x.text === "slow reply"), "…and the slow writes are saved too")
  await countsMatch(A)

  // ----- status lines: at most 3 per folder, written by agents through /api/status, changed or deleted by the owner on the page -----
  {
    const S = (m, b, qs = "") => c(m, "/api/status" + qs, b), P = "Folder one", day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA")
    assert.deepEqual((await S("GET", undefined, "?folder=" + A)).json, [], "a folder starts with no lines")
    r = await S("PUT", { project: "folder one", id: "money", label: "Money", value: "AED 0 earned · AED 0 spent", by: "agent-1" })
    assert.equal(r.code, 200); assert.deepEqual([r.json.project, r.json.tone, r.json.by, r.json.toneNow, "daysLeft" in r.json], [P, "muted", "agent-1", "muted", false], "a new line: grey, in the folder as it is written on the board, no countdown")
    r = await S("PUT", { project: P, id: "goal", label: "Goal", value: "Earn a lot", date: day(28), icon: "flag", detail: "Line one\nLine two", by: "agent-1" }); assert.deepEqual([r.json.daysLeft, r.json.toneNow, r.json.icon, r.json.detail], [28, "muted", "flag", "Line one\nLine two"], "a date gives a live countdown")
    r = await S("POST", { project: P, id: "costs", label: "Costs for later", value: "Steam US$100", by: "agent-2" }); assert.equal(r.code, 200, "POST works like PUT")
    r = await S("PUT", { project: P, id: "fourth", label: "One more", value: "x", by: "agent-1" })
    assert.equal(r.code, 400); assert.equal(r.json.error, "at most 3 status lines per folder (it has 3: money, goal, costs). Update one of them or delete one first.", "a 4th line is refused, in plain words")
    r = await S("POST", { project: P, id: "fourth", label: "One more", value: "x", by: "agent-1" }); assert.equal(r.code, 400, "…through POST too")
    r = await c("POST", "/api/status/edit", { project: P, id: "fifth", label: "The owner's", value: "x" }); assert.equal(r.code, 404, "the owner's Edit only changes a line that is there: no 4th line, and a line deleted meanwhile is not made again"); assert.match(r.json.error, /deleted meanwhile/)
    assert.deepEqual((await S("GET", undefined, "?folder=" + A)).json.map((x) => x.id), ["money", "goal", "costs"], "still 3, in the order they were added")
    // update by id: only what is sent changes; the line keeps the agent that made it
    r = await S("PUT", { project: P, id: "money", value: "AED 120 earned · AED 5 spent", tone: "green", by: "agent-2" })
    assert.deepEqual([r.json.label, r.json.value, r.json.tone, r.json.by, r.json.updatedBy], ["Money", "AED 120 earned · AED 5 spent", "green", "agent-1", "agent-2"], "an update by id keeps the label and the maker, and says who changed it")
    assert.equal((await S("GET", undefined, "?folder=" + A)).json.length, 3, "an update never makes a second line")
    r = await S("PUT", { project: P, id: "goal", date: day(7), by: "agent-1" }); assert.deepEqual([r.json.daysLeft, r.json.toneNow], [7, "orange"], "a week away or less: orange")
    r = await S("PUT", { project: P, id: "goal", date: "", icon: null, detail: "", by: "agent-1" }); assert.deepEqual(["date" in r.json, "icon" in r.json, "detail" in r.json, "daysLeft" in r.json, r.json.toneNow], [false, false, false, false, "muted"], "an empty value takes date, icon and detail away")
    // bad input: a plain error each time, and nothing is saved
    const good = { project: P, id: "money", label: "Money", value: "v", by: "agent-1" }
    for (const [bad, why] of [[{ id: "Has Space" }, /id must be/], [{ id: 7 }, /id must be/], [{ id: "x".repeat(41) }, /id must be/], [{ label: "" }, /label must be a text/], [{ label: "x".repeat(25) }, /label is too long: at most 24 characters \(you sent 25\)/], [{ value: "x".repeat(121) }, /value is too long: at most 120/],
      [{ value: "two\nlines" }, /value must be one line/], [{ value: 5 }, /value must be a text/], [{ tone: "pink" }, /tone must be one of: muted, green, orange, red/], [{ icon: "<b>x</b>" }, /icon must be a Lucide icon name/], [{ date: "31 Dec" }, /date must be a real day/], [{ date: "2026-02-31" }, /date must be a real day/],
      [{ detail: "x".repeat(4001) }, /detail is too long/], [{ detail: 9 }, /detail must be a text/], [{ by: "You" }, /reserved for the owner/], [{ by: "" }, /by \(your agent name\) is required/], [{ by: undefined }, /by \(your agent name\) is required/], [{ project: "Nowhere" }, /no such folder: "Nowhere"/], [{ project: "" }, /project \(the folder name\) is required/],
      [{ amount: 5 }, /unknown field "amount"/], [{ title: "x" }, /unknown field "title"/]]) {
      r = await S("PUT", { ...good, ...bad }); assert.equal(r.code, 400, "refused: " + JSON.stringify(bad)); assert.match(r.json.error, why)
    }
    r = await S("PUT", { project: P, id: "new-one", by: "agent-1" }); assert.equal(r.code, 400, "a new line needs a label and a value")
    for (const body of ["null", "[1]", "not json"]) assert.equal((await fetch(B + "/api/status", { method: "PUT", body })).status, 400)
    assert.equal((await S("GET", undefined, "?folder=" + A)).json.find((x) => x.id === "money").value, "AED 120 earned · AED 5 spent", "a refused call changes nothing")
    r = await S("PUT", { project: P, id: "money", detail: "see https://www.messenger.com/t/1 ok", by: "agent-1" }); assert.ok(!r.json.detail.includes("messenger.com"), "blocked links are taken out here too")
    assert.ok(!(await M.folders(cfg, (await c("GET", "/api/data")).json)).includes("Nowhere"), "a status line cannot make a folder")
    // delete: only the agent that made the line, or the owner
    r = await S("DELETE", undefined, `?folder=${A}&id=costs&by=agent-1`); assert.equal(r.code, 403); assert.match(r.json.error, /only "agent-2" \(the agent that made this line\) or the owner can delete it/)
    r = await S("DELETE", undefined, `?folder=${A}&id=money&by=agent-2`); assert.equal(r.code, 403, "changing a line does not make it yours")
    assert.equal((await S("DELETE", undefined, `?folder=${A}&id=costs`)).code, 400, "by is needed"); assert.equal((await S("DELETE", undefined, `?folder=${A}&id=costs&by=You`)).code, 400, "an agent cannot say it is the owner")
    assert.equal((await S("DELETE", undefined, `?folder=${A}&id=nope&by=agent-2`)).code, 404)
    r = await S("DELETE", undefined, `?folder=${A}&id=costs&by=agent-2`); assert.equal(r.code, 200); assert.equal(r.json.deleted.id, "costs")
    assert.deepEqual((await S("GET", undefined, "?folder=" + A)).json.map((x) => x.id), ["money", "goal"])
    r = await S("PUT", { project: P, id: "third", label: "Third", value: "fits again", by: "agent-3" }); assert.equal(r.code, 200, "after a delete there is room again")
    // the owner on the page: change any line, delete any line
    r = await c("POST", "/api/status/edit", { project: P, id: "third", value: "the owner's words", by: "someone" }); assert.deepEqual([r.json.value, r.json.by, r.json.updatedBy], ["the owner's words", "agent-3", "You"])
    assert.equal((await c("POST", "/api/status/edit", { project: P, id: "third", value: "" })).code, 400, "the owner's edits are checked too")
    assert.equal((await c("POST", "/api/status/delete", { project: P, id: "third" })).code, 200); assert.equal((await c("POST", "/api/status/delete", { project: P, id: "third" })).code, 404)
    // history: every update keeps the version before it; an owner's edit waits for an agent's reply, side by side old and new
    r = await S("PUT", { project: P, id: "hist", label: "Hist", value: "v1", by: "agent-3" }); assert.equal(r.json.history, undefined, "a new line has no history")
    r = await S("PUT", { project: P, id: "hist", value: "v2", by: "agent-3" }); assert.deepEqual(r.json.history.map((h) => [h.value, h.by]), [["v1", "agent-3"]], "an update keeps the old version")
    r = await S("PUT", { project: P, id: "hist", value: "v2", by: "agent-3" }); assert.equal(r.json.history.length, 1, "a call that changes nothing adds no version")
    r = await c("POST", "/api/status/edit", { project: P, id: "hist", value: "owner v3", detail: "his words" }); assert.deepEqual([r.json.history.map((h) => h.value), r.json.pending], [["v1", "v2"], true], "the owner's edit is kept too, and waits for the agents")
    r = await c("POST", "/api/status/edit", { project: P, id: "hist", value: "owner v4" }); assert.equal(r.json.history.length, 3)
    let pend = (await c("GET", "/api/pending?folder=" + A)).json.find((x) => x.kind === "status" && x.id === "hist")
    assert.deepEqual([pend.changed.from.value, pend.changed.from.by, pend.changed.to.value, pend.changed.to.by, pend.changed.to.detail], ["v2", "agent-3", "owner v4", "You", "his words"], "pending shows the version before his edits and his newest one")
    r = await S("PUT", { project: P, id: "hist", value: "agent overwrites", by: "agent-3" }); assert.equal(r.code, 409); assert.match(r.json.error, /^The owner edited this line; reply first via POST \/api\/status\/hist\/reply/)
    assert.equal((await S("DELETE", undefined, `?folder=${A}&id=hist&by=agent-3`)).code, 409, "…nor delete it"); assert.equal((await S("GET", undefined, "?folder=" + A)).json.find((x) => x.id === "hist").value, "owner v4", "his edit stays")
    assert.equal((await c("POST", "/api/status/hist/reply", { project: P, by: "You", text: "x" })).code, 400, "the owner cannot reply as an agent"); assert.equal((await c("POST", "/api/status/hist/reply", { project: P, by: "agent-3", text: "" })).code, 400)
    assert.equal((await c("POST", "/api/status/nope/reply", { project: P, by: "agent-3", text: "x" })).code, 404)
    r = await c("POST", "/api/status/hist/reply", { project: P, by: "agent-3", text: "Changed my rules to match." }); assert.equal(r.code, 200); assert.deepEqual([r.json.pending, r.json.replies.map((x) => x.text)], [false, ["Changed my rules to match."]])
    assert.ok(!(await c("GET", "/api/pending?folder=" + A)).json.some((x) => x.kind === "status"), "the reply clears pending")
    r = await S("PUT", { project: P, id: "hist", value: "v5", by: "agent-3" }); assert.deepEqual([r.code, r.json.history.map((h) => h.value)], [200, ["v1", "v2", "owner v3", "owner v4"]], "after the reply the agent may update again, and nothing was lost")
    assert.equal((await c("POST", "/api/status/delete", { project: P, id: "hist" })).code, 200)
    // each folder has its own 3; the lines travel with /api/data; items and counts do not see them
    await S("PUT", { project: "Brand New", id: "money", label: "Money", value: "other folder", by: "agent-9" })
    assert.deepEqual((await S("GET", undefined, "?folder=Brand%20New")).json.map((x) => x.value), ["other folder"]); assert.equal((await S("GET")).json.length, 3, "no folder given: the lines of all folders")
    d = (await c("GET", "/api/data")).json; assert.equal(d.status.length, 3); assert.deepEqual(M.statusLines(cfg, d, P).map((x) => x.id), ["money", "goal"], "the page reads them from /api/data")
    assert.ok(!d.items.some((i) => i.id === "money" || i.label === "Money"), "a status line is not an item"); await countsMatch(A)
    assert.equal((await c("GET", "/api/config")).json.maxStatusLines, 3, "the limit is passed to the page")
    // two writes at once: a slow status write must not save over a fast one, and the other way round
    let going = slow(4991, "PUT", "/api/status", { project: P, id: "goal", value: "slow status write", by: "agent-1" })
    await wait(100); assert.equal((await c("POST", "/api/msg", { id: "t1", text: "said during a slow status write" })).code, 200); assert.equal(await going, 200)
    assert.ok((await c("GET", "/api/items/t1")).json.thread.some((x) => x.text === "said during a slow status write")); assert.equal((await S("GET", undefined, "?folder=" + A)).json[1].value, "slow status write")
    going = slow(4991, "POST", "/api/items", { id: "slow2", project: P, tab: "tab-three", title: "Slow item", by: "a" })
    await wait(100); await S("PUT", { project: P, id: "money", value: "fast status write", by: "agent-1" }); assert.equal(await going, 200)
    assert.equal((await S("GET", undefined, "?folder=" + A)).json[0].value, "fast status write", "a slow item write does not undo a status line"); assert.equal((await c("GET", "/api/items/slow2")).code, 200)
    r = await call(B, "PUT", "/api/status", { ...good }, { origin: "http://evil.example" }); assert.equal(r.code, 403, "other websites cannot write status lines")
  }

  // ----- the owner's clean-up: remove items of any author, saved in full first -----
  await c("POST", "/api/items", { id: "rm1", project: "Folder one", tab: "scratch10", title: "Remove me", text: "kept in the file", by: "a" })
  await c("POST", "/api/items", { id: "rm2", project: "Folder one", tab: "scratch10", title: "Merged into rm1", by: "a" }); await c("POST", "/api/merge", { into: "rm1", from: ["rm2"] })
  assert.equal((await c("POST", "/api/remove", {})).code, 400); assert.equal((await c("POST", "/api/remove", { ids: ["rm1", "no-such"] })).code, 404, "an id that is not there stops the whole call")
  r = await c("POST", "/api/remove", { ids: ["rm1"] }); assert.equal(r.code, 400); assert.match(r.json.error, /"rm2" is merged into "rm1": list it too/)
  assert.equal((await c("GET", "/api/items/rm1")).code, 200, "…and nothing was removed")
  r = await c("POST", "/api/remove", { ids: ["rm1", "rm2"] }); assert.equal(r.json.removed, 2); assert.deepEqual(r.json.items.map((x) => x.id), ["rm1", "rm2"])
  assert.deepEqual(JSON.parse(fs.readFileSync(r.json.savedTo, "utf8")).map((x) => [x.id, x.thread?.length]), [["rm1", 1], ["rm2", 0]], "the removed items are saved in full before they go")
  assert.equal((await c("GET", "/api/items/rm1")).code, 404); await countsMatch(A)

  // ----- no tab or folder name means anything: the same names as the old special tabs are plain lists here -----
  {
    const F = "Brand New"
    for (const tab of ["needs", "runs", "team", "waiting", "Tab one", "Tab two"]) await c("POST", "/api/items", { project: F, tab, title: "In " + tab, by: "agent-9", text: "x" })
    await c("POST", "/api/items", { project: F, tab: "runs", title: "A second one", by: "agent-9", text: "y" }) // a "runs" tab is not a run tab unless config says lines: true
    await c("POST", "/api/items/" + (await c("GET", `/api/items?folder=${F}&tab=needs`)).json[0].id + "/messages", { by: "agent-9", text: "Is this a question?", ask: true })
    assert.deepEqual(await countsMatch("Brand%20New"), { leads: 2, needs: 1, runs: 2, team: 1, waiting: 1, "tab-one": 1, "tab-two": 1 }, "every name is just a tab; a question stays where its item is; nothing is grouped apart")
    assert.deepEqual((await c("GET", `/api/items?folder=${F}&tab=runs`)).json.map((x) => x.thread.length), [1, 1], "two posts to a tab called runs are two items")
    assert.deepEqual((await c("GET", `/api/items?folder=${F}&tab=Tab%20one`)).json.map((x) => x.tab), ["tab-one"], "a tab is found by its label too")
  }
  // ----- the rules of the agents (before / after): saved through the API, read back by the agent, in the data, in the help page and the info panel -----
  {
    const R = (m, p, b, h) => call(B, m, "/api/agents/" + p, b, h), E = "Folder%20one"
    r = await R("PUT", E + "/rule-bot", { before: "Read the inbox first.", after: "Post one run line." })
    assert.deepEqual([r.code, r.json.project, r.json.agent, r.json.before, r.json.after], [200, "Folder one", "rule-bot", "Read the inbox first.", "Post one run line."], "an agent's rules are saved through the API")
    r = await R("PUT", E + "/rule-bot", { after: "Post two lines." }); assert.deepEqual([r.json.before, r.json.after], ["Read the inbox first.", "Post two lines."], "only what is sent changes")
    r = await R("GET", E + "/rule-bot"); assert.deepEqual([r.code, r.json.before, r.json.after], [200, "Read the inbox first.", "Post two lines."], "the agent reads its own rules when it starts")
    r = await R("GET", E + "/never-seen"); assert.deepEqual([r.code, r.json.before, r.json.after], [200, "", ""], "an agent with no rules has empty rules")
    r = await c("GET", "/api/agents?folder=" + E); assert.deepEqual(r.json.find((x) => x.agent === "rule-bot"), { project: "Folder one", agent: "rule-bot", before: "Read the inbox first.", after: "Post two lines." })
    assert.ok(r.json.some((x) => x.agent === "agent-1" && x.before === "" && x.after === ""), "an agent that only wrote in the folder is listed, with empty rules")
    d = (await c("GET", "/api/data")).json; assert.deepEqual(d.agents.map((x) => [x.project, x.agent, x.before, x.after]), [["Folder one", "rule-bot", "Read the inbox first.", "Post two lines."]], "stored in the data file, beside the items")
    assert.deepEqual(M.about(cfg, d, "Folder one").rules.map((x) => x.agent), ["rule-bot"], "the info panel shows them")
    r = await R("PUT", "folder%20ONE/RULE-BOT", { before: "" }); assert.deepEqual([r.json.agent, r.json.before, r.json.after], ["rule-bot", "", "Post two lines."], "folder and agent match without caring about capitals; an empty text empties it")
    assert.equal((await c("GET", "/api/data")).json.agents.length, 1, "…and it is still one entry")
    r = await R("POST", E + "/rule-bot", { before: "x".repeat(4000) }); assert.equal(r.code, 200, "4000 characters are fine")
    for (const [p, b, why] of [[E + "/rule-bot", { before: "x".repeat(4001) }, /before is too long: at most 4000 characters \(you sent 4001\)/], [E + "/rule-bot", { after: 5 }, /after must be a text/], [E + "/rule-bot", {}, /send "before" and\/or "after"/],
      [E + "/You", { before: "x" }, /reserved for the owner/], ["Nowhere/rule-bot", { before: "x" }, /no such folder/], [E + "/" + "n".repeat(61), { before: "x" }, /1 to 60 characters/]]) { r = await R("PUT", p, b); assert.equal(r.code, 400, "refused: " + p + JSON.stringify(b).slice(0, 30)); assert.match(r.json.error, why) }
    assert.equal((await R("GET", E + "/rule-bot")).json.before.length, 4000, "a refused call changes nothing")
    await R("PUT", E + "/rule-bot", { before: "Read the inbox first." })
    assert.equal((await R("PUT", E + "/rule-bot", { before: "x" }, { origin: "http://evil.example" })).code, 403, "other websites cannot write them")
    const g1 = await (await fetch(B + "/api")).text(); for (const k of ["Agent rules: before and after", "/api/agents/Folder%20one/my-agent", '`rule-bot` before "Read the inbox first.", after "Post two lines."', "GET /api/agents"]) assert.ok(g1.includes(k), "help page mentions " + k)
  }
  // ----- the page only reads and answers: no New button, and no route the page calls adds an item -----
  {
    const html = await (await fetch(B + "/")).text(), used = [...new Set(html.match(/\/api\/[a-z]+(?:\/[a-z]+)?/g))].sort()
    assert.deepEqual(used, ["/api/answer", "/api/config", "/api/data", "/api/delete", "/api/flag", "/api/msg", "/api/read", "/api/status/delete", "/api/status/edit", "/api/version"], "the page calls only these routes: none of them adds an item")
    assert.ok(!/openNew|newBtn|newBox|addNew|\/api\/new/.test(html), "the page has no New button, box or key")
    for (const p of used) { const a = await c("GET", p), b = await c("POST", p, {}); assert.ok(!(/^not found: /.test(a.json?.error || "") && /^not found: /.test(b.json?.error || "")), "the server has the route the page calls: " + p) }
    for (const [m, p] of [["POST", "/api/new"], ["PUT", "/api/new"], ["POST", "/api/add"], ["POST", "/api/create"]]) assert.equal((await c(m, p, { project: "Folder one", tab: "tab-one", title: "x" })).code, 404, "no owner route to add an item: " + p)
  }

  // ----- the help page is built from the board itself -----
  const g = await (await fetch(B + "/api")).text()
  for (const k of ["Folder one", "Brand New", "`leads`", "/api/pending", "POST /api/items", "run items", "state=ignored", "snoozeUntil", "Older routes", "reserved", "`old-rules` → `tab-five#section-one`", "PUT /api/agents/<folder>/<agent>", "At most 10 tags per item", "Status lines: at most 3 per folder", "PUT /api/status", "at most 3 status lines per folder (it has 3: a, b, c). Update one of them or delete one first."]) assert.ok(g.includes(k), "help page mentions " + k)
  // storage: atomic file + one backup per day
  assert.ok(fs.existsSync(s.dir + "/data.json")); assert.ok(!fs.existsSync(s.dir + "/data.json.tmp")); assert.equal(fs.readdirSync(s.dir + "/backups").filter((x) => x.startsWith("data-")).length, 1)
  console.log("ok: table settings over /api/config, new folder and tab from data, at most 10 tags on every write route (items, old routes, log, import, merge), counts = lists, loop, open questions and their mark, any tab name, agent rules, the page calls no add route, dates and money, run items, old routes, errors, owner tools, import, safety, owner flags, sections, odd input, two writes at once, status lines (limit 3 with the exact refusal, update by id, delete, who may delete, bad input, days left), remove, docs, storage")
} finally { s.p.kill() }

// an old status line with no history field still loads, updates and shows in /api/pending after an owner edit
const old = await boot(4995, {}, JSON.stringify({ projects: ["Folder one"], items: [], status: [{ project: "Folder one", id: "money", label: "Money", value: "old", tone: "muted", by: "a" }] }))
try {
  let r = await call(old.base, "GET", "/api/status?folder=Folder%20one"); assert.deepEqual([r.code, r.json[0].value], [200, "old"])
  r = await call(old.base, "POST", "/api/status/edit", { project: "Folder one", id: "money", value: "new" }); assert.deepEqual([r.json.history.map((h) => [h.value, h.by, h.date]), r.json.pending], [[["old", "a", null]], true])
  r = await call(old.base, "GET", "/api/pending"); assert.deepEqual(r.json.map((x) => [x.kind, x.changed.from.value, x.changed.to.value]), [["status", "old", "new"]])
  console.log("ok: status line history (every update kept, owner edit pending with from/to, agent PUT refused until it replies, reply clears pending, an old line with no history)")
} finally { old.p.kill() }

// a data.json that cannot be read stops the board with an error; it is never replaced by an empty one
const broken = '{"projects":["Folder one"],"items":[{"id":"keep","project":"Folder one","tab":"needs","title":"Keep me","by":"a","thread":[]}'
const k = await boot(4993, {}, broken)
try {
  assert.equal((await call(k.base, "GET", "/api/data")).code, 500)
  assert.equal((await call(k.base, "POST", "/api/items", { project: "Folder one", tab: "needs", title: "x", by: "a" })).code, 500)
  assert.equal(fs.readFileSync(k.dir + "/data.json", "utf8"), broken, "the broken file is left as it is, to be repaired or put back from backups/")
  const e500 = (await call(k.base, "GET", "/api/data")).json.error; assert.match(e500, /^server error: /); assert.ok(!e500.includes(k.dir), "a server error does not show where the files are")
  fs.writeFileSync(k.dir + "/data.json", "{}"); fs.writeFileSync(k.dir + "/backups", "not a folder") // a write that fails inside the file system
  const eFs = (await call(k.base, "POST", "/api/items", { project: "Folder one", tab: "needs", title: "x", text: "x", by: "a" })).json.error
  assert.ok(eFs && !eFs.includes(k.dir) && !eFs.includes(os.tmpdir()), "a file system error does not show the path either: " + eFs); fs.rmSync(k.dir + "/backups"); fs.writeFileSync(k.dir + "/data.json", broken)
  // older data: an item with no tab still loads (it shows in "other") instead of stopping the whole board
  fs.writeFileSync(k.dir + "/data.json", broken + "]}")
  const d = (await call(k.base, "GET", "/api/data")).json
  assert.equal(d.items.length, 1)
  fs.writeFileSync(k.dir + "/data.json", JSON.stringify({ items: [{ id: "old", project: "Folder one", list: "ideas", title: "No tab", by: "a", thread: [] }] }))
  assert.equal((await call(k.base, "GET", "/api/data")).code, 200)
  assert.equal((await call(k.base, "GET", "/api/counts?folder=Folder%20one")).json.tabs.find((t) => t.key === "other").count, 1)
  const odd = JSON.stringify({ items: [], status: { money: "x" } }); fs.writeFileSync(k.dir + "/data.json", odd)
  assert.equal((await call(k.base, "PUT", "/api/status", { project: "Folder one", id: "a", label: "A", value: "v", by: "a" })).code, 500, "status lines of the wrong shape stop the board with an error")
  assert.equal(fs.readFileSync(k.dir + "/data.json", "utf8"), odd, "…and the file is left as it is")
  fs.writeFileSync(k.dir + "/data.json", broken)
  assert.equal((await call(k.base, "PUT", "/api/status", { project: "Folder one", id: "a", label: "A", value: "v", by: "a" })).code, 500); assert.equal(fs.readFileSync(k.dir + "/data.json", "utf8"), broken, "a status write never replaces a broken file either")
  console.log("ok: a broken data file is never overwritten (by an item or by a status line), older data without a tab still loads")
} finally { k.p.kill() }

// one kind of thing per tab: a folder whose tabs say what they hold. Required fields, one item per agent, only its own tabs,
// and a tab it gave up (money) is refused in plain words, on every route an agent or an old agent can write through.
const KF = { name: "Kinds", fixedTabs: true, oldLists: { log: "runs" },
  movedTabs: { money: "Money is not a tab any more. It is a status line: PUT /api/status.", rules: "Rules live in the skill." },
  tabs: [{ key: "needs", label: "Needs you", kind: "a task only the owner can do", required: ["title", "text"], buttons: ["done"], hide: ["done"] },
    { key: "ideas", label: "Ideas", kind: "a money plan with a stage", required: ["title", "stage"], stages: ["New", "Trying", "Dropped"], hide: ["Dropped"] },
    { key: "products", label: "Products", kind: "something built or published", required: ["title", "where"] },
    { key: "runs", label: "Runs", lines: true, kind: "one card per run" },
    { key: "team", label: "Team", kind: "exactly one item per agent", required: ["agent", "sub", "lastRun", "lastResult"], unique: "agent" }] }
const oldMoney = { id: "old-m", project: "Kinds", tab: "needs", list: "money", title: "A need that came from the old money list", by: "Agents", status: "open", thread: [{ date: "2026-01-01T00:00:00.000Z", by: "Agents", text: "Pay this" }] }
const kb = await boot(4994, { folders: [KF, { name: "Loose" }], skill: { name: "board-skill", path: "/skills/board-skill/SKILL.md" } }, JSON.stringify({ projects: ["Kinds", "Loose"], items: [oldMoney] }))
try {
  const c = (m, p, b) => call(kb.base, m, p, b), F = "Kinds", kcfg = { folders: [KF] }
  const refused = async (m, p, b, why) => { const r = await c(m, p, b); assert.equal(r.code, 400, `must be refused: ${m} ${p} ${JSON.stringify(b)}`); assert.match(r.json.error, why); return r }
  const count = async (tab) => (await c("GET", "/api/counts?folder=" + F)).json.tabs.find((t) => t.key === tab).count
  let r
  // needs: a title and a text
  await refused("POST", "/api/items", { project: F, tab: "needs", title: "No text", by: "a" }, /^"text" is missing\. The Needs you tab holds one kind of thing: a task only the owner can do\. Every item there needs: title, text\.$/)
  r = await c("POST", "/api/items", { id: "n1", project: F, tab: "needs", title: "Sign in", text: "Please sign in", by: "a" }); assert.equal(r.code, 200)
  r = await c("POST", "/api/item", { id: "n2", project: F, list: "needs", kind: "needs", title: "Old route", note: "What\nx\n\n----------\nMy answer: " }); assert.equal(r.code, 200, "the old route's note is the text")
  await refused("POST", "/api/item", { project: F, list: "needs", title: "Old route, no note" }, /"text" is missing/)
  r = await c("POST", "/api/items", { id: "n1", sub: "an update needs no new text", by: "a" }); assert.equal(r.code, 200); assert.equal(r.json.thread.length, 1)
  // ideas: a stage, one of the tab's own
  r = await c("POST", "/api/items", { id: "i1", project: F, tab: "ideas", title: "Sell hats", by: "a" }); assert.equal(r.json.stage, "New", "no stage sent: the tab's first stage")
  r = await c("POST", "/api/item", { id: "i2", project: F, list: "ideas", title: "Old route idea", note: "x" }); assert.equal(r.json.stage, "New", "…for an old agent too")
  r = await c("POST", "/api/items", { id: "i1", stage: "trying", by: "a" }); assert.equal(r.json.stage, "Trying", "a stage is matched without caring about capitals")
  await refused("POST", "/api/items", { id: "i1", stage: "Banana", by: "a" }, /^stage must be one of: New, Trying, Dropped \(you sent "Banana"\)$/)
  await refused("PATCH", "/api/items/i1", { stage: "Soon" }, /stage must be one of/); assert.equal((await c("GET", "/api/items/i1")).json.stage, "Trying", "a refused change leaves the item as it was")
  await refused("POST", "/api/items", { id: "i1", stage: 5, by: "a" }, /stage must be a text/)
  // products: where it lives (taken from the link when there is one)
  await refused("POST", "/api/items", { project: F, tab: "products", title: "A tool", by: "a" }, /^"where" is missing\. The Products tab holds one kind of thing: something built or published\. Every item there needs: title, where\.$/)
  r = await c("POST", "/api/items", { id: "p1", project: F, tab: "products", title: "A tool", link: "https://www.apify.com/me/tool", by: "a" }); assert.equal(r.json.where, "apify.com", "no where sent: the site of the link")
  r = await c("POST", "/api/items", { id: "p2", project: F, tab: "products", title: "A pack", where: "On this Mac", by: "a" }); assert.equal(r.code, 200)
  await refused("PATCH", "/api/items/p2", { where: "" }, /"where" is missing/); await refused("POST", "/api/items", { id: "p2", where: "  ", by: "a" }, /"where" is missing/); assert.equal((await c("GET", "/api/items/p2")).json.where, "On this Mac", "a required field cannot be emptied")
  // team: exactly one item per agent
  const card = { project: F, tab: "team", agent: "bot-1", sub: "Builds things", lastRun: "2026-12-03T19:20:00+04:00", lastResult: "worked", by: "bot-1" }
  await refused("POST", "/api/items", { project: F, tab: "team", title: "A rule", text: "Always be kind", by: "a" }, /^"agent" and "sub" and "lastRun" and "lastResult" are missing\. The Team tab holds one kind of thing: exactly one item per agent\./)
  await refused("POST", "/api/items", { ...card, lastRun: undefined }, /^"lastRun" is missing\./); await refused("POST", "/api/items", { ...card, lastRun: "yesterday" }, /lastRun must be a date and time/); await refused("POST", "/api/items", { ...card, agent: 7 }, /agent must be a text/)
  r = await c("POST", "/api/items", card); assert.equal(r.code, 200); assert.equal(r.json.title, "bot-1", "the card is called by its agent"); const cardId = r.json.id
  r = await c("POST", "/api/items", { ...card, lastResult: "failed: no network", lastRun: "2026-12-04T08:00:00+04:00" }); assert.equal(r.json.id, cardId, "the same agent again, with no id: the same card"); assert.equal(r.json.lastResult, "failed: no network")
  r = await c("POST", "/api/items", { ...card, agent: "BOT-1" }); assert.equal(r.json.id, cardId, "capitals do not make a second card")
  r = await c("POST", "/api/items", { ...card, id: "another-id" }); assert.equal(r.json.id, cardId, "…and neither does another id: the agent has its card"); assert.equal((await c("GET", "/api/items/another-id")).code, 404)
  r = await c("POST", "/api/items", { ...card, agent: "bot-2", id: "team-bot-2", section: "rules" }); assert.equal(r.code, 200); assert.equal(r.json.section, undefined, "a heading the tab does not have is dropped")
  await refused("PATCH", "/api/items/team-bot-2", { agent: "bot-1" }, /^Team already has an item with agent "bot-1": its id is ".+"\. Update that one\./); await refused("POST", "/api/items", { id: "team-bot-2", agent: "bot-1", by: "a" }, /already has an item with agent/); await refused("PATCH", "/api/items/team-bot-2", { lastResult: "" }, /"lastResult" is missing/)
  r = await c("PATCH", "/api/items/team-bot-2", { lastRun: "2026-12-05T10:00:00+04:00", lastResult: "worked" }); assert.equal(r.code, 200, "an agent keeps its own card up to date with one PATCH")
  assert.equal(await count("team"), 2, "two agents, two rows")
  // moving: an item must fit the tab it lands in
  await refused("PATCH", "/api/items/i1", { tab: "team" }, /"agent" and "sub"/); await refused("PATCH", "/api/items/n1", { tab: "products" }, /"where" is missing/); await refused("PATCH", "/api/items/i1", { tab: "runs" }, /cannot be moved into or out of a run tab/)
  r = await c("PATCH", "/api/items/p2", { tab: "ideas" }); assert.deepEqual([r.json.tab, r.json.stage], ["ideas", "New"], "a move that fits works, and the item keeps its messages"); await c("PATCH", "/api/items/p2", { tab: "products" })
  // only the folder's own tabs
  await refused("POST", "/api/items", { project: F, tab: "finance", title: "A new tab by mistake", by: "a" }, /^"finance" is not a tab of Kinds\. Its tabs: needs, ideas, products, runs, team\./)
  await refused("POST", "/api/item", { project: F, list: "dates", title: "Old list", note: "x" }, /"dates" is not a tab of Kinds/); await refused("PATCH", "/api/items/i1", { tab: "finance" }, /is not a tab of Kinds/)
  r = await c("POST", "/api/items", { id: "loose1", project: "Loose", tab: "anything", title: "A folder without the setting takes any tab", by: "a" }); assert.equal(r.code, 200)
  await refused("PATCH", "/api/items/loose1", { project: F }, /"anything" is not a tab of Kinds/); await refused("PATCH", "/api/items/loose1", { project: F, tab: "team" }, /"agent" and "sub"/)
  assert.equal((await c("GET", "/api/items/loose1")).json.project, "Loose", "an item cannot be moved in from another folder unless it fits")
  // money (and rules) are not tabs any more: refused with the message that says where it goes now
  const MOVED = "Money is not a tab any more. It is a status line: PUT /api/status."
  for (const [m, p, b] of [["POST", "/api/items", { project: F, tab: "money", title: "Sale", by: "a", amount: { earned: 5, currency: "USD" } }], ["POST", "/api/items", { project: F, tab: "Money", title: "By its old label", by: "a" }], ["POST", "/api/item", { project: F, list: "money", title: "Old route", note: "x" }],
    ["POST", "/api/threads", { project: F, tab: "money", title: "Old name of the route", by: "a" }], ["PATCH", "/api/items/i1", { tab: "money" }], ["PATCH", "/api/items/i1", { list: "money" }],
    ["POST", "/api/import", { items: [{ id: "imp-money", project: F, tab: "money", title: "From an old archive", by: "a" }] }]]) { r = await c(m, p, b); assert.equal(r.code, 400, `${m} ${p}`); assert.equal(r.json.error, MOVED, `${m} ${p} says where money goes now`) }
  await refused("POST", "/api/item", { project: F, list: "rules", title: "Be kind", note: "Rule" }, /^Rules live in the skill\.$/)
  assert.ok(!(await c("GET", "/api/counts?folder=" + F)).json.tabs.some((t) => t.key === "money" || t.key === "other" || t.key === "rules"), "no money tab came back")
  r = await c("POST", "/api/item", { id: "old-m", project: F, list: "money", note: "An old agent sends its own card again, with the old list name" }); assert.equal(r.code, 200, "a card that came from the old money list can still be updated by its old agent"); assert.equal(r.json.tab, "needs")
  r = await c("PUT", "/api/status", { project: F, id: "money", label: "Money", value: "USD 5 earned", by: "a" }); assert.equal(r.code, 200, "…and money has its own place")
  // the other write routes keep to the same rules
  await refused("POST", "/api/import", { items: [{ id: "imp-rule", project: F, tab: "team", section: "rules", title: "An old rule", by: "a" }] }, /"agent" and "sub"/)
  r = await c("POST", "/api/import", { items: [{ id: "imp-idea", project: F, tab: "ideas", title: "An idea from an archive", by: "a" }] }); assert.equal(r.json.created, 1); assert.equal((await c("GET", "/api/items/imp-idea")).json.stage, "New")
  assert.equal((await c("POST", "/api/new", { project: F, tab: "ideas", title: "The owner's idea" })).code, 404, "the owner has no route to add an item, so the owner's notes need no tab that fits them")
  // run lines are as before; a question still shows in the owner's tab while it is open
  r = await c("POST", "/api/items", { project: F, tab: "runs", by: "bot-1", text: "Built the tool" }); assert.equal(r.code, 200); r = await c("POST", "/api/log", { project: F, by: "bot-2", title: "Old daily update" }); assert.equal(r.code, 200); assert.equal(await count("runs"), 1)
  const before = await count("ideas"), beforeNeeds = await count("needs"); r = await c("POST", "/api/items/i1/messages", { by: "a", text: "Red or blue?", ask: true }); assert.deepEqual([await count("ideas"), await count("needs"), r.json.tab], [before, beforeNeeds, "ideas"], "a question stays in its own tab, whatever tabs the folder has")
  // every tab still counts what it lists, and every item on the board fits its tab
  const d = (await c("GET", "/api/data")).json
  for (const t of (await c("GET", "/api/counts?folder=" + F)).json.tabs) assert.equal(M.rows(kcfg, d, F, t.key).length, t.count, "rows of " + t.key + " = its count")
  assert.deepEqual(d.items.filter((i) => i.project === F && i.tab !== "runs").flatMap((i) => M.missing(kcfg, i)), [], "no item on the board lacks a required field")
  assert.deepEqual(d.items.filter((i) => i.project === F && i.tab === "team").map((i) => i.agent).sort(), ["bot-1", "bot-2"], "Team holds agent cards and nothing else")
  // links: one per site, validated like files and tags, on every write route
  const lk = [{ site: "YouTube", url: "https://youtube.com/shorts/abc", state: "live" }, { site: "Instagram", url: "http://example.com/x", state: "scheduled" }, { site: "Tumblr", url: "https://t.example/1" }]
  r = await c("POST", "/api/items", { id: "lk1", project: F, tab: "needs", title: "Has links", text: "x", by: "a", links: lk }); assert.equal(r.code, 200); assert.deepEqual((await c("GET", "/api/items/lk1")).json.links, lk, "links are kept and returned")
  assert.deepEqual((await c("GET", "/api/data")).json.items.find((i) => i.id === "lk1").links, lk, "…and are in /api/data")
  for (const bad of ["x", [{ site: "A", url: "ftp://x.y" }], [{ site: "A", url: "javascript:alert(1)" }], [{ url: "https://a.b" }], [{ site: "A", url: "https://a.b", state: "dead" }], Array(13).fill(lk[0]), ["https://a.b"]]) {
    await refused("POST", "/api/items", { id: "lk2", project: F, tab: "needs", title: "Bad", text: "x", by: "a", links: bad }, /^links must be a list of at most 12 links/)
    await refused("PATCH", "/api/items/lk1", { links: bad }, /^links must be a list/); await refused("POST", "/api/import", { items: [{ id: "lk3", project: F, tab: "needs", title: "Bad", by: "a", links: bad }] }, /^links must be a list/)
  }
  r = await c("PATCH", "/api/items/lk1", { links: [] }); assert.equal(r.code, 200); assert.equal(await c("GET", "/api/items/lk1").then((x) => x.json.links.length), 0, "an empty list takes them all away")
  assert.equal(M.columns({ folders: [{ name: F, tabs: [{ key: "films", columns: ["title", "sites"] }] }] }, F, "films")[1].label, "Sites", "the sites column has a heading")
  const g = await (await fetch(kb.base + "/api")).text()
  for (const k of ["read the skill `board-skill` first", "/skills/board-skill/SKILL.md", "exactly one item per agent. Needs: `agent`, `sub`, `lastRun`, `lastResult`. One item per `agent`", "Only the tabs below exist here", "Not tabs any more", "`money`", "Status lines (1 of 3): `money` Money = USD 5 earned"]) assert.ok(g.includes(k), "help page mentions " + k)
  console.log("ok: one kind of thing per tab (required fields, defaults for old routes, one item per agent, moves, fixed tabs, money and rules refused on every route, import), run lines and questions as before")
} finally { kb.p.kill() }

// an old config.json with keys that no longer mean anything (asksTab, waitingOnAgents, tabs named like the old special ones) loads without an error and the keys are ignored
const oc = await boot(4996, { folders: [{ name: "Old", asksTab: "needs", tabs: [{ key: "needs", label: "Needs you", waitingOnAgents: true, hide: ["done"] }, { key: "ideas" }] }], somethingElse: { a: 1 } })
try {
  const c = (m, p, b) => call(oc.base, m, p, b)
  assert.equal((await c("GET", "/api/config")).code, 200, "the old config loads")
  let r = await c("POST", "/api/items", { id: "o1", project: "Old", tab: "ideas", title: "An idea", by: "a", text: "Go on?" })
  r = await c("POST", "/api/items/o1/messages", { by: "a", text: "Sure?", ask: true }); assert.deepEqual([r.json.tab, r.json.ask], ["ideas", true], "asksTab is ignored: the question stays in its own tab")
  await c("POST", "/api/items", { id: "o2", project: "Old", tab: "needs", title: "A task", by: "a", text: "x" }); await c("POST", "/api/msg", { id: "o2", text: "done it" })
  r = await c("GET", "/api/counts?folder=Old"); assert.deepEqual(r.json.tabs.map((t) => [t.key, t.label, t.count, "waiting" in t]), [["needs", "Needs you", 1, false], ["ideas", "Ideas", 1, false]], "waitingOnAgents is ignored: the item the owner wrote on stays in its list; the tab keeps the order and label of the config")
  const g = await (await fetch(oc.base + "/api")).text(); assert.ok(!/Waiting on agents|needs you|Needs you tab/.test(g.replace("`needs` (Needs you)", "")), "the help page does not talk about the removed rules")
  console.log("ok: an old config.json (asksTab, waitingOnAgents, odd keys) loads and the old keys are ignored")
} finally { oc.p.kill() }

// token mode: everything needs the token, the page gets a cookie
const t = await boot(4992, { token: "sekret" })
try {
  assert.equal((await call(t.base, "GET", "/api/config")).code, 401)
  assert.equal((await call(t.base, "GET", "/api/config", undefined, { authorization: "Bearer sekret" })).code, 200)
  const g = await fetch(t.base + "/?token=sekret", { redirect: "manual" }); assert.equal(g.status, 302); assert.match(g.headers.get("set-cookie"), /board_token=sekret/); assert.match(g.headers.get("set-cookie"), /HttpOnly/, "the page never needs to read the token")
  assert.equal((await call(t.base, "GET", "/api/config", undefined, { cookie: "board_token=sekret" })).code, 200)
  console.log("ok: token")
} finally { t.p.kill() }
