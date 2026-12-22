// Static read-only demo for GitHub Pages: npm run pages  ->  dist/
// Loads examples/examples.json into a temporary folder, starts the real server there, saves what the page's GET routes return, then stops it.
import fs from "node:fs"
import os from "node:os"
import net from "node:net"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const CODE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(CODE, "dist")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-inbox-pages-"))
const env = { ...process.env, DATA_DIR: tmp, BOARD_TOKEN: "" }
const l = spawnSync(process.execPath, [path.join(CODE, "examples/load.mjs"), "--yes"], { env, stdio: "inherit" })
if (l.status) throw new Error("loading the examples failed")
const port = await new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)) }) })
const srv = spawn(process.execPath, [path.join(CODE, "server.mjs")], { env: { ...env, PORT: String(port) }, stdio: "ignore" })
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT + "/api", { recursive: true })
try {
  for (let i = 0; ; i++) { try { await fetch(`http://127.0.0.1:${port}/api/version`); break } catch { if (i > 80) throw new Error("the server did not start"); await new Promise((r) => setTimeout(r, 100)) } }
  for (const n of ["config", "data", "prefs", "design", "design/history"]) {
    const r = await fetch(`http://127.0.0.1:${port}/api/${n}`); if (!r.ok) throw new Error(`GET /api/${n} -> ${r.status}`)
    fs.mkdirSync(path.dirname(`${OUT}/api/${n}.json`), { recursive: true }); fs.writeFileSync(`${OUT}/api/${n}.json`, await r.text())
  }
} finally { srv.kill() }
fs.rmSync(tmp, { recursive: true, force: true })

// The shim: on the page, "/api/x" reads api/x.json (relative, so it works under /agent-inbox/); anything that writes says it is read-only.
const shim = `<script>(()=>{const f=window.fetch,j=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"content-type":"application/json"}})
window.fetch=(u,o={})=>{u=String(u);if(!u.startsWith("/api/"))return f(u,o)
 const m=(o.method||"GET").toUpperCase(),p=u.split("?")[0]
 if(m==="GET"){if(p==="/api/version")return Promise.resolve(j({v:1}));return f("."+p+".json")}
 if(p==="/api/prefs")return Promise.resolve(j({}))
 let t=document.getElementById("demo-ro");if(!t){t=document.createElement("div");t.id="demo-ro";t.style.cssText="position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#18181b;color:#fff;padding:10px 16px;border-radius:8px;font:14px system-ui;z-index:99999;box-shadow:0 4px 16px #0006";document.body.appendChild(t)}
 t.textContent="This is a read-only demo";t.style.display="block";clearTimeout(t._t);t._t=setTimeout(()=>t.style.display="none",2500)
 return Promise.resolve(j({error:"This is a read-only demo"},403))}})()</script>`
const page = (f) => fs.readFileSync(path.join(CODE, f), "utf8").replace("<head>", "<head>" + shim)
fs.writeFileSync(OUT + "/index.html", page("index.html").replace('"/model.mjs"', '"./model.mjs"').replaceAll("location.href='/design'", "location.href='design.html'").replaceAll('href=\\"/design\\"', 'href=\\"design.html\\"'))
fs.writeFileSync(OUT + "/design.html", page("design.html").replace('"/model.mjs"', '"./model.mjs"').replace('href="/"', 'href="./"'))
fs.copyFileSync(path.join(CODE, "model.mjs"), OUT + "/model.mjs")
fs.writeFileSync(OUT + "/.nojekyll", "")
console.log("Wrote " + OUT)
