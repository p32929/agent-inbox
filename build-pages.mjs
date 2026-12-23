// Static demo for GitHub Pages: npm run pages  ->  dist/
// Loads examples/examples.json into a temporary folder and packs those files; on the page the real server.mjs runs on them in memory
// (see pages-shim.mjs). Every action works; nothing is stored anywhere, so a reload shows the examples again.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const CODE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(CODE, "dist")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-inbox-pages-"))
const l = spawnSync(process.execPath, [path.join(CODE, "examples/load.mjs"), "--yes"], { env: { ...process.env, DATA_DIR: tmp, BOARD_TOKEN: "" }, stdio: "inherit" })
if (l.status) throw new Error("loading the examples failed")
// the files the server reads: the data folder (as /data) and the few code files it opens (as /code)
const files = {}
const walk = (dir, as) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.name !== "backups") e.isDirectory() ? walk(path.join(dir, e.name), as + "/" + e.name) : (files[as + "/" + e.name] = fs.readFileSync(path.join(dir, e.name), "utf8")) }
walk(tmp, "/data")
fs.rmSync(tmp, { recursive: true, force: true })
for (const f of ["package.json", "AGENT-PROMPT.md"]) files["/code/" + f] = fs.readFileSync(path.join(CODE, f), "utf8")
for (const f of ["index.html", "design.html", "model.mjs"]) files["/code/" + f] = "" // only stat-ed (GET /api/version)
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(OUT + "/demo-files.json", JSON.stringify(files))
// server.mjs as it is, its node: imports pointed at the in-memory stand-ins
const srv = fs.readFileSync(path.join(CODE, "server.mjs"), "utf8")
  .replace('import http from "node:http"', 'import { http } from "./pages-shim.mjs"').replace('import fs from "node:fs"', 'import { fs } from "./pages-shim.mjs"')
  .replace('import path from "node:path"', 'import { path } from "./pages-shim.mjs"').replace('import { fileURLToPath } from "node:url"', 'import { fileURLToPath } from "./pages-shim.mjs"')
if (/from "node:/.test(srv)) throw new Error("server.mjs has a node: import the demo does not stand in for")
fs.writeFileSync(OUT + "/server.mjs", srv)
for (const f of ["pages-shim.mjs", "model.mjs"]) fs.copyFileSync(path.join(CODE, f), path.join(OUT, f))

// The page's "/api/x" calls go to that server in the page. localStorage (the design page's unsaved draft) is swapped for a plain object.
const shim = `<script>window.DEMO=true;(()=>{const f=window.__realFetch=window.fetch,mem={};let S
try{Object.defineProperty(window,"localStorage",{configurable:true,value:{getItem:k=>k in mem?mem[k]:null,setItem:(k,v)=>{mem[k]=String(v)},removeItem:k=>{delete mem[k]},clear:()=>{for(const k in mem)delete mem[k]}}})}catch{}
window.fetch=(u,o={})=>{u=String(u);if(!u.startsWith("/api/"))return f(u,o);return (S||=import("./server.mjs")).then(()=>window.__demoFetch(u,o))}})()</script>`
const page = (f) => fs.readFileSync(path.join(CODE, f), "utf8").replace("<head>", "<head>" + shim)
fs.writeFileSync(OUT + "/index.html", page("index.html").replace('"/model.mjs"', '"./model.mjs"').replace('const DESIGN_URL="/design"', 'const DESIGN_URL="design.html"'))
fs.writeFileSync(OUT + "/design.html", page("design.html").replace('"/model.mjs"', '"./model.mjs"').replace('href="/"', 'href="./"'))
fs.writeFileSync(OUT + "/.nojekyll", "")
console.log("Wrote " + OUT)
