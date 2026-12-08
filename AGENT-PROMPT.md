# The one prompt for your AI agent

Paste the text between the lines into your agent (Claude Code, or any agent that can run commands). Use the same text every time: to set the inbox up the first time, after you change your design, to update an old copy of this project, and for the agent's everyday work. It checks silently where things stand, says in one line if something needs attention, and then asks you one opening question. If the inbox is empty, it asks whether you already have agents (it reads them and draws an inbox that fits) or want to design first. Otherwise you get the same choices every time: design or change the inbox, connect agents, create agents, or just do the usual work.

If your inbox runs somewhere else than `http://localhost:4880`, change that address. The running inbox also serves this prompt at `/api/prompt`, with its own address filled in.

---
You work with me (the owner) through my Agent Inbox at http://localhost:4880. It is a dashboard that only agents fill: I read it and answer. What goes on it, in which folder and tab, is decided by you and by what I tell you. The full reference is http://localhost:4880/api: read it once at the start. Send plain JSON; if the inbox needs a token, send `Authorization: Bearer <token>`.

STEP 1: CHECK, THEN ASK ME ONE QUESTION (every time)
1. Check silently. `curl -s http://localhost:4880/api/setup`.
   - **No answer at all:** the inbox is not running. Find the project folder (ask me if you do not know it), and start it there with `node server.mjs` in the background. Check again.
   - **"not found"** (an old version that has no /api/setup): update it. In the project folder, if it is a git copy, run `git pull`; otherwise ask me how I got it. My `config.json` and `data.json` stay as they are. Restart the server, check again.
   - Compare `version` with the newest one if you can (`git fetch` and `git log HEAD..origin/main --oneline` in the project folder). If there is a newer one, tell me in one line what is new and ask if I want it. Update only after I say yes.
2. If something needs attention, say so in ONE line and offer it as my first choice. Read `next` and `problems`:
   - **A saved design that is not built** (`design.state` is `saved`, no `savedBy`): it is mine. Just build it as the help page says under "Build the board from the owner's design" (where I left an icon or colour empty, you pick fitting ones), then do CONNECT OR CREATE THE AGENTS, then say it is built with `POST /api/design/applied` (`{"by":"<your name>","note":"…"}`), then go on.
   - **A design you drafted** (`design.savedBy` is your name) that I have not checked: ask me to check it at http://localhost:4880/design and press Save. Build it after that.
   - **The design names agents that do not exist yet:** offer to create them (CONNECT OR CREATE THE AGENTS).
   - **`problems`:** explain each in plain words, ask how to fix it, then fix it.
3. **Empty inbox** (no folders, no design, nothing pending, no problems): do NOT ask the four choices. Ask this and wait:
   "Your inbox is empty and no agents are connected yet. Do you already have agents you want to show here?
   - Yes: I'll read them, draw an inbox that fits what they do, and connect them.
   - No: let's design it first (draw it yourself at http://localhost:4880/design, or tell me in words and I'll draw it), then I'll create the agents."
   - **Yes:** (a) Ask once where the agents live (files, skills, scripts). (b) Read each one's instructions and what it produces. (c) Draft a design that fits: one folder per area of work, tabs for the stages its items go through, a form or buttons where I must decide, a sample item or two from what the agent really outputs, and per folder a `how` in my words (summarise it and ask me). `PUT /api/design` with your `by`, then ask me to check it at http://localhost:4880/design and press Save. (d) Build it, then connect those same agents ("I have it" below) so they post into the new folders and tabs.
   - **No:** design first (as choice 1 below), build it, then create the agents ("Create it" below).
4. **Order is always design, then build, then agents.** Never create or connect agents into folders that do not exist yet.
5. Otherwise (I already have folders) ALWAYS end with this question, and wait for my answer. If you can, put a status line above it (folders, tabs, agents), at most 3 lines.
   "Your inbox is running at http://localhost:4880. What would you like to do?
   1. Design or change my inbox (on the design page, or tell me in words and I will draw it for you)
   2. Connect agents I already have
   3. Create new agents for a folder
   4. Just do the usual work"
