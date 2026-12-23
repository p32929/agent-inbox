// The GitHub Pages demo runs the real server.mjs inside the page. build-pages.mjs points its node: imports here:
// fs keeps every file in memory only (seeded from demo-files.json), http hands the request handler to the page's fetch.
// Nothing is stored in the browser, so a reload starts from the example data again.
const seed = await (await (globalThis.__realFetch || fetch)(new URL("demo-files.json", import.meta.url))).json()
const files = new Map(Object.entries(seed).map(([p, text]) => [p, { text, mtimeMs: 1, size: text.length }]))
const dirs = new Set()
const enoent = (p) => Object.assign(new Error("ENOENT: no such file " + p), { code: "ENOENT" })
const isDir = (p) => dirs.has(p) || [...files.keys()].some((f) => f.startsWith(p + "/"))
const put = (p, text) => files.set(p, { text: String(text), mtimeMs: Date.now() + Math.random(), size: String(text).length })
const get = (p) => { const f = files.get(p); if (!f) throw enoent(p); return f }

export const fs = {
  existsSync: (p) => files.has(p) || isDir(p),
  readFileSync: (p) => get(p).text,
  writeFileSync: put,
  appendFileSync: (p, t) => put(p, (files.get(p)?.text || "") + t),
  copyFileSync: (a, b) => put(b, get(a).text),
  renameSync: (a, b) => { put(b, get(a).text); files.delete(a) },
  rmSync: (p, o = {}) => { if (!files.delete(p) && !o.force) throw enoent(p) },
  mkdirSync: (p) => { dirs.add(p) },
  statSync: (p) => { const f = get(p); return { mtimeMs: f.mtimeMs, size: f.size } },
  readdirSync: (p) => [...new Set([...files.keys()].filter((f) => f.startsWith(p + "/")).map((f) => f.slice(p.length + 1).split("/")[0]))],
}
export const path = { dirname: (p) => p.replace(/\/[^/]*$/, "") || "/", resolve: (p) => p }
export const fileURLToPath = () => "/code/server.mjs"
globalThis.process ||= { env: { DATA_DIR: "/data" } }

// http.createServer: keep the handler; __demoFetch turns a fetch into the req/res the handler expects
let handler
export const http = { createServer: (h) => { handler = h; return { listen() {} } } }
globalThis.__demoFetch = (url, o = {}) => new Promise((ok) => {
  const body = o.body == null ? "" : String(o.body), on = {}
  const req = { url, method: (o.method || "GET").toUpperCase(), headers: { host: location.host }, setEncoding() {}, destroy() {},
    on(ev, cb) { on[ev] = cb; if (ev === "end") queueMicrotask(() => { if (body) on.data?.(body); cb() }) } }
  let status = 200, headers = {}
  const res = { writeHead(s, h) { status = s; headers = h }, end(b) { ok(new Response(b, { status, headers })) } }
  handler(req, res)
})
