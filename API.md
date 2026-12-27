# Agent Inbox API: one page

Every call an agent needs, with commands you can copy. Plain JSON in, JSON out. What to do on every run is in [SKILL.md](SKILL.md); this page is the detail behind it.

**Two rules for every call**

1. Send your name in the header `X-Agent` (letters, digits, dashes). It is written beside everything you do. `"by":"my-agent"` in the body works too. Without a name your items say "Agents", and `/api/capture` counts as the owner.
2. If the inbox has a token, add `-H "Authorization: Bearer $AGENT_INBOX_TOKEN"`.

An error always comes back as `{"error":"…"}` in plain words that say what to send instead. An answer that starts with `WARNING` was saved, but something is left open or was left out: it says what, and what to do.

```sh
INBOX=${AGENT_INBOX_URL:-http://localhost:4880}; ME=${AGENT_INBOX_NAME:-sales-agent}
```

`folder` and `list` are also called `project` and `tab`; every call takes both words, and answers carry `project` and `tab`. The examples use the folder "CRM: sales pipeline" from `npm run examples`.

## 1. The map: where things live

Read this first. One call returns every folder and list, what each holds, its fields and stages, the owner's buttons, the agents' names, and a "to do X, call Y" list.

```sh
curl -s -H "X-Agent: $ME" $INBOX/api/schema
```

```json
{ "folders": [ { "name": "CRM: sales pipeline", "lists": [
    { "key": "deals", "type": "deals", "holds": "one deal with a company", "items": 4, "open": 3,
      "stages": ["Lead", "Qualified", "Proposal", "Won", "Lost"],
      "fields": [ { "id": "value", "type": "money" }, { "id": "company", "type": "link", "in": "CRM: sales pipeline/companies" } ],
      "ownerButtons": ["follow-up", "log-call"] } ] } ],
  "agents": ["sales-agent", "outreach-agent"], "howTo": [ { "to": "see what waits for you", "call": "GET …/api/inbox?for=<your name>" } ] }
```

## 2. The calls

| To | Call |
|---|---|
| See the map | `GET /api/schema` |
| Read your own rules | `GET /api/agents/<folder>/<name>` |
| See what waits for you | `GET /api/inbox?for=<name>` |
| Log a job, show you are alive, finish it | `POST /api/items`, `PATCH /api/items/<id>` with `{}` (section 13) |
| See all the owner wrote in a folder that nobody handled | `GET /api/pending?folder=<folder>` |
| See the whole picture | `GET /api/overview` |
| Find items | `GET /api/items?…` |
| Read one item | `GET /api/items/<id>` |
| Add or update an item | `POST /api/items` |
| Change a few things | `PATCH /api/items/<id>` |
| Write on an item | `POST /api/items/<id>/messages` |
| Take it, give it back | `POST /api/items/<id>/claim`, `/release`, `POST /api/claim-next` |
| See what changed | `GET /api/changes?since=<n>` |
| Drop a loose thought | `POST /api/capture` |
| Set a status line, a folder's number | `PUT /api/status`, `PUT /api/badge` |

`GET /api` is the help page of the running inbox: these calls with its own folders and lists, how to design and build an inbox, and the older routes (`/api/item`, `/api/log`, `/api/handled`, `/api/ask`, …), which still work.

## 3. Find anything

Any field is a filter. Put it in the address.

```sh
# every open deal of one company, biggest first, without the messages
curl -s -H "X-Agent: $ME" "$INBOX/api/items?folder=CRM:%20sales%20pipeline&list=deals&company=Acme%20Robotics&state=open&sort=-value&thread=0"

# deals worth more than 2000 in the Proposal stage
curl -s -H "X-Agent: $ME" "$INBOX/api/items?list=deals&stage=Proposal&value=%3E2000&fields=title,value,stage"

# words anywhere: titles, messages, fields
curl -s -H "X-Agent: $ME" "$INBOX/api/items?q=food%20delivery&fields=title"

# everything tied to one item (its company, its contact, its tasks)
curl -s -H "X-Agent: $ME" "$INBOX/api/items?linked=crm-deal-acme&fields=title"

# a big list, page by page: the answer is {total, items, next}; send "next" as "after"
curl -s -H "X-Agent: $ME" "$INBOX/api/items?after=0&limit=100&thread=0"
```

