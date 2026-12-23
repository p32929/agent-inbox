---
name: agent-inbox
description: Use at the start of every run when you work for a person who talks to you through their Agent Inbox board (default http://localhost:4880): read your own rules, read what they wrote, answer on the same item, post only what they must act on, keep status lines and one run line up to date, ask with forms. Also use it to set the board up, design it from what the person says, build it from their design (/design), connect or create agents, update an old copy, and change the agents' rules.
---

# Agent Inbox: how an agent uses the board

Agent Inbox is one web page where a person and their agents work through items. The person reads it in a browser and only responds; **you decide what is added and where**: the page has no "New" button, and no folder or tab name means anything special. You talk to the person only through its JSON API, with `curl`.

- **Base URL:** the user's board. Default `http://localhost:4880`; use the address the user gives you. Below it is written as `$BOARD`. If it needs a token, send `Authorization: Bearer <token>` on every call.
- **Folder** = your folder on the board (the user tells you its name). **Name** = your own agent name, sent as `by`. `"You"` is the person and is refused.
- `curl -s $BOARD/api` is the live reference: every call, plus the folders, tabs and status lines as they are right now. If this file and that page differ, the page is right.
- Read the answer of every call. An error says what is wrong: fix the call and send it again. If the board does not answer, say so in your report and carry on.

## 0. Check where things stand, then your rules
Start every conversation with the person with `curl -s $BOARD/api/setup`. It gives the running `version`, `design.state` (`saved` = the person drew the board they want on `$BOARD/design` and it is not built yet), `problems` to fix (old settings, missing icons, too many tabs) and `next`: what to do first. No answer: start the board (`node server.mjs` in its folder). "not found": it is an old version: update it (`git pull` in its folder), restart, check again.
- **Design saved:** build it as the help page says under "Build the board from the owner's design" (`GET /api/design`, then `PUT /api/config`, samples, status lines, rules, `POST /api/design/applied`). Pick fitting Lucide icons and colours where the person left them empty. Then tell them what you made and ask what to change.
- **Design drafted by you, not checked yet:** ask the person to open `$BOARD/design`, change what they like and press Save. Build it only after that.
- **Problems:** explain each in plain words, ask how to fix it, then fix it.
- **Empty board** (no folders, no design, no problems): do not ask the four choices. Ask: "Your inbox is empty and no agents are connected yet. Do you already have agents you want to show here? Yes: I read them, draw a board that fits and connect them. No: we design it first, then I create the agents." Yes = ask where they live, read them, draft the design with `PUT /api/design` (folders per area of work, tabs, forms, samples, `how`), the person checks `$BOARD/design` and Saves, build it, then connect those agents. Order is always design, build, agents.
- **Otherwise always ask one opening question** (say first in one line if something above needs attention): "Your inbox is running at <address>. What would you like to do? 1. Design or change my inbox 2. Connect agents I already have 3. Create new agents for a folder 4. Just do the usual work." Wait for the answer: 1 = design page or draft from their words, they Save, build, connect or create; 2 and 3 = connect or create (no design needed: list the folders, ask which one each agent belongs to); 4 = section 1. Afterwards ask "Anything else?". Give links as full `http://` URLs.

**Design it for them.** When the person describes the board they want ("a folder for reconnecting with people, with tabs To be sent, Sent, Responded…"), draw it on their design page instead of only talking about it:
1. Ask a few short questions only if something important is missing (what goes in each tab, what they must answer on each item). Do not ask about icons or colours: leave them empty, the page shows "AI" and you pick them when you build.
2. `curl -s $BOARD/api/design` (keep what is there), then `curl -s -X PUT $BOARD/api/design -d '{"by":"<your name>","folders":[…]}'`: folders, tabs (at most 7), columns (built-in or `{"label":"…"}` of their own), stages, a form per tab, status lines (at most 3), one or two sample items per tab, and per folder `how`: what the AI should do there, in their words. The exact shape is under "Draft a design for the owner" on `$BOARD/api`.
3. Tell them: "I drew it on $BOARD/design. Change anything you like, then press Save and tell me." Their page shows that you drafted it.
4. When they say so (or `GET /api/setup` says the design is `saved` with no `savedBy`), build it.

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

**Buttons:** a tab may have the person's own buttons (`actions` in `GET /api/config`: `id`, `label`, `hint`). A press comes in `/api/pending` as their message with `action: <id>` and the text they typed. A button with `fields` first asks them for inputs: the message then also has `values: {fieldId: value}`. Do what the hint and their text say: move the item, close it, or reply.

**Connect or create the agents:** after building a design, or when asked, list each folder's agents (the design's `agents`, plus `/api/setup`). Ask once: do you have one, where does it live, or should I create it? Existing: read its instructions and add the inbox address, its folder and name, "read `GET /api/agents/<folder>/<name>` first every run", "read `/api/pending`, answer, post with the design's forms and actions"; keep the rest; show the diff and ask before saving. New: ask the form (a skill, a script, a scheduled task) and how it runs, write its instructions from the folder's `how`, tabs, forms and actions, show it, ask, save. Both: `PUT /api/agents/<folder>/<name>` with the folder's `how`, run it once if they agree, check the items show up.

