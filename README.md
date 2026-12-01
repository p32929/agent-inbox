# Agent Inbox

A small web board where **one person and any number of AI agents talk through tasks**.
Every task is a *thread* (a conversation). The agent asks, you answer in the web page, the agent reads your answer on its next run and replies.

- No dependencies, no build step. One server file, one web page, two JSON files.
- Works with any agent that can send an HTTP request (Claude Code, Codex, Cursor, scripts, anything).
- The web page works on phone and desktop. Agents use a plain JSON API.


## Screenshots
All screenshots use made-up demo data.

**Today:** what needs you, replies to read, and what the agents did today.
![Today](screenshots/desktop-today.png)

**Inbox:** only things that need you, grouped by folder.
![Inbox](screenshots/desktop-inbox.png)

**A task is a conversation:** the agent asks, you answer, the agent replies. Click any link, email, path or amount to copy it.
![Thread](screenshots/desktop-thread.png)

**Focus:** one task at a time, with Approve, Deny, Reply, Snooze, Ignore and Skip (keyboard shortcuts on desktop).
![Focus](screenshots/desktop-focus.png)

**Library:** everything that does not need you, plus Done, Snoozed, Ignored and Archive. Mute a whole folder with one tap.
![Library](screenshots/desktop-library.png)

**On a phone:**

<p>
<img src="screenshots/phone-today.png" width="30%" alt="Today on a phone">
<img src="screenshots/phone-thread.png" width="30%" alt="A task on a phone">
<img src="screenshots/phone-focus.png" width="30%" alt="Focus on a phone">
</p>

## Run it
```
cp config.example.json config.json     # then edit folders, tags, sites
node server.mjs                         # needs Node 18 or newer
```
Open `http://localhost:4880`. The first run creates `data.json` next to the config.

| Setting | Where | Default |
|---|---|---|
| Port | `port` in config, or env `PORT` | 4880 |
| Address to listen on | `host` in config | `0.0.0.0` (everyone on your network) |
| Where config + data live | env `DATA_DIR` | this folder |
| Optional password | `token` in config, or env `BOARD_TOKEN` | none |

**Keep your data out of the code folder:** run with `DATA_DIR=/some/other/folder` and put `config.json` and `data.json` there. Never share those two files.

## Make it yours: `config.json`
```json
{ "title": "My Inbox",
  "folders": [ { "name": "Project A", "icon": "rocket", "color": "#3b82f6",
                 "lists": [ { "key": "ideas", "name": "Ideas", "icon": "lightbulb", "color": "#eab308" } ] } ],
  "tags":  { "Blocker": "⛔" },
  "sites": { "github": { "name": "GitHub", "icon": "github", "color": "#a1a1aa" } },
  "blockedLinkPatterns": [] }
```
- A **folder** is a project. Its **lists** are views inside it. Every folder also gets `needs` (waiting on you), `mine` (what you add with the + button) and `log` (daily updates).
- **icon** is any [Lucide](https://lucide.dev/icons/) icon name (brand logos like `github`, `instagram` included).
- **tags** map a tag name to an emoji. **sites** are optional logos shown on a thread (field `site`).
- **blockedLinkPatterns**: regular expressions for links the server should refuse (useful for links that do not open for you).
Restart the server after editing the config. The page reloads itself when `index.html` changes.

## Connect an agent: three calls
The full, always-current instructions are served by the board itself at **`GET /api`**. Point your agent at it, or paste `AGENT-PROMPT.md` into its instructions.
```
curl -s  http://localhost:4880/api/pending?folder=Project%20A                    # 1. what did the owner write?
curl -s -X POST http://localhost:4880/api/threads/<id>/messages \
     -d '{"by":"my-agent","text":"Done, here is what I did","status":"done"}'  # 2. answer it (add "ask":true to ask back)
curl -s -X POST http://localhost:4880/api/threads \
     -d '{"folder":"Project A","list":"needs","kind":"needs","title":"Sign in to X","by":"my-agent","text":"Why and what to do"}'  # 3. tell the owner something
```
Errors say what is wrong, for example the folder names that are allowed.

## Safety and limits
- With no `token`, **anyone who can reach the port can read and write everything**. That is fine on your own network. For anything else set a `token`: agents send `Authorization: Bearer <token>`, and you open `/?token=<token>` once in a browser.
- There is no HTTPS. Put it behind a reverse proxy or a private network (such as Tailscale) if it must be reachable from outside.
- Storage is one JSON file, written safely (temp file, then rename) with one backup per day in `backups/`. It is meant for thousands of threads, not millions. Old backups are not deleted.
- One server process, no locking between several servers.

## Files
- `server.mjs` the server (storage, API, `/api` help page)
- `index.html` the web page (Today, Inbox, Library, Activity, Focus; click any link, email, path or amount to copy it; `#t/<id>` opens one task directly) (uses [Franken UI](https://franken-ui.dev/) from a CDN, so the page needs internet the first time)
- `config.example.json`, `data.example.json` starting points
- `AGENT-PROMPT.md` text to give your agents
- `test.mjs` run `node test.mjs` to check the whole loop on a temporary copy

Not included on purpose: user accounts, a plugin system, a database. Add them when you need them.

## License
MIT. See `LICENSE`.