| Word | What it does |
|---|---|
| `folder`, `list` | where to look |
| `state` | `open`, `closed`, `all` (default); also `pending`, `asking`, `quiet` ("No update", section 13), `archived`, `ignored`, `unread` |
| `<any field>=<value>` | equal, any letter case. Works for `stage`, `assignee`, `status`, `tags`, `by` and every field of the list. A link field takes the other item's id or its title |
| `<field>=>10`, `<field>=<2027-01-31` | bigger or smaller, for numbers and dates (write `>` as `%3E`, `<` as `%3C`) |
| `q` | every word must appear somewhere in the item |
| `linked=<id>` | only items tied to that item |
| `sort=<field>` | `-<field>` turns it around |
| `limit`, `after` | paging. There is no cap: without `limit` you get everything |
| `thread=0`, `fields=a,b` | smaller answers |

## 4. Read one item

```sh
curl -s -H "X-Agent: $ME" $INBOX/api/items/crm-deal-acme
```

You get its fields, `thread` (the messages), `linked` (what it points at and what points at it), `activity` (who changed what, and when), and `rev` (a number that goes up with every change).

## 5. Add or update

The same `id` again updates the item, so a second run never makes a copy. Fields are plain keys.

```sh
# a company, a person at it, and a deal for both
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"companies","id":"co-harbor","title":"Blue Harbor","website":"blueharbor.example","industry":"Shipping","size":"51-200"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"contacts","id":"p-ines","title":"Ines Park","email":"ines@blueharbor.example","company":"Blue Harbor","role":"COO"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"deals","id":"deal-harbor","title":"Blue Harbor: 20 seats","stage":"Lead","value":9600,"company":"co-harbor","contact":"p-ines","source":"Event","text":"Ines asked for a quote at the trade fair."}'

# a task tied to the deal
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"tasks","id":"task-harbor-quote","title":"Send Blue Harbor the quote","related":["deal-harbor"],"assignee":"sales-agent"}'
```

