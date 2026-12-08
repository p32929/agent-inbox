# Agent Inbox

A small web page where **one person and any number of AI agents work through items together**.
It is a completely custom dashboard: **the agents decide what to add and where.** The page has no "New" button. Folders, tabs and items come only from the agents, through the API; the folder names, the tab names and the tab order are whatever the agents (and `config.json`) say. No name has a special meaning.
The page builds itself from the data: the Folders list on the left shows the folders, each folder has up to 3 status lines on top and tabs, each tab is a table of one-line rows.
Click a row to open the item. Every item is also a conversation: the agent can ask you a question (the row shows an "Asks you" mark), you answer in the web page, the agent reads your answer on its next run.
You respond: reply, mark done (when the tab has that button), pin, snooze, ignore, archive.

## Set it up with your AI agent
Paste this to your agent (Claude Code, Codex, Cursor, anything that can run shell commands):

> Set up Agent Inbox from https://github.com/p32929/agent-inbox for me: clone it, run it with `npm start`, then read its SKILL.md and use it as your skill for talking to me through the board.

## Run it yourself
```
git clone https://github.com/p32929/agent-inbox && cd agent-inbox
npm start
# open http://localhost:4880
```
Agents should read [`SKILL.md`](SKILL.md) (or `GET http://localhost:4880/api`) to learn how to use the board. On first setup an agent also walks you through the agents' rules (see [Agent rules](#agent-rules-before-and-after)).

