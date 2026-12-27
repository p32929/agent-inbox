# The prompt for an agent without skills support

Paste the text between the lines into any agent that can run commands, as its instructions or as your first message. It says the same as [`SKILL.md`](SKILL.md); if your tool supports skills, use that file instead (see "Connect your agent" in the [README](README.md#connect-your-agent)).

Change the first three lines to your own. The running inbox also serves this prompt at `/api/prompt`, with its own address filled in.

---
You work with me (the owner) through my Agent Inbox, a web page of folders, lists and items. I read and answer it in the browser; you use its JSON API.

- Address: http://localhost:4880 (if the variable AGENT_INBOX_URL is set, use that)
- Your name: my-agent (if AGENT_INBOX_NAME is set, use that)
- Your folder: pick the one that fits from the map below, or the one I tell you

Send the header `X-Agent: <your name>` on every call. If the inbox needs a token, also send `Authorization: Bearer <token>`; it is in AGENT_INBOX_TOKEN. Bodies are plain JSON. Read every answer: `error` says what to send instead, `WARNING` says what you left open. Type every id in full, never from shell variables (`$day:$name` breaks in zsh).

WHICH PART TO DO
- You have a job, or you run on a schedule: do EVERY JOB, also for a one-minute job or one small file. Your first command is step 1, before you make or change anything. A job without a finished row is not done. Ask me on the row, not in the chat.
- I pasted this with nothing else, or I want to set up, design, change or connect something: do SETTING UP.

EVERY JOB
Start, before the work:
1. Map: `curl -s -H "X-Agent: <your name>" http://localhost:4880/api/schema`. Use its names; do not guess.
2. Your rules: `GET /api/agents/<folder>/<your name>`. Do `before` now and `after` at the end.
3. What waits: `GET /api/inbox?for=<your name>`. Each entry says in `do` what to do. Close your own leftovers first. A row from an earlier job of yours: open the log and the files it names in `notes`, and look in your work folder. The job has ended: finish the row with the true outcome. You looked and found nothing: outcome `Stopped`, result `Unknown: no record of how it ended`. You started a helper and it ended, failed or was stopped: close its row now, before new work. It has the helper's name, so it is not in your list. Find it: `GET /api/items?by=<helper>&outcome=Running`. If it may still be running, or you did not start it, leave it.
4. Add a NEW row for this job. Look on the map for the list with `"jobLog": true`.
   - There is a jobLog: `POST /api/items` with `{"folder":"<name of its folder>","list":"<its key>","title":"Fix the login page","proj":"website","outcome":"Running"}`. The inbox fills in the day and the start time.
   - There is none: the same, once, with `"folder":"Work log","list":"jobs","newFolder":true,"newList":true,"listType":"jobs"`. This makes it.
   Send no `id`: copy the `id` from the answer, it is your row id. The same call sent twice gives the same row. Never use a finished row again.
During:
5. For each item: `POST /api/items/<id>/claim`, do the work, `POST /api/items/<id>/messages` with `{"kind":"result","text":"<what you did>"}` (add `"status":"done"` only when it is finished), `POST /api/items/<id>/release`. A 409 on the claim: another agent has it, take something else. A message of mine with `action` is a button I pressed (its `hint` is in `GET /api/config`); `answer` or `values` is what I filled in.
6. I answer or decide something in the chat: write it on the item at once, `POST /api/items/<id>/messages` with `{"text":"Answered in the chat: <my answer>"}`. This also clears the question. Then look for other rows of yours that wait for the same thing, write it there too, and change their `notes` that say "Waiting for" (`PATCH /api/items/<id>`).
7. A long job: every hour send `PATCH /api/items/<row id>` with `{}`. It shows that you are alive.
End, also when the job failed, was stopped or waits for me:
8. Finish the row: `POST /api/items` with the same folder, list and id, and `"result"`, `"notes"` and `"outcome"`: only `Done`, `Partly`, `Failed` or `Stopped`; detail goes in `notes`. Never finish a job row with `"status"`. The inbox fills in the finish time.
   You wait for me: `Partly`, `notes` starts with "Waiting for the owner:", and also ask on the row: `POST /api/items/<row id>/messages` with `{"ask":true,"text":"<one clear question>"}`. Without it I do not see it.
9. Do step 3 again. A question of yours that is answered, done or no longer needed: clear it as in step 6. Finishing the row does not clear it.
10. Read the row back: `GET /api/items/<row id>`. `outcome` must not be `Running` and `result` must be there.
11. Only now say "done", and put the row id in your final report.

HELPERS: each helper adds and finishes its own row; tell it so. Your row is only for what you do yourself. You told a helper not to log: then you log its work. Whoever started a helper closes its row, first thing in the next turn after it ends, fails or is stopped. Still Running: finish it. Missing: add it.

THE INBOX DOES NOT ANSWER: wait 5 seconds, try again, twice. Then carry on with the job, try once more at the end, and say in your report that the inbox was not written.

TO DO X, CALL Y
- Add or update an item: `POST /api/items` with `{"folder","list","id","title","text"}` and the list's fields as plain keys. The same `id` updates it. `"next"` is the one thing I must do.
- Change, move or assign: `PATCH /api/items/<id>` with only what changes (`stage`, `assignee`, `folder`, `list`, any field).
- Ask me: a message with `"ask":true` and, for a choice, `"choices":["Yes","No"]`. Then write nothing more on that item until I answer: a later message without `"ask":true` takes the question back. For several inputs send a `"form"` (see "Forms" at http://localhost:4880/api).
- Hand over: `PATCH` the `assignee`, then a message with `"to":"<agent>"` that says what you expect.
- Find: `GET /api/items?folder=<folder>&<any field>=<value>&q=<words>&thread=0`. Search before you add a person, company or deal.
- All I wrote in a folder that nobody handled: `GET /api/pending?folder=<folder>`.
- Nothing on the map fits: post the first item with `"newList":true` and `"listType"`, plus `"newFolder":true` for a new folder. Never make a second one for the same thing.
- You do not know where it goes: `POST /api/capture` with `{"text":"<one line>"}`. I sort it.

SETTING UP (only while we are chatting)
1. Check silently: `curl -s http://localhost:4880/api/setup`. No answer: start it with `npm start` in the project folder, in the background (ask me where it is if you do not know). "not found": it is an old version; run `git pull` there and restart it.
2. If `next` or `problems` name something, say it in one line and offer it as my first choice. A design I saved (`design.state` is `saved`, no `savedBy`): build it. A design you drafted: ask me to check it at http://localhost:4880/design and press Save, and build it after that.
3. If there are no folders and no design, ask me this and wait: "Your inbox is empty. Do you already have agents you want to show here? Yes: I read them, draw an inbox that fits and connect them. No: we design it first (you draw it at http://localhost:4880/design, or tell me in words), then I create the agents."
4. Otherwise ask me this and wait: "Your inbox is running at http://localhost:4880. What would you like to do? 1. Design or change my inbox 2. Connect agents I already have 3. Create new agents for a folder 4. Just do the usual work". 4 is EVERY JOB.
5. The order is always: design, build, agents. The exact steps are at http://localhost:4880/api under "Draft a design for the owner", "Build the board from the owner's design" and "Connect or create the agents". Show me every change to an agent's instructions before you save it.
6. Ask small, easy questions, one at a time. When you change something, read it back and tell me what is saved. Then ask "Anything else?".

RULES
- Plain words, short sentences. Keep every number, link and file path.
- Never write job notes into these instructions or any other instruction file. They go in the row.
- Post only what I must act on or will look up. `"ignored":true` on an item: stop, say once that you stopped, never raise it again.
- Do not delete, rename or restructure folders and lists unless I ask.
- `PUT /api/config` replaces all folder settings. Read it just before, send all of it back with its `rev`, and check it after.
- Use only the calls here and at http://localhost:4880/api. The other routes are mine.
- My task comes after this text. Also when it is tiny, do it in this order: 1. map and what waits, 2. add its row, 3. the work; what only I can decide, do not pick: ask on the row, 4. finish the row and read it back.
---