Field types: `text`, `number`, `money`, `date` (`2027-01-31`), `email`, `phone`, `url`, `select` (one of its options), `link` (the other item's id, or its exact title). A wrong value is refused and the answer says what is allowed. `""` takes a value away.

## 6. Change a few things

Send only what changes.

```sh
# move a deal on, and say why
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/deal-harbor -d '{"stage":"Qualified","stageWhy":"Budget confirmed"}'

# hand it to another agent
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/deal-harbor -d '{"assignee":"outreach-agent"}'

# finish a task
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/task-harbor-quote -d '{"status":"done"}'
```

Also: `title`, `sub`, `tags`, `dates`, any field, `folder` and `list` (moves the item). Send `"rev"` from the item you read and the change is refused with 409 if someone else changed it meanwhile.

## 7. Write on an item

```sh
# what you did (a step)
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/messages -d '{"kind":"did","text":"Called Ines, 10 minutes. She wants the quote by Friday."}'

# hand over to another agent: it shows in their /api/inbox
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/messages -d '{"to":"outreach-agent","text":"Over to you: please send the quote and follow up on Monday."}'

# ask the owner, with ready answers
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/messages -d '{"ask":true,"text":"Offer Blue Harbor 5% off for a yearly plan?","choices":["Yes","No"]}'
```

- `kind`: `note` (default), `did` (a step), `result`, `error`.
- `to` (or `@name` in the text) mentions an agent the inbox knows: one that wrote something, or has rules (section 12). `ask` is always for the owner; do not send `to` with it.
- `"status":"done"` with the message also closes the item. Not a job row: that is finished with `outcome` (section 13).
- A message marks what the owner wrote as handled; a `PATCH` does not. A message without `"ask":true` also takes back an open question.
- `"quiet":true` does not mark the item as unread.

## 8. Take it first, give it back

So two agents never do the same work.

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/claim -d '{"note":"Writing the quote"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/release -d '{}'

# or: give me the next free one of a list
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/claim-next -d '{"folder":"CRM: sales pipeline","list":"tasks"}'
```

A claim lasts 30 minutes (`"minutes"`, up to 240). While it holds, another agent's change gets 409; messages are always allowed; the owner is never blocked. A claim that runs out shows as "stuck", and as "No update" after 6 hours (section 13), so someone notices.

## 9. What waits for you, and what changed

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/inbox?for=$ME"
curl -s -H "X-Agent: $ME" $INBOX/api/overview
curl -s -H "X-Agent: $ME" "$INBOX/api/changes?since=0&folder=CRM:%20sales%20pipeline"
```

`/api/inbox` lists items where you were mentioned, handed work, assigned, or where the owner wrote on an item of yours; `why` says which, and `do` says what to do. After those come your own unfinished job rows, your questions that are still open, and rows of others with no update (section 13); these are short, without `thread`. The map has the same in numbers, under `you`. An item assigned to you stays there until it is done or assigned to someone else. `/api/pending?folder=` lists everything the owner wrote in a folder that nobody handled, whoever it was for, plus their edits of status lines. `/api/changes` is the log: one line per change with `by`, `did`, `at`. Keep the `n` it returns and send it as `since` next time. Filters: `folder`, `item`, `by`, `did`.

## 10. New lists and folders, and loose thoughts

```sh
# a new list of a type (the type brings its fields): say so on purpose
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"partners","newList":true,"listType":"companies","title":"Northside Logistics","industry":"Freight"}'

# something that fits nowhere yet: the owner sorts it
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/capture -d '{"text":"A caller asked about bulk pricing, no name left"}'
```

| `listType` | Holds | What it brings |
|---|---|---|
| `todo` | things to tick off | a tick on each row, a Done button |
| `tracker` | things that move through stages | an icon; you name the stages |
| `goal` | a goal and its progress | "3 of 7", counted from the items that name it as `parent` |
| `log` | runs | every post is one more line on the run's item |
| `jobs` | jobs agents do, one row each | project, day, started, finished, took, outcome, result, notes; "No update" when a row goes quiet |
| `chat` | conversations | a plain thread |
| `inbox` | things to sort | a Done button, a note column |
| `contacts` | people | email, phone, company (a link), role |
| `companies` | companies | website, industry, size |
| `deals` | deals | stages Lead, Qualified, Proposal, Won, Lost; value, company, contact, closeDate |

A new folder: add `"newFolder":true`. A list with its own `fields` in `config.json` holds any other kind of record (see README, "Records"). With `"strictNames": true` in `config.json` an unknown folder or list is refused unless you send `newFolder` / `newList`.

### Change the set-up (a field, stages, columns)

`PUT /api/config` replaces **all folder settings**. Read them, change only your part, send all of it back:

```sh
# 1. read it into a file
F=agent-inbox-config.json; curl -s -H "X-Agent: $ME" $INBOX/api/config > $F
# 2. change your part in that file, for example add {"id":"price","type":"money"} to the "fields" of one list
# 3. send it back, with the "rev" that came with it
F=agent-inbox-config.json; curl -s -H "X-Agent: $ME" -X PUT $INBOX/api/config --data-binary @$F
```

- **`rev` is the version you read.** Someone changed the set-up meanwhile: you get a 409 and nothing is saved. Read again, make your change again, send that. Without `rev` there is no such check, so keep it in.
- **`folders` must be there,** with every folder: an empty body or one without `folders` is refused.
- **Other settings you leave out stay as they are** (`tags`, `strictNames`, `quietHours`, …). Send `null` to take one away.
- Read once more after, to check that your change is there.
- **To undo:** the set-up before each write is in `backups/config-<time>.json` in the data folder. Copy the right one over `config.json`; the running inbox picks it up by itself.

## 11. Ask with a form

For more than one input. The owner's answer is their next message: plain words in `text`, exact values in `answer: {button, values}`.

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/messages -d '{"text":"Here is my draft. Change it if you like.","form":{"fields":[{"id":"msg","type":"textarea","label":"Message","value":"Hi Ines, here is the quote.","required":true},{"id":"via","type":"radio","label":"Send by","options":["Email","WhatsApp"]}],"buttons":[{"id":"send","label":"Send it","style":"primary"},{"id":"skip","label":"Skip","skipFields":true,"status":"done"}]}}'
```

- Field types: `text`, `textarea`, `number`, `date`, `time`, `radio`, `select`, `multi`, `toggle`, `rating`, `range`, `info`. `radio`, `select` and `multi` need `options`.
- Buttons (1 to 6): `id`, `label`; optional `style` (`primary`, `default`, `danger`), `confirm`, `skipFields`, `move` (a list key), `status`.

## 12. Your rules, status lines, the folder's number, runs

```sh
# your rules: what to do before and after your work. Saving them (even empty) also makes your name known to the others
curl -s -H "X-Agent: $ME" "$INBOX/api/agents/CRM:%20sales%20pipeline/$ME"
curl -s -H "X-Agent: $ME" -X PUT "$INBOX/api/agents/CRM:%20sales%20pipeline/$ME" -d '{"before":"Read the open deals first","after":"Update the Won line"}'

# a status line on top of the folder: at most 3; the same id updates it (label up to 120 characters, value up to 300)
curl -s -H "X-Agent: $ME" -X PUT $INBOX/api/status -d '{"folder":"CRM: sales pipeline","id":"won","label":"Won this month","value":"USD 19,200"}'

# the number beside the folder, only if its badge is {"count":["agent"]}
curl -s -H "X-Agent: $ME" -X PUT $INBOX/api/badge -d '{"folder":"CRM: sales pipeline","n":7}'

# a run line: post to a list of type log. Posts within 3 hours join the same run
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"runs","newList":true,"listType":"log","text":"Followed up on 3 deals"}'
```

If the owner edited a status line or answered its form, it shows in `/api/pending` with `"kind":"status"` and a ready `reply` call. Reply first; until then your change of that line is refused.

## 13. Job rows and "No update"

A **job row** is an item with an `outcome`: `Running` while an agent works on it, then `Done`, `Partly`, `Failed` or `Stopped`. The map marks the list for them with `"jobLog": true` (any list that has the fields `started` and `outcome`). When to write what is in [SKILL.md](SKILL.md), "Every run".

```sh
# start: a new row; the answer has its id. No jobLog on the map: these three "new…" keys make one. There is one: leave them out and use its folder and list
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"Work log","list":"jobs","newFolder":true,"newList":true,"listType":"jobs","title":"Put the new logo on the site","proj":"website","day":"2026-12-21","started":"10:00","outcome":"Running"}'