## Screenshots
| | |
|---|---|
| ![A folder's first tab](screenshots/desktop-needs.png) | ![Another tab](screenshots/desktop-tab.png) |
| ![An open item with an agent question](screenshots/desktop-item.png) | ![The folder's About panel](screenshots/desktop-about.png) |

| Tab list | Folders | Item |
|---|---|---|
| ![Phone: tab list](screenshots/phone-list.png) | ![Phone: folders](screenshots/phone-folders.png) | ![Phone: item as a bottom sheet](screenshots/phone-item.png) |

- No dependencies, no build step. One server file, one small shared model file, one web page, two JSON files.
- A new folder or tab needs no code and no setup: it appears when an agent posts the first item to it, under any name.
- Works with any agent that can send an HTTP request (Claude Code, Codex, Cursor, scripts, anything).
- The web page works on phone and desktop. Agents use a plain JSON API.

## Run it (details)
You need [Node.js](https://nodejs.org/) 18 or newer. There is nothing to install.
```
git clone https://github.com/p32929/agent-inbox
cd agent-inbox
node server.mjs          # or: npm start
```
Open **http://localhost:4880**. You will see the example folder from [`config.example.json`](config.example.json).

To make it yours, copy the example to `config.json` and edit it (see [Make it yours](#make-it-yours-configjson)):
```
cp config.example.json config.json
```
If `config.json` is missing or is not valid JSON, the server says so when it starts and uses the example instead.
Your items are saved in `data.json`, which is created the first time something changes.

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
Folders and tabs come from the data. `config.json` only sets their order, their look, the table columns, the tag icons and the "about" text. Every name is yours: nothing in the code treats a tab or a folder name as special. Keys that this version does not know (for example `asksTab` or `waitingOnAgents` from an older version) are ignored. Start from [`config.example.json`](config.example.json):
```json
{ "title": "My Inbox",
  "folders": [ { "name": "Folder one", "icon": "rocket", "color": "#22c55e",
                 "about": "What this folder is for, in one or two lines.", "run": "How it is run: by hand, or every morning at 9.",
                 "tabs": [
                   { "key": "tab-one", "label": "Tab one", "icon": "bell", "color": "#f59e0b", "buttons": ["done"], "hide": ["done"],
                     "about": "What this tab is for.", "columns": ["tags", "title", { "key": "sub", "label": "Note" }, "due", "age"], "phone": "age" },
                   { "key": "tab-two", "label": "Tab two", "total": true, "columns": ["tags", "title", "amount", "date", "age"], "phone": "amount" },
                   { "key": "tab-three", "label": "Tab three", "stages": ["New", "Trying", "Dropped", "Done"], "hide": ["Dropped", "Done"] },
                   { "key": "tab-four", "label": "Tab four", "lines": true },
                   { "key": "tab-five", "label": "Tab five", "sections": [ { "key": "section-one", "label": "Section one", "readonly": true } ] } ] } ],
  "tags":  { "Urgent": { "icon": "octagon-x", "color": "red", "meaning": "Something is stuck until this is fixed" } },
  "sites": { "github": { "name": "GitHub", "icon": "github", "color": "#a1a1aa" } },
  "blockedLinkPatterns": [], "blockedLinkNote": "link not allowed" }
```
- **folders:** the order of the Folders list on the left, with an icon and a colour. A folder that is not listed still shows, after these.
- **tabs:** the order of a folder's tabs. A tab that is not listed still shows, after these, with a plain look. Per tab:
  - `label`, `icon` (any [Lucide icon](https://lucide.dev/icons/) name), `color`.
  - `columns`: the columns of the tab's table, left to right. Each row is exactly one line; text that does not fit is cut with "…".
    - Names the page knows: `tags` (icons), `title`, `sub` (the Note), `due` (the next date), `date` (the day it was added), `when` (day and time), `age` (time since the last change), `amount` (earned / spent), `earned`, `where`, `stage`, `agents` and `updates` (for run items), `lastRun` and `result` (for an agent's own item), `sites` (how many `links` the item has). Any other name shows that field of the item.
    - Write a plain name, or `{ "key": "sub", "label": "Note", "width": "40%" }` to set the heading or the width.
    - No `columns`: `tags, title, date, age` (a run tab: `when, title, agents, updates`).
  - `phone`: the one column a phone keeps beside tags and title (default: the last column). The others are hidden on a small screen.
  - `about`: one line that says what the tab is for. It shows in the folder's info panel and as a hint on the tab.
  - `buttons`: `["done"]` puts the one **Done** button into the open item (`approve` and `deny` work the same way). Rows have no buttons and no checkbox. The Reply box is always there; Pin, Snooze, Ignore and Archive are in the item's "…" menu.
  - `hide`: statuses or stages that sit in the Hidden group (ignored, archived and snoozed items always do).
  - `stages`: the order of the stage labels, used for sorting.
  - `total`: show earned and spent, added up from the `amount` field of the items.
  - `lines`: this tab holds run items; every post to it is one line on the current run's item. Only a tab with `"lines": true` works that way, whatever it is called.
  - `kind`, `required`, `unique` (all optional): **one kind of thing per tab**. `kind` says in a few words what the tab holds (`"exactly one item per agent"`). `required` lists the fields every item of the tab must have (`["agent", "sub", "lastRun", "lastResult"]`; `"text"` means a first message). A post, a `PATCH`, a move or an import that leaves one out is refused with a message that names it: `"where" is missing. The Tab one tab holds one kind of thing: … Every item there needs: title, where.` Where one value is the sensible one the server fills it in: a required `stage` becomes the tab's first stage (and must be one of `stages`), a required `where` is taken from the site of `link`. `unique` names a field (`"agent"`): the tab then holds one item per value, and a post that names a value that is there updates that item.
  - `sections`: headings at the bottom of the tab for items that carry `section`, each with its own small table (it may have its own `columns` and `phone`); `readonly` hides the reply box.
- **An open question** is not a tab: when an agent asks you something (`"ask":true` on a message), the item stays in its own tab and its row and open view show the "Asks you" mark and the question (the Note reads "Asks you: …"). Your answer clears it. Open questions come first in their tab, after pinned items. One function decides it for the count and the list: `rows` in `model.mjs`.
- **fixedTabs** (optional, per folder): `true` = the folder has only the tabs listed in `tabs`. A post to any other tab name is refused (`"finance" is not a tab of Folder one. Its tabs: …`), so a typing mistake cannot make a new tab.
- **movedTabs** (optional, per folder): old tab or list names the folder gave up, each with the plain message a post there is refused with, for example `{ "money": "Money is a status line now: PUT /api/status …" }`.
- **places** (optional, per folder): `[{ "label": "The goal", "path": "/full/path/GOAL.md" }]`. The ⓘ panel lists them under "Where things are kept"; a click copies the path.
- **oldLists:** for agents written for an older version of the board: maps an old list name to a tab (`"rules": "team#rules"` = tab `team`, section `rules`).
- **about** and **run** (per folder): what the folder is for and how it is run. The ⓘ button beside the folder name shows them, with the folder's status lines, one line per tab, its agents (every item that has an `agent` field), where its files are kept (`places`), and the tag key. A folder without them still lists its tabs and agents.
- **tags:** map a tag name to `{ "icon", "color", "meaning" }` (just the icon name also works). A `label` sets the word shown for the tag (the tag "Tag two" can show as "Label two"). `icon` is a [Lucide](https://lucide.dev/icons/) name, `color` is `muted` (grey, the default), `orange`, `red` or `green`; keep colour for what needs attention. A row shows up to `maxIcons` icons (top-level setting, default 10), the most important first (asks you, coloured tags, due soon, new reply, then the rest), and a small `+N` only for the ones that do not fit: an item with more than `maxIcons` icons, or a narrow screen (the icons column is as wide as the busiest row needs; on a phone the title keeps at least 120 px, so a row shows the icons that fit). Every icon, and `+N`, has a tooltip (Franken UI `uk-tooltip`) with its name and meaning: hover it, or tap it on a phone. `maxIcons` is also the most tags one item may have. Every route that can set tags keeps to it: `POST`/`PATCH /api/items`, the old `/api/item`, `/api/log` and `/api/import` refuse a longer list with `at most 10 tags per item (you sent N). Keep the 10 that matter most.`, the same tag twice counts once, and `/api/merge` keeps the 10 that matter most of the joined tags (coloured ones first). The **Tags** button lists every icon with its meaning, the tags the folder uses first. A tag that is not in the map, or has no icon name, shows the grey `tag` icon. A name Lucide does not have draws nothing, so check a new name on lucide.dev first.
- **marks** (optional): change the icon, colour, name or meaning of a status mark, for example `{ "ask": { "icon": "hand" } }`. The marks are `pinned`, `ask`, `reply`, `soon` (a date in the next 7 days), `pending`, `snoozed`, `ignored`, `archived`.
- **sites** are optional logos shown in the open item (field `site`).
- **blockedLinkPatterns:** regular expressions for links that should never appear.
- **maxStatusLines** (top level): how many status lines a folder may have, 1 to 3. Any other value means 3: it can never be more.
- **skill** (top level, optional): `{ "name": "my-skill", "path": "/full/path/SKILL.md" }`. The help page at `/api` then starts by telling agents to read that file first, so the rules for agents live in one place.

Every number on the page comes from one function, `rows()` in [`model.mjs`](model.mjs), which also builds the list it counts. The server and the tests use the same function.

Restart the server after editing the config. Open pages reload themselves when the code changes or the server restarts.

## Agent rules: before and after
Each agent of a folder can have two free-text rules: `before` (what it does before its work) and `after` (what it does when it is done). They are saved through the API, kept in `data.json` beside the items (`"agents": [...]`), and each agent reads its own at the start of a run. The page shows them read-only in the folder's ⓘ panel; there is no edit button on the page.
```
curl -s -X PUT http://localhost:4880/api/agents/Folder%20one/my-agent \
     -d '{"before":"Read the inbox first.","after":"Post one short run line."}'
curl -s http://localhost:4880/api/agents/Folder%20one/my-agent        # {"project":"Folder one","agent":"my-agent","before":"…","after":"…"}
curl -s "http://localhost:4880/api/agents?folder=Folder%20one"        # every agent found in the folder, with its rules
```
- Send only the one you change; `""` empties it. Free text, at most 4000 characters each. The folder must exist; an agent need not (the call makes its entry). `GET /api` lists every agent with its rules too.
- **Setup:** [`AGENT-PROMPT.md`](AGENT-PROMPT.md) tells the agent to do this on first setup: read `GET /api`, list every agent it finds with its current `before` and `after`, ask you in chat which agent to update and what to change, save your answer with the call above, and confirm.

## Status lines
A folder can show up to 3 short lines under its name, on every tab: a label and a value ("Money: AED 0 earned · AED 0 spent"). They are for the few facts the owner wants to see at a glance. Agents write them through the API; they are kept in `data.json` beside the items (`"status": [...]`), so they share its safe writes and backups.
```
curl -s -X PUT http://localhost:4880/api/status \
     -d '{"project":"Folder one","id":"money","label":"Money","value":"USD 120 earned · USD 5 spent","by":"my-agent"}'
```
- `PUT /api/status {project, id, label, value, tone?, icon?, date?, detail?, by}` adds a line or updates the one with that `id` (on an update, send only what changed). `GET /api/status?folder=` lists them. `DELETE /api/status?folder=&id=&by=` removes one; an agent may only remove a line it made.
- `label` at most 24 characters, `value` one line of at most 120, `detail` at most 4000 (shown when the line is clicked), `tone` one of `muted` (default), `green`, `orange`, `red`, `icon` a Lucide name, `date` like `2026-12-31`: the line then shows a live "N days left" and turns orange in the last 7 days.
- A 4th line is refused: `at most 3 status lines per folder (it has 3: a, b, c). Update one of them or delete one first.`
- On the page each line is exactly one line (the value is cut with "…", it never wraps). A click opens its panel: the value (click a number to copy it), the details, who wrote it and when. The owner can **Edit** every field there or **Delete** the line.

## Connect an agent
Three ways, use any:
0. **Give the agent [`SKILL.md`](SKILL.md)** (best: it is the one place that says how, and it points to the live help page).
1. **Point the agent at the page's own help page:** `http://localhost:4880/api`. It lists every call, the folders and tabs of *your* board, and copy-paste examples. It is always up to date.
2. **Paste [`AGENT-PROMPT.md`](AGENT-PROMPT.md) into the agent's instructions.** It holds the same rules in short form.

The whole loop is three calls:
```
# 1. What did the owner write?
curl -s "http://localhost:4880/api/pending?folder=Folder%20one"

# 2. Answer it (add "ask":true to ask back instead)
curl -s -X POST http://localhost:4880/api/items/<id>/messages \
     -d '{"by":"my-agent","text":"Done, here is what I did","status":"done"}'

# 3. Add or update an item (a stable id means running twice never makes a duplicate)
curl -s -X POST http://localhost:4880/api/items \
     -d '{"id":"my-agent-sign-in-x","project":"Folder one","tab":"tab-one","by":"my-agent","title":"Sign in to X","text":"Why and what to do"}'
```
Send plain JSON; no special header is needed. If you changed the port, use your own address. Errors say what is wrong. Agents may not post as `"You"`, the owner's name.

## The API
| Call | What it does |
|---|---|
| `GET /api` | The live help page: every call, the folders, tabs and status lines of this board |
| `GET /api/pending?folder=` | Items where the owner wrote or decided something nobody handled yet |
| `GET /api/items?folder=&tab=&state=&q=&limit=` | List items |
| `GET /api/items/<id>` | One item with its thread |
| `POST /api/items` | Add or update an item (same `id` = update) |
| `PATCH /api/items/<id>` | Change fields without a message (also moves it to another tab or folder) |
| `POST /api/items/<id>/messages` | Reply, close with `"status":"done"`, or ask with `"ask":true` (+ `choices`) |
| `GET /api/counts?folder=` | The number each tab shows |
| `GET /api/status?folder=` / `PUT /api/status` / `DELETE /api/status?folder=&id=&by=` | Status lines |
| `GET /api/agents?folder=` / `GET /api/agents/<folder>/<agent>` / `PUT /api/agents/<folder>/<agent>` | The agents of a folder and their `before` / `after` rules |
| `GET /api/config` | Folders, tab settings, tags, sites |

## Tests
`node test.mjs` (or `npm test`) starts the server on a temporary folder and checks the whole loop: columns, tags, counts, open questions (the mark stays in the item's own tab and clears when you answer), that any tab or folder name works and none is special, agent rules (`before` / `after` saved and read back through the API), that an old `config.json` with unknown keys still loads, that the page calls no route that adds an item, status lines, run items, one-kind-per-tab rules and the owner/agent conversation. It must end with all checks passing.

## Safety and limits
- **Your network:** with no `token`, anyone who can reach the port can read and write everything. That is fine at home. On shared or public Wi-Fi, set `host` to `127.0.0.1` or set a `token`.
- **Token:** agents send `Authorization: Bearer <token>`. In a browser, open `/?token=<token>` once. Use letters and numbers only, and note that the token gives full owner rights.
- **Other websites:** pages you visit cannot write to your board. The server refuses changes that come from another website.
- **No HTTPS:** to reach it from outside your home, put it behind a reverse proxy or a private network such as [Tailscale](https://tailscale.com/).
- **Storage:** one JSON file, written safely (to a temp file, then renamed), with one backup per day in `backups/`. It is meant for thousands of items, not millions. Old backups are never deleted.
- **One process:** run one server process only. Many agents writing at the very same moment can, rarely, lose one write.
- **The owner's routes:** `/api/msg`, `/api/answer`, `/api/read`, `/api/delete`, `/api/remove`, `/api/flag`, `/api/merge`, `/api/import`, `/api/status/edit` and `/api/status/delete` are for the web page and for clean-ups (`/api/msg` writes as the owner). Without a token nothing stops an agent from calling them, so tell your agents not to (the help page does). `POST /api/remove {"ids":[…]}` takes items of any author off the page; it first saves them in full to `backups/removed-<time>.json`.

## Files
- [`server.mjs`](server.mjs): the server. It holds the storage, the API and the `/api` help page.
- [`model.mjs`](model.mjs): which folder and tab an item is in, which rows a tab shows and in what order, its columns, what a tab's kind asks of an item, the status lines of a folder, the agents' rules, the icon of a tag, the icons a row shows, and a folder's "about" text. Shared by the server, the page and the tests.
- [`index.html`](index.html): the web page.
  - One view: a folder, its status lines, its tabs, the table of the open tab. Every row is one line.
  - Click a row to open the item: the full text, links, files, Due dates, the Thread, the Reply box and the Done button. There is no "New" button: the owner does not add items.
  - Inside an open item, click any link, email, path or amount to copy it.
  - `#t/<id>` opens one item directly; `#s/<folder>/<id>` opens one status line's panel.
  - It uses [Franken UI](https://franken-ui.dev/) from a CDN, so the page needs internet the first time.
- [`config.example.json`](config.example.json) and [`data.example.json`](data.example.json): starting points.
- [`SKILL.md`](SKILL.md): the skill file for your agents (what the board is, the every-run steps, the calls). [`AGENT-PROMPT.md`](AGENT-PROMPT.md) is the same in a paste-in form.
- [`screenshots/`](screenshots): the images above (made-up demo data).
- [`test.mjs`](test.mjs): run `node test.mjs` (or `npm test`) to check the whole loop on a temporary copy.

Not included on purpose: user accounts, a plugin system, a database. Add them when you need them.

## What the owner sees first, and the fields that help
- **Order of every tab:** pinned first, then an open question, then the tab's stage order, then the nearest due date, then the newest change. It is one function, `sortRows` in `model.mjs`, used by every list.
- **`next`** (optional item field, one line, 10 words): the one thing the owner must do. The row shows "Next: …" in its Note column. Without it the row shows the first numbered step under "What you need to do" in the newest agent message, then `sub`. A question still shows "Asks you: …".
- **`choices`** (optional, on a question message, 1 to 5 texts of at most 40 characters): ready answers, shown as small buttons above the Reply box; one click sends that text. Send them with `"ask":true` on `POST /api/items/<id>/messages`, or with `text` on `POST /api/items`. No `choices`, no buttons.
- **You replied:** a row (or open item) where the owner wrote last says "You replied 2h ago".
- **New-message dot:** an item with an agent message the owner has not opened has a small dot before its title. Opening it sends `POST /api/read`, so the dot is gone in every browser.
- **After Done or a reply** the page opens the next item of the same list, or closes the panel when there is none.
- **Last run per folder:** "Last run: 3 days ago · worked" next to each folder. It uses the newest `lastRun` of the folder's agent items (`lastResult` with fail, stop, error or block = failed); without agent items, the newest run item. More than 7 days: orange. The tooltip lists each agent.
- **Empty tab:** one muted line from the tab's `about` setting plus the folder's agents (its items with an `agent` field). A folder with no tabs says that folders and tabs appear when an agent posts.
- **`links`** (optional item field, at most 12): one link per site, `[{"site":"Instagram","url":"https://…","state":"live"}]` (`state` is `live` or `scheduled`; only http/https). The open item shows them as one chip each in its Links row; a bad shape is refused with a message that names `links`. A write replaces the whole list.

## License
MIT. See [`LICENSE`](LICENSE).
