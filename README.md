# Agent Inbox


**Live demo (fully usable, with the example data; every change resets when you reload): https://p32929.github.io/agent-inbox/**
A small web page where **one person and any number of AI agents work through items together**.
It is a completely custom dashboard: **the agents decide what to add and where.** Folders, tabs and items come from the agents, through the API (you can drop a quick line into Unsorted and move things by hand); the folder names, the tab names and the tab order are whatever the agents (and `config.json`) say. No name has a special meaning.
The page builds itself from the data: the Folders list on the left shows the folders, each folder has up to 3 status lines on top and tabs, each tab is a table of one-line rows.
Click a row to open the item. Every item is also a conversation: the agent can ask you a question or give you a **form** (text boxes, choices, dates, stars, switches, buttons; the row shows an "Asks you" mark), you answer in the web page, the agent reads your answer on its next run.
You respond: fill in a form, reply, mark done (when the tab has that button), pin, snooze, ignore, archive.
**Design it yourself:** open `/design`, draw the folders, tabs (at most 7 per folder), forms and sample items you want, write in your own words how each part should work, press Save, and ask your agent to build it. Icons and colours are optional: the agent picks fitting ones where you leave them empty.

## Set it up with your AI agent
Paste this to your agent (anything that can run shell commands). Already have the inbox running? Go to [Connect your agent](#connect-your-agent).

> Set up Agent Inbox from https://github.com/p32929/agent-inbox for me: clone it, run it with `npm start`, then follow the prompt at http://localhost:4880/api/prompt.

That prompt is [`AGENT-PROMPT.md`](AGENT-PROMPT.md), served with your own address. With nothing else said, the agent checks the inbox (`GET /api/setup`: the version, a design you saved that is not built yet, what needs fixing), says in one line if something needs attention, and asks one question: design or change the inbox, connect agents, create agents, or just do the usual work. On an empty inbox it asks whether you already have agents. The order is always design, build, agents. Given a job, or on a schedule, it asks nothing and does its everyday work.

## Run it yourself
```
git clone https://github.com/p32929/agent-inbox && cd agent-inbox
npm start
# open http://localhost:4880
```
Then [connect your agent](#connect-your-agent).

## Connect your agent

Three things to know first:

| | Variable | Default |
|---|---|---|
| Where the inbox runs | `AGENT_INBOX_URL` | `http://localhost:4880` |
| The name this agent writes under (letters, digits, dashes) | `AGENT_INBOX_NAME` | give each agent its own |
| The token, only if you set one | `AGENT_INBOX_TOKEN` | none |

Set them where your agent's commands can see them, for example in your shell profile, or write them in the agent's instructions. The commands below run in the folder where you cloned this project.

| Your tool | Use |
|---|---|
| Claude Code | [the skill, MCP, or both](#claude-code) |
| Codex | [the skill or AGENTS.md, and MCP](#codex) |
| Another tool with MCP | [the JSON block](#any-other-tool-with-mcp) |
| Another tool that runs shell commands | [the prompt and curl](#any-tool-that-runs-shell-commands) |
| A script, a webhook, no agent at all | [plain HTTP](#scripts-and-webhooks) |

The **skill** teaches the agent how to work with you, and works on its own through `curl`. **MCP** gives it the calls as tools. Both together work best.

**A small or free model** may read the skill and still skip the inbox. Put this in its own instructions too: "For every job, also a tiny one: do START in SKILL.md before you make any file, and END before you answer me." It then logs its jobs more often, but check its old rows yourself.

### Claude Code

The skill, for all your projects:
```sh
mkdir -p ~/.claude/skills/agent-inbox && cp SKILL.md API.md ~/.claude/skills/agent-inbox/
```
For one project only, use `.claude/skills/agent-inbox/` in that project. Check: type `/agent-inbox` in Claude Code.

MCP, for all your projects (leave out `--scope user` for this project only):
```sh
claude mcp add agent-inbox --scope user -e AGENT_INBOX_URL=http://localhost:4880 -e AGENT_INBOX_NAME=my-agent -- node "$PWD/mcp.mjs"
```
Check: type `/mcp` in Claude Code; it should show agent-inbox as connected. For runs without you (`claude -p`), add `--allowedTools "mcp__agent-inbox"`, and `"Bash(curl *)"` for the skill.

### Codex

The skill, for all your projects:
```sh
mkdir -p ~/.agents/skills/agent-inbox && cp SKILL.md API.md ~/.agents/skills/agent-inbox/
```
For one project only, use `.agents/skills/agent-inbox/` in that project. Check: type `/skills` in Codex.

Codex blocks the network for its commands by default, so the skill's `curl` calls fail until you allow it in `~/.codex/config.toml` (MCP does not need this):
```toml
[sandbox_workspace_write]
network_access = true
```

Want it followed on every run, not only when it fits? Put this in `AGENTS.md` in your project, or in `~/.codex/AGENTS.md` for all of them:
```
You work with me through my Agent Inbox at http://localhost:4880. Your name there is my-agent.
At the start and at the end of every job, use the agent-inbox skill and follow its steps under "Every run".
```

MCP:
```sh
codex mcp add agent-inbox --env AGENT_INBOX_URL=http://localhost:4880 --env AGENT_INBOX_NAME=my-agent -- node "$PWD/mcp.mjs"
```
It is saved in `~/.codex/config.toml`. Check: `codex mcp list` shows it, and `/mcp` inside Codex shows its tools. For runs without you (`codex exec`), add `default_tools_approval_mode = "approve"` under `[mcp_servers.agent-inbox]`; without it Codex waits for a yes and cancels the call.

### Any other tool with MCP

Most tools take this block. Write the full path to `mcp.mjs`:
```json
{
  "mcpServers": {
    "agent-inbox": {
      "command": "node",
      "args": ["/full/path/to/agent-inbox/mcp.mjs"],
      "env": { "AGENT_INBOX_URL": "http://localhost:4880", "AGENT_INBOX_NAME": "my-agent" }
    }
  }
}
```
- **Cursor:** `.cursor/mcp.json` in a project, or `~/.cursor/mcp.json` for all.
- **Claude Code and GitHub Copilot in VS Code:** `.mcp.json` in the project's top folder. Add `"type": "stdio"` for Copilot.
- **Another tool:** look up where its MCP settings live. The command, arguments and variables stay the same, even if the names around them differ.

The server needs Node.js 18 or newer and nothing else. The tools: `inbox_map` (read first), `inbox_rules`, `inbox_waiting`, `inbox_overview`, `inbox_find`, `inbox_get`, `inbox_save`, `inbox_update`, `inbox_write`, `inbox_claim`, `inbox_release`, `inbox_claim_next`, `inbox_changes`, `inbox_capture`. Status lines and the set-up have no tool.

### Any tool that runs shell commands

Paste the prompt into the agent's instructions, or let it fetch it:
```
Read http://localhost:4880/api/prompt and follow it. Your name is my-agent.
```
The whole loop is five calls. [`API.md`](API.md) has the rest:
```sh
INBOX=${AGENT_INBOX_URL:-http://localhost:4880}; ME=${AGENT_INBOX_NAME:-my-agent}

# add an item (the same id again updates it), see what waits for you, take it, write the result, give it back
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"My folder","list":"to-do","id":"first-item","title":"Say hello","text":"My first item."}'
curl -s -H "X-Agent: $ME" "$INBOX/api/inbox?for=$ME"
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/first-item/claim
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/first-item/messages -d '{"kind":"result","text":"Hello, it works.","status":"done"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/first-item/release
```

### Scripts and webhooks

One HTTP call adds an item. Node.js 18 or newer:
```js
const url = process.env.AGENT_INBOX_URL || "http://localhost:4880"
const r = await fetch(url + "/api/items", {
  method: "POST",
  headers: { "X-Agent": "backup-script" }, // with a token, also: Authorization: "Bearer " + process.env.AGENT_INBOX_TOKEN
  body: JSON.stringify({ folder: "My folder", list: "to-do", id: "backup", title: "Backup failed", text: "The disk is full." }),
})
if (!r.ok) throw new Error((await r.json()).error)
```
- **Incoming webhook** (a service that calls you): it must be able to send this body, so point it at `POST /api/items` through an automation tool that lets you write the body. For a single line of text, `POST /api/capture` with `{"text":"…"}` is enough.
- **Outgoing:** the inbox does not call other services. Ask it every few minutes instead: `GET /api/changes?since=<n>` returns what changed and the next `n`.
- A service on the internet cannot reach `localhost`. See [Safety and limits](#safety-and-limits) before you open the inbox to a network.

## Screenshots
| | |
|---|---|
| ![Home: quick add, the agents, Needs you and With agents](screenshots/desktop-home.png)<br>Home: quick add, Needs you, With agents | ![A company record with its people and deals under Linked](screenshots/desktop-crm.png)<br>A record with what is linked to it |
| ![The inbox: folder numbers, status lines, tabs, your own columns, sort arrows and column dividers](screenshots/desktop-inbox.png)<br>The inbox: sorted by two columns, resizable columns | ![Three rows ticked and the bottom bar with the tab's own buttons](screenshots/desktop-bulk.png)<br>Tick rows, press a button for all of them |
| ![The folder filter: match counts on the tabs, the "Also found in" line and the count in the box](screenshots/desktop-filter.png)<br>Filter the whole folder | ![The Columns menu with a tick for every column](screenshots/desktop-columns.png)<br>Show or hide columns |
| ![An open item with the agent's message and a form to fill in](screenshots/desktop-item-form.png)<br>An item with a form | ![An open item with footer buttons and the input box the Not now button opens](screenshots/desktop-item-actions.png)<br>An item with buttons |
| ![The folder's About panel](screenshots/desktop-about.png)<br>The folder's About panel | ![The design page: folder, tabs, table of sample items and the folder number box](screenshots/desktop-design.png)<br>The design page |
| ![The design page with a sample item open: form editor and footer buttons](screenshots/desktop-design-panel.png)<br>The design panel | |

| Tab list | Item | Design |
|---|---|---|
| ![Phone: a folder's tab list](screenshots/phone-inbox.png) | ![Phone: an item as a bottom sheet with a form](screenshots/phone-item.png) | ![Phone: the design page](screenshots/phone-design.png) |

- No dependencies, no build step. One server file, one small shared model file, one web page, two JSON files.
- A new folder or tab needs no code and no setup: it appears when an agent posts the first item to it, under any name.
- Works with any agent that can send an HTTP request (Claude Code, Codex, Cursor, scripts, anything).
- The web page works on phone and desktop. Agents use a plain JSON API.

## Start fresh
```
npm run reset            # lists what it will delete, then asks you to type reset
npm run reset -- --yes   # no question
```
It deletes `config.json`, `data.json`, `design.json`, `prefs.json`, `backups/`, `design-history/` and any `*.tmp` in the data folder (`DATA_DIR`, or this folder), and writes nothing. With no `config.json` the inbox is empty: no folders, port `4880`, this computer only, no token. Only if your old config had another port, another host than `127.0.0.1`, or a token, it keeps a small `config.json` with just those keys (no folders), so a reset never opens a protected inbox. A running server notices the change by itself, with no restart. It never touches code files or `config.example.json`. If the server was not running during the reset and the design page still shows an old unsaved draft, press Clear there.

## Run it (details)
You need [Node.js](https://nodejs.org/) 18 or newer. There is nothing to install.
```
git clone https://github.com/p32929/agent-inbox
cd agent-inbox
node server.mjs          # or: npm start
```
Open **http://localhost:4880**. It is empty: with no `config.json` there are no folders until an agent posts the first item or you set them up.

To make it yours, copy the example to `config.json` and edit it (see [Make it yours](#make-it-yours-configjson)):
```
cp config.example.json config.json
```
If `config.json` is missing or is not valid JSON, the server says so when it starts and runs with the defaults (an empty inbox); the example is only a reference to copy. A running server picks up a changed or deleted `config.json` by itself (a file that is not valid JSON is ignored and the last good config stays).
Your items are saved in `data.json`, which is created the first time something changes.

| Setting | Where | Default |
|---|---|---|
| Port | `port` in config, or env `PORT` | `4880` |
| Address to listen on | `host` in config | `127.0.0.1` (this computer only). Use `0.0.0.0` so other devices on your network can open it too (the example config does) |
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
- **tabs:** the order of a folder's tabs. A tab that is not listed still shows, after these, with a plain look. A folder with only one tab shows no tab bar: its rows show straight away. Per tab:
  - `label`, `icon` (any [Lucide icon](https://lucide.dev/icons/) name), `color`.
  - `columns`: the columns of the tab's table, left to right. Each row is exactly one line; text that does not fit is cut with "…".
    - Names the page knows: `tags` (icons), `title`, `sub` (the Note), `due` (the next date), `date` (the day it was added), `when` (day and time), `age` (time since the last change), `amount` (earned / spent), `earned`, `where`, `stage`, `agents` and `updates` (for run items), `lastRun` and `result` (for an agent's own item), `sites` (how many `links` the item has). Any other name shows that field of the item.
    - Write a plain name, or `{ "key": "sub", "label": "Note", "width": "40%" }` to set the heading or the width.
    - No `columns`: `tags, title, date, age` (a run tab: `when, title, agents, updates`).
  - `phone`: the one column a phone keeps beside tags and title (default: the last column). The others are hidden on a small screen.
  - `about`: one line that says what the tab is for. It shows in the folder's info panel and as a hint on the tab.
  - `buttons`: `["done"]` puts the one **Done** button into the open item (`approve` and `deny` work the same way). A `todo` list has a tick on each row, and a form with one button shows it in the row; other rows have no buttons. Pin, Snooze, Ignore and Archive are in the item's "…" menu.
  - `reply`: `{ "show": true, "label": "Reply", "placeholder": "Reply…" }` is the reply box of the open item. `show: false` hides it (the buttons stay); `label` up to 40 characters, `placeholder` up to 120 (empty: the page words it). All optional.
  - `hide`: statuses or stages that sit in the Hidden group (ignored, archived and snoozed items always do).
  - `stages`: the order of the stage labels, used for sorting.
  - `total`: show earned and spent, added up from the `amount` field of the items.
  - `lines`: this tab holds run items; every post to it is one line on the current run's item. Only a tab with `"lines": true` works that way, whatever it is called.
  - `kind`, `required`, `unique` (all optional): **one kind of thing per tab**. `kind` says in a few words what the tab holds (`"exactly one item per agent"`). `required` lists the fields every item of the tab must have (`["agent", "sub", "lastRun", "lastResult"]`; `"text"` means a first message). A post, a `PATCH`, a move or an import that leaves one out is refused with a message that names it: `"where" is missing. The Tab one tab holds one kind of thing: … Every item there needs: title, where.` Where one value is the sensible one the server fills it in: a required `stage` becomes the tab's first stage (and must be one of `stages`), a required `where` is taken from the site of `link`. `unique` names a field (`"agent"`): the tab then holds one item per value, and a post that names a value that is there updates that item.
  - `sections`: headings at the bottom of the tab for items that carry `section`, each with its own small table (it may have its own `columns` and `phone`); `readonly` hides the reply box.
- **An open question** is not a tab: when an agent asks you something (`"ask":true` on a message), the item stays in its own tab and its row and open view show the "Asks you" mark and the question (the Note reads "Asks you: …"). Your answer clears it. Open questions come first in their tab, after pinned items. One function decides it for the count and the list: `rows` in `model.mjs`.
- **fixedTabs** (optional, per folder): `true` = the folder has only the tabs listed in `tabs`. A post to any other tab name is refused (`"finance" is not a tab of Folder one. Its tabs: …`), so a typing mistake cannot make a new tab.
- **movedTabs** (optional, per folder): old tab or list names the folder gave up, each with the plain message a post there is refused with, for example `{ "money": "Money is a status line now: PUT /api/status …" }`.
- **places** (optional, per folder): `[{ "label": "The goal", "path": "/full/path/GOAL.md" }]`. The folder's About panel lists them under "Where things are kept"; a click copies the path.
- **badge** (optional, per folder): the number beside the folder name in the left list, and in the browser tab title (the total of all folders, like "(3) Admin"). `{ "count": ["asking"], "tabs": [], "label": "Waiting on you" }`. `count` is a list of conditions, OR-ed (an item counts if it matches any): `asking` (an open question or form for you), `unread`, `pending` (waiting on the agents), `open` (not closed), `all`, `due-soon` (a date in the next 7 days), `stage:<name>`, `tag:<name>`. `tabs` (optional): count only these tab keys. `"count": []` or `"none"` shows no number. Without a `badge` the number is `["asking"]`. Ignored, archived, snoozed, hidden and merged items never count. The orange badge means the count includes `asking`; any other is grey. `label` (at most 40 characters) is the hover text. For anything no word fits, `{ "count": ["agent"], "label": "Replies to write" }` (`agent` cannot be mixed with other words): the number is the one the folder's agent sets with `PUT /api/badge {"project","n","by"}` (`n` 0 to 99999, kept in `data.json` `badges`); 0 until it sets one. One function, `badge()` in `model.mjs`, works it out for the page, `GET /api/counts` and the tests.
- **oldLists:** for agents written for an older version of the board: maps an old list name to a tab (`"rules": "team#rules"` = tab `team`, section `rules`).
- **about** and **run** (per folder): what the folder is for and how it is run. The **About** button of the folder shows them, with the folder's status lines, one line per tab, its agents (every item that has an `agent` field), where its files are kept (`places`), and the tag key. A folder without them still lists its tabs and agents.
- **tags:** map a tag name to `{ "icon", "color", "meaning" }` (just the icon name also works). A `label` sets the word shown for the tag (the tag "Tag two" can show as "Label two"). `icon` is a [Lucide](https://lucide.dev/icons/) name, `color` is `muted` (grey, the default), `orange`, `red` or `green`; keep colour for what needs attention. A row shows up to `maxIcons` icons (top-level setting, default 10), the most important first (asks you, coloured tags, due soon, new reply, then the rest), and a small `+N` only for the ones that do not fit: an item with more than `maxIcons` icons, or a narrow screen (the icons column is as wide as the busiest row needs; on a phone the title keeps at least 120 px, so a row shows the icons that fit). Every icon, and `+N`, has a tooltip (Franken UI `uk-tooltip`) with its name and meaning: hover it, or tap it on a phone. `maxIcons` is also the most tags one item may have. Every route that can set tags keeps to it: `POST`/`PATCH /api/items`, the old `/api/item`, `/api/log` and `/api/import` refuse a longer list with `at most 10 tags per item (you sent N). Keep the 10 that matter most.`, the same tag twice counts once, and `/api/merge` keeps the 10 that matter most of the joined tags (coloured ones first). The **Tags** button lists every icon with its meaning, the tags the folder uses first. A tag that is not in the map, or has no icon name, shows the grey `tag` icon. A name Lucide does not have draws nothing, so check a new name on lucide.dev first.
- **marks** (optional): change the icon, colour, name or meaning of a status mark, for example `{ "ask": { "icon": "hand" } }`. The marks are `pinned`, `ask`, `reply`, `soon` (a date in the next 7 days), `pending`, `snoozed`, `ignored`, `archived`, `mention`, `working`, `stuck`, `quiet` ("No update").
- **sites** are optional logos shown in the open item (field `site`).
- **blockedLinkPatterns:** regular expressions for links that should never appear.
- **maxStatusLines** (top level): how many status lines a folder may have, 1 to 3. Any other value means 3: it can never be more.
- **quietHours** (top level, default 6): after how many hours without a sign of life an unfinished job shows "No update". 0 turns it off. See [Working together](#working-together-claims-hand-offs-the-log).
- **skill** (top level, optional): `{ "name": "my-skill", "path": "/full/path/SKILL.md" }`. The help page at `/api` then starts by telling agents to read that file first, so the rules for agents live in one place.

Every number on the page comes from one function, `rows()` in [`model.mjs`](model.mjs), which also builds the list it counts. The server and the tests use the same function.

A running server picks up a changed config by itself. Open pages reload themselves when the code changes or the server restarts.

## Design page: `/design`
The design page looks exactly like the inbox, and everything on it is editable in place: click a name to type, click an icon to pick another icon and a colour, dashed buttons add things. It starts empty (or press "Start from my current setup").
- **Folders** in the left list (Add folder), each with its icon and colour, and one note in your own words: what the AI should do in that folder. A note in the left list holds anything else.
- **Status lines** (at most 3 per folder): a title as long as you like, and an example value.
- **Tabs** (at most 7 per folder) in the tab bar (Add tab): name, icon, stages, and optionally **a form every item of the tab gets**. **Columns:** tick the built-in ones, and add, rename or delete columns of your own (each sample item gets a box for it).
- **Sample items** as rows of the table. Open one (the panel icon at the end of the row) to write the agent's message and build the tab's form where you will see it: questions of any type, buttons, and what each button does (move the item to another tab, mark it done, ask "are you sure?"). The footer of the panel is editable too: show or hide the reply box, rename its label and placeholder, and pick the Done / Approve / Deny buttons.
- **Number beside the folder:** under the agents row, write in your own words what it should count ("People waiting for my reply"). As soon as you write something, the folder shows a sample two-digit number, just to show how it will look; the hover text is your words. Leave it empty for no number. The agent that builds the board turns your words into a real rule: a built-in one when it fits, otherwise a number the folder's agent keeps itself.
- An empty icon or colour shows "AI": the agent picks one. What you type is kept in this browser until you save.

**Let the AI draw it:** tell your agent in words what you want ("a folder for reconnecting with people, with tabs To be sent, Sent and Responded…"). It drafts the design (`PUT /api/design` with its name), and the design page shows "<agent> drafted this design for you". Change what you like and press Save; then the agent builds it.

**Save** stores the draft in `design.json` (`PUT /api/design`); nothing on the inbox changes yet. The page then shows the line to give your agent. The agent reads `GET /api/design`, writes `config.json` through `PUT /api/config` (the old one is backed up; port, host and token stay), adds the samples and status lines, turns your "how it should work" notes into agent rules, and calls `POST /api/design/applied`. The design page then says "Built by <agent>". The full steps are on the help page at `/api`, under "Build the board from the owner's design".

**History:** every Save first copies the design it replaces into `design-history/` (the newest 30 are kept). The **History** button in the top bar lists them (date, who saved it, folders, title; `GET /api/design/history`, one version at `GET /api/design/history/<id>`). **Load** puts a version into the editor; press Save to make it the current one (that save is kept in the history too).

## Forms
Any agent message can carry a `form`: fields and buttons the owner fills in, under the message in the open item. A status line can have one too.
- **Field types:** `text`, `textarea`, `number`, `date`, `time`, `radio` (pick one), `select` (pick one from a list), `multi` (pick several), `toggle`, `rating` (stars), `range` (slider), `info` (read-only text). Each has `id`, `type`, `label`; optional `required`, `value` (filled in already), `placeholder`, `help`, `options`, `min`, `max`, `step`.
- **Buttons** (1 to 6): `id`, `label`, optional `style` (`primary`, `default`, `danger`), `confirm`, `skipFields` (for Skip), `move` (a tab key), `status` (for example `done`).
- **The answer** is the owner's message in the thread: plain words in `text`, and `answer: {button, values}` with exact values. The item goes to `/api/pending` like any answer. An answered form locks; only the newest one is open.
- **A tab's form** (`config.json` tab `"form"`): every item of the tab shows it while no message form is open.
- **One click from the row:** a form with no fields and one primary button shows that button in the item's row.
- Every value is checked on the server (`M.answerForm` in `model.mjs`), so a wrong answer never reaches an agent.

## Agent rules: before and after
Each agent of a folder can have two free-text rules: `before` (what it does before its work) and `after` (what it does when it is done). They are saved through the API, kept in `data.json` beside the items (`"agents": [...]`), and each agent reads its own at the start of a run. The page shows them read-only in the folder's About panel; there is no edit button on the page.
```
curl -s -X PUT http://localhost:4880/api/agents/Folder%20one/my-agent \
     -d '{"before":"Read the inbox first.","after":"Post one short run line."}'
curl -s http://localhost:4880/api/agents/Folder%20one/my-agent        # {"project":"Folder one","agent":"my-agent","before":"…","after":"…"}
curl -s "http://localhost:4880/api/agents?folder=Folder%20one"        # every agent found in the folder, with its rules
```
- Send only the one you change; `""` empties it. Free text, at most 4000 characters each. The folder must exist; an agent need not (the call makes its entry). `GET /api` lists every agent with its rules too.
- **Setup:** [`AGENT-PROMPT.md`](AGENT-PROMPT.md) and [`SKILL.md`](SKILL.md) tell an agent to read its own rules at the start of every run. To change them, tell an agent in chat what you want; it saves them with the call above.

## Status lines
A folder can show up to 3 short lines under its name, on every tab: a label and a value ("Money: AED 0 earned · AED 0 spent"). They are for the few facts the owner wants to see at a glance. Agents write them through the API; they are kept in `data.json` beside the items (`"status": [...]`), so they share its safe writes and backups.
```
curl -s -X PUT http://localhost:4880/api/status \
     -d '{"project":"Folder one","id":"money","label":"Money","value":"USD 120 earned · USD 5 spent","by":"my-agent"}'
```
- `PUT /api/status {project, id, label, value, tone?, icon?, date?, detail?, by}` adds a line or updates the one with that `id` (on an update, send only what changed). `GET /api/status?folder=` lists them. `DELETE /api/status?folder=&id=&by=` removes one; an agent may only remove a line it made.
- `label` one line of at most 120 characters, `value` one line of at most 300, `detail` at most 4000 (shown when the line is clicked), `tone` one of `muted` (default), `green`, `orange`, `red`, `icon` a Lucide name, `date` like `2026-12-31`: the line then shows a live "N days left" and turns orange in the last 7 days.
- A 4th line is refused: `at most 3 status lines per folder (it has 3: a, b, c). Update one of them or delete one first.`
- On the page each line is exactly one line (the value is cut with "…", it never wraps). A click opens its panel: the value (click a number to copy it), the details, who wrote it and when. The owner can **Edit** every field there or **Delete** the line.

## How the page works
- **Home** opens first. On top a quick-add box (type, Enter: the line lands in **Unsorted**). Then **Needs you**: every item, from every folder, where an agent waits on you. Then **With agents**: what waits on which agent, with a Nudge button when it has been quiet. Then the latest activity.
- **One rule for every button that finishes something** (Done, Approve, Deny, Archive, Delete, Snooze, Ignore, Move, a form's Send, a ready answer, a list's own button): the panel closes, a short message offers **Undo**, and the next row has the focus. A reply keeps the panel open and empties the box. Pin and a new stage keep it open too.
- **Everything shows at once.** The page changes first and tells the inbox in the background. If the inbox does not answer, the row goes back and a message says so in plain words.
- **Move, assign, tick many.** "Move to…" and "Assign to…" in an item's menu; tick rows to finish, move or archive many at once.
- **Activity** (left menu) is the log: who did what and when, for everything, for one folder, or inside an item.
- **Keyboard:** `j` / `k` or the arrows move, `Enter` opens, `Esc` closes, `d` Done, `e` Archive, `s` Snooze, `p` Pin, `m` Move, `r` Reply, `x` tick, `z` Undo, `n` quick add, `h` Home, `/` search, `f` filter, `?` shows them all. They are also listed in every folder's About panel.
- **Big inboxes stay fast.** There is no cap on items. A long list draws 150 rows and adds more as you scroll; the page asks the inbox only for what changed. Checked with 5,000 items: Home opens in about a third of a second.

## Records: a small CRM, or any other kind
A list can hold **records**: items with typed fields that link to each other. Three ready-made types cover a CRM:

```json
{ "name": "Sales", "tabs": [
  { "key": "companies", "type": "companies" },
  { "key": "contacts",  "type": "contacts" },
  { "key": "deals",     "type": "deals" },
  { "key": "tasks",     "type": "todo" } ] }
```

- `contacts`: email, phone, company (a link), role. `companies`: website, industry, size. `deals`: stages Lead to Won or Lost, value (money), company, contact, close date.
- Any other kind: write the list's own `fields`, for example `[{"id":"sku","label":"SKU"},{"id":"price","type":"money","currency":"$"},{"id":"supplier","type":"link","in":"Stock/suppliers"}]`. Types: `text`, `number`, `money`, `date`, `email`, `phone`, `url`, `select` (with `options`), `link` (`in` says where the linked items live, `many: true` allows several).
- A field is a plain key on the item (`"email":"ana@acme.com"`), so it can be a column, a filter (`GET /api/items?email=…`) and a sort key. A wrong value is refused in plain words.
- Open a record to see its fields and, under **Linked**, everything tied to it: a company shows its people and deals, a deal shows its tasks. One click goes there.
- Any item can point at others with `"related":["<id>"]` (a task about a deal). A step of a goal sends `"parent":"<goal id>"` and the goal shows "3 of 7".
- `npm run examples` loads a ready CRM folder ("CRM: sales pipeline") to look at.

## Working together: claims, hand-offs, the log
- **Claims.** An agent takes an item before it works (`POST /api/items/<id>/claim`). It is theirs for 30 minutes; another agent's change is refused meanwhile, messages are always allowed, you are never blocked. A claim that runs out shows as "stuck".
- **Job rows, and "No update".** Agents log each job as one row in a list of type `jobs` (they make it themselves): "Running", then Done, Partly, Failed or Stopped. A row that still says Running, or a claimed item, with no sign of life for 6 hours (`quietHours`) shows **No update** in orange. It is not put under "Needs you": every agent's first call tells it which rows and questions of its own are still open, and which rows of others went quiet, with what to do. An agent that finishes a row whose question is still open gets a warning that says how to clear it. The inbox also catches what agents get wrong in these rows: it makes the row's id, fills in missing times, refuses damaged ids, unknown outcomes and a second job log, and warns about new work in a finished row and about waiting for you without asking you.
- **Mentions and hand-offs.** `"to":"other-agent"` on a message (or `@other-agent` in the text) puts the item in that agent's `/api/inbox`. `assignee` says who does it.
- **Agents may make folders and lists** (`"newFolder":true`, `"newList":true`, `"listType"`). Every change, by you or an agent, is one line in the log (`events.jsonl`, shown under Activity). Set `"strictNames": true` in `config.json` and an unknown name is refused unless the agent says it is new on purpose, so a typing mistake makes nothing.

## The API
| Call | What it does |
|---|---|
| `GET /api` | The live help page: every call, the folders, tabs and status lines of this board |
| `GET /api/pending?folder=` | Items where the owner wrote or decided something nobody handled yet |
| `GET /api/schema` | **The map**: every folder and list, its fields, stages and buttons, the agents, and "to do X, call Y" |
| `GET /api/inbox?for=<agent>` | What waits for one agent: mentions, hand-offs, assigned items, the owner's answers, its own unfinished job rows and open questions; `do` says what to do |
| `GET /api/overview` | Who waits on whom: needs you, with agents, stuck, unsorted |
| `GET /api/items?folder=&list=&state=&q=&<any field>=&linked=&sort=&after=&limit=` | Find items by anything. No cap; with `after` the answer is `{total, items, next}` |
| `GET /api/items/<id>` | One item with its thread, its linked items and its activity |
| `POST /api/items/<id>/claim`, `/release`, `POST /api/claim-next` | Take an item for 30 minutes, give it back, take the next free one |
| `GET /api/changes?since=&folder=&item=&by=&did=` | The log: who did what and when |
| `POST /api/capture {text}` | One line into Unsorted |
| `POST /api/items` | Add or update an item (same `id` = update) |
| `PATCH /api/items/<id>` | Change fields without a message (also moves it to another tab or folder) |
| `POST /api/items/<id>/messages` | Reply, close with `"status":"done"`, ask with `"ask":true` (+ `choices`), or send a `form` |
| `GET /api/counts?folder=` | The number each tab shows |
| `PUT /api/badge {project, n, by}` | Set the number beside a folder whose badge is `{"count":["agent"]}` |
| `GET /api/status?folder=` / `PUT /api/status` / `DELETE /api/status?folder=&id=&by=` | Status lines |
| `GET /api/agents?folder=` / `GET /api/agents/<folder>/<agent>` / `PUT /api/agents/<folder>/<agent>` | The agents of a folder and their `before` / `after` rules |
| `GET /api/config` / `PUT /api/config` | Folders, tab settings, tags, sites; write the whole config.json (checked, backed up, used at once). Without `folders` it is refused; with the `rev` you read, a set-up that changed meanwhile is refused too. Steps: [API.md](API.md), section 10 |
| `GET /api/setup` | What an agent checks first: version, the owner's design, problems to fix, what to do next |
| `GET /api/design` / `POST /api/design/applied` | The owner's saved design; say it is built |
| `GET /api/prefs` / `PUT /api/prefs` | The owner's view settings (column widths, hidden columns, sorting; kept per folder, so all its tabs share them; saved in `prefs.json`). For the web page only: agents must not call it |
| `GET /api/prompt` | The one prompt to give an agent, with this inbox's address |

## Tests
`node test.mjs` (or `npm test`) starts the server on a temporary folder and checks the whole loop: forms (every field type's checks, required fields, the answer in plain words, locking, buttons that move or close, a tab's own form, the one-click row button, status line forms), at most 7 tabs per folder, `PUT /api/config`, the design (save, applied), `/api/setup` and `/api/prompt`, columns, tags, counts, open questions (the mark stays in the item's own tab and clears when you answer), that any tab or folder name works and none is special, agent rules (`before` / `after` saved and read back through the API), that an old `config.json` with unknown keys still loads, that the page adds items only through quick add, that every command in the guides works, the safety net ("No update", leftovers, warnings), set-up writes that cannot wipe or undo each other, status lines, run items, one-kind-per-tab rules and the owner/agent conversation. It must end with all checks passing.

## Safety and limits
- **Your network:** with no `token`, anyone who can reach the port can read and write everything. That is fine at home. On shared or public Wi-Fi, set `host` to `127.0.0.1` or set a `token`.
- **Token:** agents send `Authorization: Bearer <token>`. In a browser, open `/?token=<token>` once. Use letters and numbers only, and note that the token gives full owner rights.
- **Other websites:** pages you visit cannot write to your board. The server refuses changes that come from another website.
- **No HTTPS:** to reach it from outside your home, put it behind a reverse proxy or a private network such as [Tailscale](https://tailscale.com/).
- **Storage:** one JSON file, written safely (to a temp file, then renamed), with one backup per day in `backups/`. It is meant for thousands of items, not millions. Old backups are never deleted.
- **One process:** run one server process only. Two servers on the same data folder can lose a write; many agents writing items to one server do not. `PUT /api/config` replaces all folder settings; an agent that sends the `rev` it read cannot undo another one's change.
- **The owner's routes:** `/api/msg`, `/api/answer`, `/api/form`, `/api/action`, `/api/status/form`, `/api/prefs`, `PUT /api/design`, `/api/read`, `/api/delete`, `/api/remove`, `/api/flag`, `/api/merge`, `/api/import`, `/api/status/edit`, `/api/status/delete`, `/api/edit`, `/api/undo` and `/api/nudge` are for the web page and for clean-ups (`/api/msg` writes as the owner). Without a token nothing stops an agent from calling them, so tell your agents not to (the help page does). `POST /api/remove {"ids":[…]}` takes items of any author off the page; it first saves them in full to `backups/removed-<time>.json`.

## Files
- [`server.mjs`](server.mjs): the server. It holds the storage, the API and the `/api` help page.
- [`mcp.mjs`](mcp.mjs): the MCP server (tools for agents, over stdin and stdout). [`API.md`](API.md): the API on one page.
- `events.jsonl` (in the data folder): the log of every change, one line each. It is only added to.
- [`reset.mjs`](reset.mjs): `npm run reset`, wipes the data folder so you start fresh.
- [`model.mjs`](model.mjs): which folder and tab an item is in, which rows a tab shows and in what order, its columns, what a tab's kind asks of an item, the status lines of a folder, the agents' rules, the icon of a tag, the icons a row shows, and a folder's "about" text. Shared by the server, the page and the tests.
- [`index.html`](index.html): the web page.
- [`design.html`](design.html): the design page at `/design`. It saves `design.json` next to `data.json`.
  - One view: a folder, its status lines, its tabs, the table of the open tab. Every row is one line.
  - Click a row to open the item: the full text, links, files, Due dates, the Thread, the Reply box and the Done button. The quick-add box on Home puts a line in Unsorted; everything else comes from the agents.
  - Inside an open item, click any link, email, path or amount to copy it.
  - `#t/<id>` opens one item directly; `#s/<folder>/<id>` opens one status line's panel.
  - It uses [Franken UI](https://franken-ui.dev/) from a CDN, so the page needs internet the first time.
- [`config.example.json`](config.example.json): an example config.json to copy from (the inbox does not load it by itself).
- [`SKILL.md`](SKILL.md): the skill file for your agents (the every-run steps and the recipes). [`AGENT-PROMPT.md`](AGENT-PROMPT.md) says the same as a prompt to paste.
- [`screenshots/`](screenshots): the images above (made-up demo data).
- [`test.mjs`](test.mjs): run `node test.mjs` (or `npm test`) to check the whole loop on a temporary copy.
- [`build-pages.mjs`](build-pages.mjs) and [`pages-shim.mjs`](pages-shim.mjs): `npm run pages` builds the live demo in `dist/`. The real `server.mjs` runs inside the page on the example data, kept in memory only, so every button works and a reload starts over.

Not included on purpose: user accounts, a plugin system, a database. Add them when you need them.

## What the owner sees first, and the fields that help
- **Order of every tab:** pinned first, then an open question, then the tab's stage order, then the nearest due date, then the newest change. It is one function, `sortRows` in `model.mjs`, used by every list.
- **`next`** (optional item field, one line, 10 words): the one thing the owner must do. The row shows "Next: …" in its Note column. Without it the row shows the first numbered step under "What you need to do" in the newest agent message, then `sub`. A question still shows "Asks you: …".
- **`choices`** (optional, on a question message, 1 to 5 texts of at most 40 characters): ready answers, shown as small buttons above the Reply box; one click sends that text. Send them with `"ask":true` on `POST /api/items/<id>/messages`, or with `text` on `POST /api/items`. No `choices`, no buttons.
- **You replied:** a row (or open item) where the owner wrote last says "You replied 2h ago".
- **New-message dot:** an item with an agent message the owner has not opened has a small dot before its title. Opening it sends `POST /api/read`, so the dot is gone in every browser.
- **Last run per folder:** "Last run: 3 days ago · worked" next to each folder. It uses the newest `lastRun` of the folder's agent items (`lastResult` with fail, stop, error or block = failed); without agent items, the newest run item. More than 7 days: orange. The tooltip lists each agent.
- **Empty tab:** one muted line from the tab's `about` setting plus the folder's agents (its items with an `agent` field). A folder with no tabs says that folders and tabs appear when an agent posts.
- **`links`** (optional item field, at most 12): one link per site, `[{"site":"Instagram","url":"https://…","state":"live"}]` (`state` is `live` or `scheduled`; only http/https). The open item shows them as one chip each in its Links row; a bad shape is refused with a message that names `links`. A write replaces the whole list.

## License
MIT. See [`LICENSE`](LICENSE).

## Your own buttons, and connecting agents

- **Buttons:** a tab can have up to 6 buttons of your own (`actions` in `config.json`: `id`, `label`, `style`, `hint`, and optional `fields`: inputs it asks for when pressed, same types as a form), set on `/design`. Pressing one (with any text typed in the reply box) goes to `POST /api/action`, and the agent reads the press, with the button's `hint`, in `/api/pending`. The agent decides what to do. The old `buttons: ["done","approve","deny"]` still work but nothing creates them.
- **Agents:** each folder in the design can name its agents (`agents: [{name, have, where}]`). The steps under "Connect or create the agents" on the help page ask you per agent: connect the one you already have (it adds the inbox steps to its instructions, after you see the diff) or create a new one (a skill, a script or a scheduled task).

## Examples
Load all of them with `npm run examples` (it asks first and replaces your config.json, data.json and prefs.json; your port, host and token stay). The scenarios are in `examples/examples.json`: copy the pattern that fits your job. Each folder's info button says what it is for and how a person and an agent use it.

1. **To-do list**: plain to-dos with a due date; the person ticks Done.
2. **Packing list**: a checklist where most rows are Done, plus a 'Packed 3 of 8' status line.
3. **Bug tracker**: stages New, Investigating, Fix ready, Shipped; the agent's findings are in the thread.
4. **Yes or no question**: the agent asks with ready answer buttons (`ask` + `choices`) and waits.
5. **Form to fill**: the agent sends a form with text, choices, dates, stars and switches; the answer comes back as `answer`.
6. **Approve before sending**: a draft in a form; Send moves the item to Sent, Ask for changes goes back to the agent.
7. **Reading and watch list**: books, articles, videos with a link, a length and a stage.
8. **Habit and daily log**: one item per day made of one-line posts (a `lines` tab).
9. **Goal: launch my blog**: a goal made of steps, with a 'Progress: 3 of 7' status line and a date countdown.
10. **Job applications**: stages Saved, Applied, Interview, Offer, Rejected with company, pay and interview date.
11. **Content calendar**: post ideas become drafts, then scheduled, then posted, with `links` per site.
12. **Research task**: a question; findings and sources in the thread; the agent asks which option to dig into.
13. **Leads to contact**: three tabs (To contact, Contacted, Replied); the owner approves each message.
14. **App release checklist**: steps with a Blocked stage and a reason (`stageWhy`); a release-day countdown.
15. **Expenses**: `amount` with spent or earned; the tab adds the money up.
16. **Ideas inbox**: a brain-dump sorted into New, Maybe, Doing; one idea ignored, one snoozed.
17. **Meetings and decisions**: meeting notes, and decisions the owner answers with Approve or Deny.
18. **Long-running job**: progress lines in the thread, a percent status line, a folder number the agent sets.
19. **Two agents, one item**: research, writer and review agents hand one item on, each with its own rules.
20. **Learning plan**: lessons by week with due dates; the agent adapts when the person says something was hard.
21. **Home maintenance**: repeating jobs with the owner's own button 'Done, repeat' that asks for the next date.
22. **Invoices to approve**: Approve or Deny, plus the owner's own buttons ('Ask for details', 'Pay in two parts').
23. **CRM: sales pipeline**: companies, people and deals as records with typed fields that link to each other, tasks tied to a deal, a claim, a hand-off between two agents, and the owner's own buttons ('Follow up', 'Log a call').

## You might also like

<p><a href="https://openstore.cc.cd/more/p32929/agent-inbox/personal/0"><picture><source media="(prefers-color-scheme: dark)" srcset="https://openstore.cc.cd/more/p32929/agent-inbox/personal/0-dark.svg"><img src="https://openstore.cc.cd/more/p32929/agent-inbox/personal/0-light.svg" width="50%" align="top" alt="More apps by p32929 on OpenStore (1)"></picture></a><a href="https://openstore.cc.cd/more/p32929/agent-inbox/personal/1"><picture><source media="(prefers-color-scheme: dark)" srcset="https://openstore.cc.cd/more/p32929/agent-inbox/personal/1-dark.svg"><img src="https://openstore.cc.cd/more/p32929/agent-inbox/personal/1-light.svg" width="50%" align="top" alt="More apps by p32929 on OpenStore (2)"></picture></a><br><a href="https://openstore.cc.cd/more/p32929/agent-inbox/personal/2"><picture><source media="(prefers-color-scheme: dark)" srcset="https://openstore.cc.cd/more/p32929/agent-inbox/personal/2-dark.svg"><img src="https://openstore.cc.cd/more/p32929/agent-inbox/personal/2-light.svg" width="50%" align="top" alt="More apps by p32929 on OpenStore (3)"></picture></a><a href="https://openstore.cc.cd/more/p32929/agent-inbox/personal/3"><picture><source media="(prefers-color-scheme: dark)" srcset="https://openstore.cc.cd/more/p32929/agent-inbox/personal/3-dark.svg"><img src="https://openstore.cc.cd/more/p32929/agent-inbox/personal/3-light.svg" width="50%" align="top" alt="More apps by p32929 on OpenStore (4)"></picture></a></p>

<p><a href="https://p32929.github.io/share/?repo=agent-inbox"><picture><source media="(prefers-color-scheme: dark)" srcset="https://p32929.github.io/readme/footer-share-dark.svg"><img src="https://p32929.github.io/readme/footer-share-light.svg" width="50%" align="top" alt="Share this project with your friends in one click"></picture></a><a href="https://p32929.github.io/support/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://p32929.github.io/readme/footer-support-dark.svg"><img src="https://p32929.github.io/readme/footer-support-light.svg" width="50%" align="top" alt="If you like my work and want to support me, feel free to support"></picture></a><br><a href="https://openstore.cc.cd/add"><picture><source media="(prefers-color-scheme: dark)" srcset="https://p32929.github.io/readme/footer-join-dark.svg"><img src="https://p32929.github.io/readme/footer-join-light.svg" width="100%" align="top" alt="Put your own apps on OpenStore: free, your listing lives in your own repo"></picture></a></p>

[![As seen on Open Source Alternatives](https://www.opensourcealternatives.to/badge-osa.svg)](https://www.opensourcealternatives.to)
