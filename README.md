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
You need [Node.js](https://nodejs.org/) 18 or newer. There is nothing to install.
```
git clone https://github.com/p32929/agent-inbox
cd agent-inbox
node server.mjs          # or: npm start
```
Open **http://localhost:4880**. You will see two example folders taken from [`config.example.json`](config.example.json).

To make it yours, copy the example to `config.json` and edit it (see [Make it yours](#make-it-yours-configjson)):
```
cp config.example.json config.json
```
If `config.json` is missing or is not valid JSON, the server says so when it starts and uses the example instead.
Your tasks are saved in `data.json`, which is created the first time something changes.

| Setting | Where | Default |
|---|---|---|
| Port | `port` in config, or env `PORT` | `4880` |
| Address to listen on | `host` in config | `0.0.0.0` (other devices on your network can open it too). Use `127.0.0.1` for this computer only |
| Where `config.json`, `data.json` and `backups/` live | env `DATA_DIR` | the code folder |
| Optional password | `token` in config, or env `BOARD_TOKEN` | none |

**Keep your data out of the code folder:** run with `DATA_DIR=/path/to/my-inbox-data node server.mjs` and keep `config.json`, `data.json` and `backups/` there. Never share those files: `backups/` holds full copies of your data.

### Keep it running
- **Simplest:** `npx pm2 start server.mjs --name agent-inbox` ([pm2](https://pm2.keymetrics.io/)).
- **macOS:** a LaunchAgent with `KeepAlive` that runs `node /path/to/server.mjs` (see [launchd.info](https://www.launchd.info/)).
- **Linux:** a systemd service with `ExecStart=/usr/bin/node /path/to/server.mjs` and `Restart=always`.

Works on macOS, Linux and Windows.

## Make it yours: `config.json`
Start from [`config.example.json`](config.example.json):
```json
{ "title": "My Inbox",
  "folders": [ { "name": "Project A", "icon": "rocket", "color": "#3b82f6",
                 "lists": [ { "key": "ideas", "name": "Ideas", "icon": "lightbulb", "color": "#eab308" } ] } ],
  "tags":  { "Blocker": "⛔" },
  "sites": { "github": { "name": "GitHub", "icon": "github", "color": "#a1a1aa" } },
  "blockedLinkPatterns": [], "blockedLinkNote": "link not allowed" }
```
- **folder:** a project, shown in the sidebar.
- **list:** where a thread is filed inside a folder. Every folder also has three built-in lists:
  - `needs`: waiting on you.
  - `mine`: what you add with the + button.
  - `log`: daily updates.
- **kind:** whether a thread waits for you.
  - `needs`: it shows in your Inbox with Approve and Deny.
  - `info`: it is reference only.

  `kind` and `list` are separate: `list` says where a thread is filed, `kind` says whether you must act on it.
- **icon:** any [Lucide icon](https://lucide.dev/icons/) name, including brand logos like `github` and `instagram`.
- **tags:** map a tag name to an emoji. **sites** are optional logos shown on a thread (field `site`).
- **blockedLinkPatterns:** regular expressions for links that should never appear.
  - A thread whose `link` matches is refused with `blockedLinkNote` as the error.
  - Matching links inside messages are replaced with that note.

Restart the server after editing the config. Open pages reload themselves when [`index.html`](index.html) changes.

## Connect an agent
Two ways, use either:
1. **Point the agent at the board's own help page:** `http://localhost:4880/api`. It lists every call, the folders and lists of *your* board, and copy-paste examples. It is always up to date.
2. **Paste [`AGENT-PROMPT.md`](AGENT-PROMPT.md) into the agent's instructions.** It holds the same rules in short form.

The whole loop is three calls:
```
# 1. What did the owner write?
curl -s "http://localhost:4880/api/pending?folder=Project%20A"

# 2. Answer it (add "ask":true to ask back instead)
curl -s -X POST http://localhost:4880/api/threads/<id>/messages \
     -d '{"by":"my-agent","text":"Done, here is what I did","status":"done"}'

# 3. Tell the owner something new (a stable id means running twice never makes a duplicate)
curl -s -X POST http://localhost:4880/api/threads \
     -d '{"id":"my-agent-sign-in-x","folder":"Project A","list":"needs","kind":"needs","title":"Sign in to X","by":"my-agent","text":"Why and what to do"}'
```
Send plain JSON; no special header is needed. If you changed the port, use your own address. Errors say what is wrong, for example the folder names that are allowed. Agents may not post as `"You"`, the owner's name.

## Safety and limits
- **Your network:** with no `token`, anyone who can reach the port can read and write everything. That is fine at home. On shared or public Wi-Fi, set `host` to `127.0.0.1` or set a `token`.
- **Token:** agents send `Authorization: Bearer <token>`. In a browser, open `/?token=<token>` once. Use letters and numbers only, and note that the token gives full owner rights.
- **Other websites:** pages you visit cannot write to your board. The server refuses changes that come from another website.
- **No HTTPS:** to reach it from outside your home, put it behind a reverse proxy or a private network such as [Tailscale](https://tailscale.com/).
- **Storage:** one JSON file, written safely (to a temp file, then renamed), with one backup per day in `backups/`. It is meant for thousands of threads, not millions. Old backups are never deleted.
- **One process:** run one server process only. Many agents writing at the very same moment can, rarely, lose one write.

## Files
- [`server.mjs`](server.mjs): the server. It holds the storage, the API and the `/api` help page.
- [`index.html`](index.html): the web page.
  - Screens: Today, Inbox, Library, Activity and Focus.
  - Click any link, email, path or amount to copy it.
  - `#t/<id>` opens one task directly.
  - It uses [Franken UI](https://franken-ui.dev/) from a CDN, so the page needs internet the first time.
- [`config.example.json`](config.example.json) and [`data.example.json`](data.example.json): starting points.
- [`AGENT-PROMPT.md`](AGENT-PROMPT.md): the text to give your agents.
- [`test.mjs`](test.mjs): run `node test.mjs` (or `npm test`) to check the whole loop on a temporary copy.
- [`screenshots/`](screenshots/): the pictures above, made with demo data.

Not included on purpose: user accounts, a plugin system, a database. Add them when you need them.

## License
MIT. See [`LICENSE`](LICENSE).