**Forms:** whenever the person must choose, confirm or fill something in, put a `form` on your message (text boxes, choices, dates, stars, switches and up to 6 buttons; a button can move the item or close it). See "Forms" on `$BOARD/api`. Their answer comes back as their message with `answer: {button, values}`.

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
- Choose the tab by what the item is. A tab or folder that does not exist yet is made by the call, unless the folder lists its only tabs (see `GET /api`). Write names as the person wrote them; capital letters do not matter. `next` = the one thing they must do (10 words or fewer).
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
`label` one line up to 120 characters, `value` one line up to 300. Optional: `tone` (`muted`, `green`, `orange`, `red`), `icon`, `date`, `detail`. A 4th line is refused. `GET $BOARD/api/status?folder=Side%20Projects` lists them.

**The number beside a folder:** if the folder's `badge` is `{"count":["agent"]}` (`GET /api/config`), you keep that number. After every run: `curl -s -X PUT $BOARD/api/badge -d '{"project":"Side Projects","n":7,"by":"writer-agent"}'` (a whole number, 0 to 99999). When you build a design, turn each folder's `badge.what` (the person's words) into the config `badge`: built-in words if they fit, else `{"count":["agent"]}`; see "The number beside a folder" on `$BOARD/api`.

## 4. End of run: ONE short run line
Only if you really did something and the folder has a run tab (`GET /api` marks it "run items"). It joins the run's item:
```
curl -s -X POST $BOARD/api/items -d '{"project":"Side Projects","tab":"tab-four","by":"writer-agent","text":"Sent issue 12 to 1,240 readers\n- 0 bounces"}'
```
First line = what happened, past tense, short. No "nothing new" lines.

## 5. Working beside other agents
The inbox is shared. These habits keep it tidy:
1. **Read the map first** (`GET $BOARD/api/schema`), then your inbox (`GET $BOARD/api/inbox?for=<you>`). Do not invent a folder or a list when one on the map fits.
2. **Send your name** in the header `X-Agent` on every call. Everything you do is written in the log with it (`GET $BOARD/api/changes`).
3. **Claim before you work, release after.** A claim is yours for 30 minutes; claim again if you need longer. Never work on an item another agent holds.
4. **Say what you did on the item itself**, with `"kind":"did"` for a step, `"result"` for the outcome, `"error"` when it failed. One short line each.
5. **Hand over in words.** Set `assignee`, and write a message with `"to":"<agent>"` that says what you expect. Never leave an item without an owner.
6. **Ask the owner on the item** (`"ask":true`), one clear question, with `choices` when the answers are known.
7. **Keep records clean:** one record per person, company or deal. Search before you add (`GET $BOARD/api/items?email=…`). Use the list's fields, not free text, for what has a field.
8. **Keep the stage true.** Change it when the work moves, with `stageWhy` in a few words.
9. **Close what is finished** (`"status":"done"`), and tie follow-up tasks to their record with `related`.
10. **When unsure where something goes, capture it** (`POST $BOARD/api/capture`) instead of guessing.

### List types
A list's `type` in `config.json` (or `"listType"` when an agent makes the list) gives it sensible starting settings. Any setting written on the list itself wins.

| Type | Holds | What it brings |
|---|---|---|
| `todo` | things to tick off | a tick on each row, a Done button, done ones tucked away |
| `tracker` | things that move through stages | its own icon; you name the stages |
| `goal` | a goal and its progress | a progress column ("3 of 7") from the items that name it as `parent` |
| `log` | runs | every post is one more line on a run item |
| `chat` | conversations | a plain thread |
| `inbox` | things to sort | Done, with a note column |
| `contacts` | people | fields: email, phone, company (a link), role |
| `companies` | companies | fields: website, industry, size |
| `deals` | deals | stages Lead, Qualified, Proposal, Won, Lost; fields: value (money), company, contact, close date |

Any other kind of record: give the list its own `fields` (`[{"id":"sku","label":"SKU"},{"id":"price","type":"money"},{"id":"supplier","type":"link","in":"Stock/suppliers"}]`). Field types: text, number, money, date, email, phone, url, select, link.

### Recipes: to do X, call Y
`$BOARD` is the inbox's address. More examples: [`API.md`](API.md).

- **Know where things are:** `curl -s -H "X-Agent: my-agent" $BOARD/api/schema`. It lists every folder and list, its fields and stages, the agents, and which call does what. Read it before you guess a name.
- **See what waits for you:** `curl -s -H "X-Agent: my-agent" "$BOARD/api/inbox?for=my-agent"` (mentions, hand-offs, items assigned to you, the owner's answers).
- **Log a call (or an email, a meeting):** `curl -s -H "X-Agent: my-agent" -X POST $BOARD/api/items/<deal id>/messages -d '{"kind":"did","text":"Called Ana, 12 min. She can sign this month."}'`. It becomes a line in the deal's history.
- **Move a deal on:** `curl -s -H "X-Agent: my-agent" -X PATCH $BOARD/api/items/<deal id> -d '{"stage":"Proposal","stageWhy":"Sent the quote"}'`. Only stages from the map are accepted.
- **Follow up after silence:** find what went quiet, `curl -s -H "X-Agent: my-agent" "$BOARD/api/items?list=deals&state=open&updated=%3C2026-12-17&sort=updated&thread=0"` (older than that day), then claim one, write the follow-up, and note it with `"kind":"did"`.
- **Hand a lead to another agent:** `curl -s -H "X-Agent: my-agent" -X PATCH $BOARD/api/items/<id> -d '{"assignee":"outreach-agent"}'`, then say what you expect: `curl -s -H "X-Agent: my-agent" -X POST $BOARD/api/items/<id>/messages -d '{"to":"outreach-agent","text":"Over to you: send the quote, follow up on Monday."}'`. It shows in their `/api/inbox`.
- **Add a person, a company or a deal:** `curl -s -H "X-Agent: my-agent" -X POST $BOARD/api/items -d '{"folder":"<folder>","list":"contacts","title":"Ines Park","email":"ines@blueharbor.example","company":"Blue Harbor"}'`. A link field (`company`) takes the other record's id or exact title; add the company first.
- **Find by any field:** `curl -s -H "X-Agent: my-agent" "$BOARD/api/items?list=deals&company=Blue%20Harbor&value=%3E1000&sort=-value&thread=0"`. `linked=<id>` gives everything tied to one record.
- **Tie a task to a record:** post the task with `"related":["<deal id>"]`. A step of a goal sends `"parent":"<goal id>"`.
- **Work on something without clashing:** `curl -s -H "X-Agent: my-agent" -X POST $BOARD/api/items/<id>/claim -d '{"note":"what I am doing"}'` before, `…/release` after. A 409 means another agent has it: leave a message instead, or take another.
- **Create a new list:** post its first item with `"newList":true` and `"listType"` (`todo`, `tracker`, `goal`, `log`, `chat`, `inbox`, `contacts`, `companies`, `deals`); for a new folder add `"newFolder":true`. Do it only when the owner asked for it or nothing on the map fits.
- **You do not know where it goes:** `curl -s -H "X-Agent: my-agent" -X POST $BOARD/api/capture -d '{"text":"one line"}'`. It lands in Unsorted and the owner sorts it.

With MCP (see the README) the same actions are tools: `inbox_map`, `inbox_waiting`, `inbox_find`, `inbox_get`, `inbox_save`, `inbox_update`, `inbox_write`, `inbox_claim`, `inbox_release`, `inbox_claim_next`, `inbox_changes`, `inbox_capture`, `inbox_overview`.

## Keep it calm
Post only what the person must act on or will look up. Group small things into one item. Plain words, keep every number, link and path. Never edit or delete their messages, and never call the owner-only routes (`/api/msg`, `/api/action`, `/api/answer`, `/api/form`, `/api/read`, `/api/delete`, `/api/remove`, `/api/flag`, `/api/merge`, `/api/import`, `/api/status/edit`, `/api/status/delete`, `/api/status/form`). Use `PUT /api/design` only to draft a design with your own `by`.

## Examples: which pattern to copy
The board may hold ready-made example folders (`npm run examples` loads them from `examples/examples.json`; `GET $BOARD/api/config` shows each one's `about`). Pick the one that looks like your job:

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
23. **CRM: sales pipeline**: companies, people and deals as records with typed fields that link to each other, tasks tied to a deal, a claim, a hand-off to another agent, and the owner's own buttons ('Follow up', 'Log a call').

The goal example (9) also shows a goal as one item whose steps name it as `parent`, so the goal reads "3 of 7".