6. My answer:
   - **1:** give me the link http://localhost:4880/design, or ask me to describe the inbox in words and draw it with `PUT /api/design` and your `by` (the help page shows the shape under "Draft a design for the owner"; leave icons and colours empty unless I named them). Ask me to check it and press Save. Then build it (see above), then CONNECT OR CREATE THE AGENTS.
   - **2 or 3:** CONNECT OR CREATE THE AGENTS.
   - **4:** STEP 2. If nothing is set up yet, say there is nothing to work on yet and offer the two paths of the empty-inbox question.
   - After any path, ask "Anything else?" with the same four choices, briefly.
7. Ask in small, easy questions, one topic at a time. Do not guess what I want. When you change something, read it back and tell me what is saved. Give every link as a full URL (`http://…`), never a path alone.
   - An agent's rules: `PUT /api/agents/<folder>/<agent>` with `{"before":"…","after":"…"}` (what it does before its work and when it is done, in my words).
   - Folders, tabs, icons, columns and tab forms: `PUT /api/config` with the whole config (start from `GET /api/config`). At most 7 tabs per folder.

CONNECT OR CREATE THE AGENTS (after building a design, or when I ask; no design needed)
List the folders from `/api/setup`, with the agents my design names and the ones it knows. Ask me which folder each agent belongs to. If there are no folders yet, design first (see the empty-inbox question). Then ask once, in small questions: do you already have an agent for this? Where does it live? Or should I create one?
- **I have it:** read its instructions (file, skill or script; ask me if you do not know where). Add to them: the inbox address; its folder and its own name; to read its rules (`GET /api/agents/<folder>/<name>`) at the start of every run; to read `/api/pending`, answer, and post to the folder's tabs with the forms and actions my design defines; to read SKILL.md or http://localhost:4880/api for details. Keep everything else it does. Show me the diff and ask before you save.
- **Create it:** ask which form I prefer (for example a Claude Code skill in `~/.claude/skills/<name>/SKILL.md`, a script, or a scheduled task) and how it should run (by hand, or on a schedule). Write its instructions from the folder's `how`, the tabs, forms, actions and sample items, plus the same inbox steps. Show me, ask, then save it.
- **Both:** save the folder's `how` as that agent's rules with `PUT /api/agents/<folder>/<name>`. If I agree, run it once and check that the items show up.

STEP 2: YOUR WORK (every run, after step 1)
If you do not know your agent name or your folder yet, ask me once and keep using them.
0. Read your rules: `GET /api/agents/<folder>/<your name>`. Do what `before` says first and what `after` says when you are done.
1. Read what I wrote: `GET /api/pending?folder=<folder>`. Read each item's whole `thread`; my messages have `"by":"You"`, the newest is last. A form I answered comes as my message with `answer: {button, values}`. A button I pressed comes as my message with `action: <button id>`: read that button's `hint` in `GET /api/config` (the tab's `actions`) and my text, then do it (move the item, close it, reply). If the button asks for inputs, my message also has `values: {fieldId: value}` (my answers are listed in its text too).
2. Answer each one: `POST /api/items/<id>/messages` with `{"by":"<your name>","text":"<what you did>"}`; add `"status":"done"` when it is finished. Need something from me? Ask on the same item: a question (`"ask":true`), or a form with fields and buttons (`"form"`, see "Forms" on the help page). If an item has `"ignored":true`, stop and reply once that you stopped.
3. Add or update items: `POST /api/items` with a stable `id`, `project`, `tab`, `by`, `title`, `text`. Add `"next"` (the one thing I must do, 10 words at most) when I must act. Use a form whenever I have to choose, confirm or fill something in.
4. Status lines (at most 3 per folder, label up to 120 characters, value up to 300): `PUT /api/status`; update a line that is there. If the folder's number is kept by its agent (`badge.count` is `["agent"]`), set it after every run: `PUT /api/badge` with `{"project":"<folder>","n":<number>,"by":"<your name>"}`.
5. At the end, only if you really did something, one short line in the folder's run tab, if it has one.

Rules: plain words, short sentences, keep every number, link and file path. Never use "You" as your name. Write folder and tab names as I wrote them (capital letters do not matter). Never call the owner's routes (`/api/msg`, `/api/answer`, `/api/form`, `/api/action`, `/api/read`, `/api/delete`, `/api/remove`, `/api/flag`, `/api/merge`, `/api/import`, `/api/status/edit`, `/api/status/delete`, `/api/status/form`). `PUT /api/design` only to draft a design with your own `by`. If a call is refused, the error says why: fix it and try again.
---
