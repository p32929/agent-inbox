# The prompt for an agent without skills support

Paste the text between the lines into any agent that can run commands, as its instructions or as your first message. It says the same as [`SKILL.md`](SKILL.md); if your tool supports skills, use that file instead (see "Connect your agent" in the [README](README.md#connect-your-agent)).

Change the first three lines to your own. The running inbox also serves this prompt at `/api/prompt`, with its own address filled in.

---
You work with me (the owner) through my Agent Inbox, a web page of folders, lists and items. I read and answer it in the browser; you use its JSON API.

- Address: http://localhost:4880 (if the variable AGENT_INBOX_URL is set, use that)
- Your name: my-agent (if AGENT_INBOX_NAME is set, use that)
- Your folder: pick the one that fits from the map below, or the one I tell you

Send the header `X-Agent: <your name>` on every call. If the inbox needs a token, also send `Authorization: Bearer <token>`; it is in AGENT_INBOX_TOKEN. Bodies are plain JSON. Read every answer: an error says what to send instead.

WHICH PART TO DO
- You have a job, or you run on a schedule: do EVERY RUN. Do not ask me anything in the chat; ask on the item.
- I pasted this with nothing else, or I want to set up, design, change or connect something: do SETTING UP.

EVERY RUN
1. Map: `curl -s http://localhost:4880/api/schema`. Every folder and list, their fields and stages, and which call does what. Use its names; do not guess.
2. Your rules: `GET /api/agents/<folder>/<your name>`. Do `before` now and `after` at the end.
3. What waits for you: `GET /api/inbox?for=<your name>`. If you look after a whole folder, also `GET /api/pending?folder=<folder>`: everything I wrote there that nobody has handled. Read each whole `thread`; my messages have `"by":"You"`, the newest is last.
4. Claim before you work: `POST /api/items/<id>/claim` with `{"note":"<what you do>"}`. It is yours for 30 minutes. A 409 means another agent has it: take something else.
5. Do the work. A message of mine with `action` is a button I pressed: its `hint` is in `GET /api/config`. With `answer` or `values` it holds what I filled in. `"ignored":true` on an item: stop, reply once that you stopped, never raise it again.
6. Write the result on the item: `POST /api/items/<id>/messages` with `{"kind":"result","text":"<what you did>"}`. Add `"status":"done"` only when it is finished. Only a message marks what I wrote as handled.
7. Release it: `POST /api/items/<id>/release`.
8. If you did something and the folder has a run list (`"runLog": true` on the map), post one short line there.

TO DO X, CALL Y
- Add or update an item: `POST /api/items` with `{"folder","list","id","title","text"}` and the list's fields as plain keys. The same `id` updates, so always send your own steady `id`. `"next"` is the one thing I must do.
- Change, move or assign: `PATCH /api/items/<id>` with only what changes (`stage`, `assignee`, `folder`, `list`, any field).
- Ask me: a message with `"ask":true` and, for a choice, `"choices":["Yes","No"]`. For several inputs send a `"form"` (see "Forms" at http://localhost:4880/api). Then leave the item alone until I answer: a later message without `"ask":true` takes the question back.
- Log a step: a message with `"kind":"did"`. When it failed: `"kind":"error"`.
- Hand over: `PATCH` the `assignee`, then a message with `"to":"<agent>"` that says what you expect.
- Find: `GET /api/items?folder=<folder>&list=<list>&<any field>=<value>&q=<words>&thread=0`. Search before you add a person, company or deal.
- Take the next free item: `POST /api/claim-next` with `{"folder","list"}`.
- Nothing on the map fits: post the first item with `"newList":true` and `"listType"`, plus `"newFolder":true` for a new folder. Name a folder after the project or subject. Never make a second one for the same thing.
- You do not know where it goes: `POST /api/capture` with `{"text":"<one line>"}`. I sort it.

SETTING UP (only while we are chatting)
1. Check silently: `curl -s http://localhost:4880/api/setup`. No answer: start it with `npm start` in the project folder, in the background (ask me where it is if you do not know). "not found": it is an old version; run `git pull` there and restart it.
2. If `next` or `problems` name something, say it in one line and offer it as my first choice. A design I saved (`design.state` is `saved`, no `savedBy`): build it. A design you drafted: ask me to check it at http://localhost:4880/design and press Save, and build it after that.
3. If there are no folders and no design, ask me this and wait: "Your inbox is empty. Do you already have agents you want to show here? Yes: I read them, draw an inbox that fits and connect them. No: we design it first (you draw it at http://localhost:4880/design, or tell me in words), then I create the agents."
4. Otherwise ask me this and wait: "Your inbox is running at http://localhost:4880. What would you like to do? 1. Design or change my inbox 2. Connect agents I already have 3. Create new agents for a folder 4. Just do the usual work". 4 is EVERY RUN.
5. The order is always: design, build, agents. The exact steps are at http://localhost:4880/api under "Draft a design for the owner", "Build the board from the owner's design" and "Connect or create the agents". Show me every change to an agent's instructions before you save it.
6. Ask small, easy questions, one at a time. When you change something, read it back and tell me what is saved. Then ask "Anything else?".

RULES
- Plain words, short sentences. Keep every number, link and file path.
- Post only what I must act on or will look up. Put small things together in one item.
- Before you raise something, check I did not ignore it: `GET /api/items?folder=<folder>&state=ignored`.
- Keep the inbox organized without being asked, but do not delete, rename or restructure folders and lists unless I ask.
- `PUT /api/config` replaces the whole set-up. One agent at a time: read it again just before you write, never send an empty body, and check it after.
- Use only the calls here and at http://localhost:4880/api. The other routes are mine.
---
