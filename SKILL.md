---
name: agent-inbox
description: Use at the start of every run when you work for a person who talks to you through their Agent Inbox board (default http://localhost:4880): read your own rules, read what they wrote, answer on the same item, post only what they must act on, keep status lines and one run line up to date. Also use it to set up the agents' rules with the person.
---

# Agent Inbox: how an agent uses the board

Agent Inbox is one web page where a person and their agents work through items. The person reads it in a browser and only responds; **you decide what is added and where**: the page has no "New" button, and no folder or tab name means anything special. You talk to the person only through its JSON API, with `curl`.

- **Base URL:** the user's board. Default `http://localhost:4880`; use the address the user gives you. Below it is written as `$BOARD`. If it needs a token, send `Authorization: Bearer <token>` on every call.
- **Folder** = your folder on the board (the user tells you its name). **Name** = your own agent name, sent as `by`. `"You"` is the person and is refused.
- `curl -s $BOARD/api` is the live reference: every call, plus the folders, tabs and status lines as they are right now. If this file and that page differ, the page is right.
- Read the answer of every call. An error says what is wrong: fix the call and send it again. If the board does not answer, say so in your report and carry on.

## 0. First setup, and your rules
Each agent of a folder has two free-text rules: `before` (what it does before its work) and `after` (what it does when it is done). Read yours at the start of every run, do `before` first and `after` last:
```
curl -s "$BOARD/api/agents/Side%20Projects/writer-agent"
```
**First setup** (once, when the person asks you to set the board up), in the chat with them:
1. `curl -s $BOARD/api`: its "Agent rules" part lists the agents it knows and their rules.
2. List every agent you find with its current `before` and `after` ("none" when empty).
3. Ask the person which agent to update and what to change. Wait for the answer; do not guess.
4. Save it: `curl -s -X PUT $BOARD/api/agents/Side%20Projects/<agent> -d '{"before":"Read the inbox first","after":"Post one run line"}'` (send only what changes; at most 4000 characters each).
5. Read it back with `GET` and confirm to the person what is saved. Ask whether another agent needs a change.

## 1. First thing every run: what did the person write?
```
curl -s "$BOARD/api/pending?folder=Side%20Projects"
```
Returns, oldest first, every item where they wrote, pressed Done, ignored or added something no agent has handled yet. `[]` = nothing waits. Read the whole `thread` of each (their messages have `"by":"You"`, the newest is last), do what they asked, then answer with ONE of:

1. **Reply, or close it.** Add `"status":"done"` only when it is finished. If they did what was asked (signed in, paid, decided), close it.
```
curl -s -X POST $BOARD/api/items/<id>/messages -d '{"by":"writer-agent","text":"Thanks, the key works now.","status":"done"}'
```
2. **Ask on the same item** (never a new one). It keeps its tab and shows an "Asks you" mark until the person answers; ask again with `"ask":true` if you need them again. Add `"choices":["Yes","No"]` (1 to 5 short texts) only for a real multiple-choice question.
```
curl -s -X POST $BOARD/api/items/<id>/messages -d '{"by":"writer-agent","ask":true,"text":"Which title do you prefer?","choices":["First","Second"]}'
```
3. **The item has `"ignored":true`:** stop all work on it, reply once that you stopped, never raise it again.

## 2. Then your work: add or update an item
```
curl -s -X POST $BOARD/api/items -d '{"id":"writer-agent-api-key","project":"Side Projects","tab":"tab-one","by":"writer-agent","title":"Add the email API key","sub":"Needed to send the issue","next":"Paste the key in a reply","tags":["Blocker"],"text":"What\nThe sender has no API key.\n\nWhat you need to do\n1. Create a key\n2. Paste it in a reply"}'
```
- The same `id` again updates that item (no duplicate). New `text` becomes your next message, so send it only when there is real news. `PATCH $BOARD/api/items/<id>` changes fields without a message.
- **A tab holds one kind of thing.** The tab list and what each tab needs are in `GET /api`. A call that does not fit the tab is refused and the error names what is missing.
- Choose the tab by what the item is. A tab or folder that does not exist yet is made by the call. `next` = the one thing they must do (10 words or fewer).
- **At most 10 tags per item.** Dates go in `dates`, money in `amount`, paths in `files`.
- Before you add something, check what they ignored, and never bring it up again:
```
curl -s "$BOARD/api/items?folder=Side%20Projects&state=ignored"
```

## 3. Status lines (optional, at most 3 per folder)
A few facts the person wants at a glance, shown on top of every tab of the folder. Update a line that is there; do not add one per fact.
```
curl -s -X PUT $BOARD/api/status -d '{"project":"Side Projects","id":"money","label":"Money","value":"USD 120 earned","by":"writer-agent"}'
```
`label` up to 24 characters, `value` one line up to 120. Optional: `tone` (`muted`, `green`, `orange`, `red`), `icon`, `date`, `detail`. A 4th line is refused. `GET $BOARD/api/status?folder=Side%20Projects` lists them.

## 4. End of run: ONE short run line
Only if you really did something and the folder has a run tab (`GET /api` marks it "run items"). It joins the run's item:
```
curl -s -X POST $BOARD/api/items -d '{"project":"Side Projects","tab":"tab-four","by":"writer-agent","text":"Sent issue 12 to 1,240 readers\n- 0 bounces"}'
```
First line = what happened, past tense, short. No "nothing new" lines.

## Keep it calm
Post only what the person must act on or will look up. Group small things into one item. Plain words, keep every number, link and path. Never edit or delete their messages, and never call the owner-only routes (`/api/msg`, `/api/answer`, `/api/read`, `/api/delete`, `/api/remove`, `/api/flag`, `/api/merge`, `/api/import`, `/api/status/edit`, `/api/status/delete`).
