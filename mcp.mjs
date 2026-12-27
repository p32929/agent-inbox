#!/usr/bin/env node
// Agent Inbox as MCP tools, so an agent (Claude Code, Codex, any MCP client) uses the inbox without writing HTTP calls.
// No dependencies. It talks MCP over stdin/stdout (one JSON-RPC message per line) and passes every tool call on to the inbox's API.
//   AGENT_INBOX_URL    where the inbox runs (default http://localhost:4880)
//   AGENT_INBOX_NAME   the name this agent writes under (default "mcp-agent")
//   AGENT_INBOX_TOKEN  only if the inbox has a token
// The older names INBOX_URL, INBOX_AGENT and BOARD_TOKEN still work. How to connect Claude Code, Codex and others: README, "Connect your agent".
import readline from "node:readline"

const E = process.env, URL_ = (E.AGENT_INBOX_URL || E.INBOX_URL || "http://localhost:4880").replace(/\/+$/, ""), ME = E.AGENT_INBOX_NAME || E.INBOX_AGENT || "mcp-agent", TOKEN = E.AGENT_INBOX_TOKEN || E.BOARD_TOKEN || ""

async function call(method, path, body) {
  let r
  try { r = await fetch(URL_ + path, { method, headers: { "content-type": "application/json", "x-agent": ME, ...(TOKEN ? { authorization: "Bearer " + TOKEN } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch { throw new Error(`The inbox at ${URL_} does not answer. Start it (npm start in its folder) or set AGENT_INBOX_URL to where it runs.`) }
  const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t }
  if (!r.ok) throw new Error(j?.error || `the inbox answered ${r.status}`)
  return j
}
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v != null && v !== "") p.set(k, String(v)); const s = p.toString(); return s ? "?" + s : "" }
const id = (a) => { if (!a.id) throw new Error('"id" is required: the id of the item'); return encodeURIComponent(a.id) }
const S = (properties, required = [], more = false) => ({ type: "object", properties, required, additionalProperties: more })
const str = (description) => ({ type: "string", description })

// name -> [what it is for, its inputs, what it does]
const TOOLS = {
  inbox_map: ["Read this first. \"you\" says what is left from before; \"jobLog\" marks the list where you log your job. The map of the inbox: every folder and list, what each holds, its fields and stages, who works here, and which call does what.", S({}), () => call("GET", "/api/schema")],
  inbox_rules: ["Your own rules in a folder: what to do before your work and after it. Often empty.", S({ folder: str("Folder name") }, ["folder"]), (a) => call("GET", `/api/agents/${encodeURIComponent(a.folder || "")}/${encodeURIComponent(ME)}`)],
  inbox_waiting: ["What waits for you: items where someone mentioned you, handed work to you, answered your question, or assigned to you; then your own unfinished job rows, your questions that are still open, and rows of others with no update. \"do\" in each entry says what to do. Answer with inbox_write: only a message marks it as handled.", S({ for: str("Another name to look for. Leave out for your own.") }), (a) => call("GET", "/api/inbox" + qs({ for: a.for || ME }))],
  inbox_overview: ["The whole picture: what waits on the owner, what waits on which agent, what is stuck.", S({}), () => call("GET", "/api/overview")],
  inbox_find: ["Find items or records. Every input narrows the result; \"where\" filters by any field, for example {\"stage\":\"Proposal\",\"company\":\"Acme Robotics\",\"value\":\">1000\"}.",
    S({ folder: str("Folder name"), list: str("List (tab) key"), q: str("Words to look for in titles, messages and fields"), where: { type: "object", description: "field: value pairs. A value may start with > or < for numbers and dates." }, linked: str("Only items linked to this item id"), state: str("open (default all), closed, all"), sort: str("A field to sort by; a leading - sorts the other way"), limit: { type: "number", description: "How many to return (default 50)" }, after: str("For the next page: the \"next\" value of the page before") }),
    (a) => call("GET", "/api/items" + qs({ ...(a.where || {}), folder: a.folder, list: a.list, q: a.q, linked: a.linked, state: a.state, sort: a.sort, limit: a.limit || 50, after: a.after || "0", thread: 0 }))],
  inbox_get: ["One item in full: its fields, messages, linked items and the log of who changed what.", S({ id: str("The item's id") }, ["id"]), (a) => call("GET", "/api/items/" + id(a))],
  inbox_save: ["Add an item or a record (a task, a contact, a company, a deal, anything). Sending an id that exists updates that item. Log each job as a new row in the list marked jobLog: title, proj, day, started, outcome Running, and no id (the answer has it). That id with result and outcome Done, Partly, Failed or Stopped finishes it; never use status for that. A WARNING in the answer says what is still open. Put the list's fields in as plain keys, for example \"email\", \"value\", \"company\" (a link takes the other item's id or exact title). To make a new list on purpose add \"newList\": true and \"listType\".",
    S({ folder: str("Folder name"), list: str("List (tab) key"), title: str("One short line"), id: str("Your own stable id (optional; leave it out for a new job row). The same id again updates the item."), text: str("The first message: what this is about"), stage: str("One of the list's stages"), assignee: str("Who does it: an agent's name, or You"), related: { type: "array", items: { type: "string" }, description: "Ids of items this one belongs with" } }, ["folder", "list", "title"], true),
    (a) => call("POST", "/api/items", a)],
  inbox_update: ["Change an item: any field, the stage, the title, the folder or list (moves it), who it is assigned to, or status (open, done). Send only what changes; the id alone is a sign of life for a long job. A WARNING in the answer says what is still open.",
    S({ id: str("The item's id"), stage: str("The new stage"), assignee: str("An agent's name, You, or \"\" for nobody"), status: str("open or done"), folder: str("Move to this folder"), list: str("Move to this list") }, ["id"], true),
    (a) => { const { id: _, ...b } = a; return call("PATCH", "/api/items/" + id(a), b) }],
  inbox_write: ["Write on an item: a note, what you did, a result, an error, a question for the owner, or a hand-off to another agent (\"to\").",
    S({ id: str("The item's id"), text: str("What you want to say"), kind: str("note (default), did, result or error"), to: str("Who it is for: an agent's name, or You. They see it in their waiting list."), ask: { type: "boolean", description: "true when this is a question the owner must answer" }, choices: { type: "array", items: { type: "string" }, description: "Ready answers for a question (1 to 5 short ones)" }, status: str("done closes the item with this message (not for a job row: finish that with outcome)"), form: { type: "object", description: "Inputs for the owner to fill in: {fields:[{id,type,label,options?}], buttons:[{id,label}]}" } }, ["id", "text"]),
    (a) => { const { id: _, ...b } = a; return call("POST", `/api/items/${id(a)}/messages`, b) }],
  inbox_claim: ["Take an item before you work on it, so no other agent does the same work. It is yours for 30 minutes; claim again to keep it longer.", S({ id: str("The item's id"), minutes: { type: "number", description: "How long (default 30, at most 240)" }, note: str("What you are about to do") }, ["id"]), (a) => { const { id: _, ...b } = a; return call("POST", `/api/items/${id(a)}/claim`, b) }],
  inbox_release: ["Give an item back when you are done or cannot go on, so others can take it.", S({ id: str("The item's id"), note: str("Why, in a few words") }, ["id"]), (a) => { const { id: _, ...b } = a; return call("POST", `/api/items/${id(a)}/release`, b) }],
  inbox_claim_next: ["Take the next free item of a list (the oldest one nobody holds). Answers nothing to do when the list is empty.", S({ folder: str("Folder name"), list: str("List (tab) key"), minutes: { type: "number", description: "How long (default 30)" } }, ["folder"]), (a) => call("POST", "/api/claim-next", a)],
  inbox_changes: ["What changed since you last looked: who did what, newest last. Keep the \"n\" of the answer and send it as \"since\" next time.", S({ since: { type: "number", description: "The n you got last time (0 the first time)" }, folder: str("Only this folder") }), (a) => call("GET", "/api/changes" + qs({ since: a.since ?? 0, folder: a.folder }))],
  inbox_capture: ["Drop a loose thought into Unsorted for the owner to sort later, when you do not know where it belongs.", S({ text: str("One line") }, ["text"]), (a) => call("POST", "/api/capture", a)],
}

const READS = ["inbox_map", "inbox_rules", "inbox_waiting", "inbox_overview", "inbox_find", "inbox_get", "inbox_changes"] // the others change something: a tool may ask its person first
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n")
async function handle(m) {
  const reply = (result) => m.id !== undefined && send({ jsonrpc: "2.0", id: m.id, result }), fail = (code, message) => m.id !== undefined && send({ jsonrpc: "2.0", id: m.id, error: { code, message } })
  if (m.method === "initialize") return reply({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "agent-inbox", version: "1.0.0" }, instructions: `You write in the inbox as "${ME}". Call inbox_map first to learn the folders, lists and fields. Then inbox_waiting: do what each entry says in "do", your own leftovers first. If you started a helper that has ended or was stopped, close its row first. Add one new job row with inbox_save (outcome Running, no id, never reuse a finished row) and keep the id from the answer. For each item: inbox_claim, do the work, inbox_write the result, inbox_release. When the person answers in the chat, write it on the item at once with inbox_write. At the end, also when it failed: finish your row with inbox_save (outcome); if you wait for the person, also ask on the row with inbox_write and ask true. Then call inbox_waiting and clear settled questions, read the row back with inbox_get, and only then say it is done, with the row's id.` })
  if (m.method === "ping") return reply({})
  if (m.method === "tools/list") return reply({ tools: Object.entries(TOOLS).map(([name, [description, inputSchema]]) => ({ name, description, inputSchema, annotations: { readOnlyHint: READS.includes(name), destructiveHint: false } })) })
  if (m.method === "tools/call") {
    const t = TOOLS[m.params?.name]; if (!t) return fail(-32602, `no tool "${m.params?.name}". Tools: ${Object.keys(TOOLS).join(", ")}`)
    try { const r = await t[2](m.params.arguments || {}); return reply({ content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r, null, 1) }] }) }
    catch (e) { return reply({ content: [{ type: "text", text: e.message }], isError: true }) } // the inbox's own words say what to do next
  }
  if (m.id !== undefined) fail(-32601, "method not found: " + m.method) // notifications need no answer
}
let busy = Promise.resolve()
readline.createInterface({ input: process.stdin }).on("line", (l) => {
  if (!l.trim()) return
  let m; try { m = JSON.parse(l) } catch { return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "that line is not JSON" } }) }
  busy = busy.then(() => handle(m)).catch((e) => m.id !== undefined && send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: e.message } })) // one at a time, answers in order
})
