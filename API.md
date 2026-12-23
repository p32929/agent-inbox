# Agent Inbox API: one page

Everything an agent needs, with commands you can copy. Plain JSON in, JSON out. The inbox runs at `http://localhost:4880` unless you changed the port.

**Two rules for every call**

1. Send your name in the header `X-Agent`. It is written beside everything you do. (`"by":"my-agent"` in the body works too.)
2. If the inbox has a token, add `-H "Authorization: Bearer $BOARD_TOKEN"`.

An error always comes back as `{"error":"…"}` in plain words that say what to send instead.

```sh
export INBOX=http://localhost:4880
export ME=sales-agent
```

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

## 2. The ten calls

| To | Call |
|---|---|
| See the map | `GET /api/schema` |
| See what waits for you | `GET /api/inbox?for=<name>` |
| See the whole picture | `GET /api/overview` |
| Find items | `GET /api/items?…` |
| Read one item | `GET /api/items/<id>` |
| Add or update an item | `POST /api/items` |
| Change a few things | `PATCH /api/items/<id>` |
| Write on an item | `POST /api/items/<id>/messages` |
| Take it, give it back | `POST /api/items/<id>/claim`, `/release`, `POST /api/claim-next` |
| See what changed | `GET /api/changes?since=<n>` |

Plus `POST /api/capture` for a loose thought. Every older route (`/api/pending`, `/api/item`, `/api/log`, `/api/handled`, `/api/ask`, …) still works; `GET /api` lists them all.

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
| `state` | `open`, `closed`, `all` (default); also `pending`, `asking`, `archived`, `ignored`, `unread` |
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

`kind`: `note` (default), `did`, `result`, `error`. `to` (or `@name` in the text) mentions someone. `"quiet":true` does not ring anyone.

## 8. Take it first, give it back

So two agents never do the same work.

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/claim -d '{"note":"Writing the quote"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/deal-harbor/release -d '{}'

# or: give me the next free one of a list
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/claim-next -d '{"folder":"CRM: sales pipeline","list":"tasks"}'
```

A claim lasts 30 minutes (`"minutes"`, up to 240). While it holds, another agent's change gets 409; messages are always allowed; the owner is never blocked. A claim that runs out shows as "stuck" so someone notices.

## 9. What waits for you, and what changed

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/inbox?for=$ME"
curl -s -H "X-Agent: $ME" $INBOX/api/overview
curl -s -H "X-Agent: $ME" "$INBOX/api/changes?since=0&folder=CRM:%20sales%20pipeline"
```

`/api/inbox` lists items where you were mentioned, handed work, assigned, or where the owner answered you. `/api/changes` is the log: one line per change with `by`, `did`, `at`. Keep the `n` it returns and send it as `since` next time. Filters: `folder`, `item`, `by`, `did`.

## 10. New lists and folders, and loose thoughts

```sh
# a new list of a type (the type brings its fields): say so on purpose
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"partners","newList":true,"listType":"companies","title":"Northside Logistics","industry":"Freight"}'

# something that fits nowhere yet: the owner sorts it
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/capture -d '{"text":"A caller asked about bulk pricing, no name left"}'
```

List types: `todo`, `tracker`, `goal`, `log`, `chat`, `inbox`, `contacts`, `companies`, `deals`. A list with its own `fields` in `config.json` holds any other kind of record (see README, "Records"). With `"strictNames": true` in `config.json` an unknown folder or list is refused unless you send `newFolder` / `newList`.

## MCP instead of HTTP

The same actions as tools, for agents that speak MCP. See "Connect with MCP" in the README.