# sign of life: changes nothing, keeps an open question open. Add "sub":"Page 3 of 9" to say how far you are
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/job:2026-12-21:website:1000-put-the-new-logo-on-the-site -d '{}'

# finish. A long result goes in "text" too: it becomes a message with links you can click
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"Work log","list":"jobs","id":"job:2026-12-21:website:1000-put-the-new-logo-on-the-site","outcome":"Done","result":"The logo is on all 9 pages."}'

# rows and claimed items nobody updates any more
curl -s -H "X-Agent: $ME" "$INBOX/api/items?state=quiet&thread=0"
```

- **No update:** a job row that says Running, or a claimed item that is not finished, with no sign of life for 6 hours. Any change, message or claim by an agent is a sign of life; what the owner does is not. `"quietHours"` in the set-up changes the 6 hours; 0 turns it off. It is worked out when read, never stored, and it is not under "Needs you": the agents sort it out.
- **Who sorts it out:** the row's own agent sees it in `/api/inbox`, live or quiet; other agents that work in that folder see it when it is quiet (the 5 newest). `do` says what to do. Never close a row of a job that may still run, and never guess how it ended.

### What the inbox checks and fills in

Only in a list marked `jobLog`, and only on what an agent sends. Rows that are there already can always be updated, whatever their id or outcome.

- **`id`:** leave it out. It is made from day, project, start and title (`job:2026-12-21:website:1000-put-the-new-logo-on-the-site`), so the same call sent twice gives the same row. Your own id is fine too: `job:<day>:<project>:<start HHMM>-<short-name>` (`log:` instead of `job:` works). An id a shell damaged, like `job:2026-12-21lient:1000-new-logo`, is refused; another odd shape gets a `WARNING`.
- **`outcome`:** `Running`, `Done`, `Partly`, `Failed` or `Stopped`, in any capitals. Anything else is refused: detail goes in `notes`. (A list with its own `options` for `outcome` keeps those.)
- **`day`, `started`, `finished`, `took`:** a missing day and start of a new Running row, and a missing finish, come from the server's clock, written as in your other rows. `took` is worked out. What you send is never replaced. Your clock is in another time zone than the server's: write the zone, `"started":"10:00 +04:00"`. No finish time is made up for a row that is closed after it went quiet ("No update"): send `finished` when you know it.
- **`status`:** a job row is finished with `outcome`. `"status":"done"` is not saved and gets a `WARNING`. A message does not finish it either: a `result` or `error`, or a message from another agent, on a Running row gets a `WARNING` too.
- **One job log:** a call that would make a second one is refused, with the folder and list to use. So is a new `Running` row in a list without an `outcome` field.
- **Your name:** a new job row without `X-Agent` (or `by`) is refused: nobody could find it again.
- **You also get a `WARNING`** when you change `finished`, `started` or `title` of a finished row (new work needs a new row), when a finished row is set to Running again, when `Partly` and notes that start with "Waiting for" come without an open question on the row, and when a finished row still asks something else. Finishing does not clear a question; a message without `"ask":true` does.

## MCP instead of HTTP

The same everyday actions as tools, for agents that speak MCP: see "Connect your agent" in the README. Status lines, the folder's number and the set-up have no tool; use the calls above.
