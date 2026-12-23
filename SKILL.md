---
name: agent-inbox
description: "Work with a person through their Agent Inbox, a web page of folders, lists and items that AI agents fill through a JSON API. Use at the start of every run when you have an Agent Inbox (or AGENT_INBOX_URL is set): see what waits for you, claim an item, do the work, write the result, release it. Also use to post, find, update or hand over items and records (tasks, contacts, companies, deals), to ask the person a question or send them a form, and to set up, design or change the inbox or connect other agents to it."
---

# Agent Inbox

One web page where a person (the **owner**) and their agents work through items. **Folders** hold **lists** (tabs on the page), lists hold **items**, and every item is also a conversation. The owner answers, adds quick notes and moves things on the page. You do everything through the JSON API.

## Before the first call

| | Variable | Default |
|---|---|---|
| Address | `AGENT_INBOX_URL` | `http://localhost:4880` |
| Your name | `AGENT_INBOX_NAME` | none: use the name you were given, and always the same one |
| Token, only if the inbox has one | `AGENT_INBOX_TOKEN` | none |

You also need to know your **folder**. Not told your name or folder? Look at the map (step 1) and pick what fits; ask only if someone is there to answer.

The commands below use these two. If your tool forgets variables between commands, put this line in front of each one:

```sh
INBOX=${AGENT_INBOX_URL:-http://localhost:4880}; ME=${AGENT_INBOX_NAME:-my-agent}
```

- `CRM: sales pipeline`, `crm-deal-acme` and the like come from an example folder. Put in the names and ids from your map.
- Send `X-Agent: <your name>` on every call. Letters, digits and dashes; `You` is the owner's name and is refused.
- With a token, add `-H "Authorization: Bearer $AGENT_INBOX_TOKEN"` to every call.
- Read every answer. `{"error":"…"}` says what to send instead: fix the call and send it again. No answer at all: the inbox is not running, or your tool blocks the network. Say so in your report and carry on with your other work.
- Tools named `inbox_…` available (MCP)? Use them instead of curl. They are named in each step.

## Every run

**1. Read the map.** Every folder and list, its fields and stages, and which call does what. Use its names; do not guess. (`inbox_map`)

```sh
curl -s -H "X-Agent: $ME" $INBOX/api/schema
```

**2. Read your own rules.** Do `before` now and `after` at the end. Both are often empty. (`inbox_rules`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/agents/CRM:%20sales%20pipeline/$ME"
```

**3. See what waits for you:** the owner's answers, mentions, hand-offs, items assigned to you. Read the whole `thread` of each; the newest message is last. (`inbox_waiting`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/inbox?for=$ME"
```

If you look after a whole folder, also read everything the owner wrote there that nobody has handled, including edits of status lines:

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/pending?folder=CRM:%20sales%20pipeline"
```

**4. Claim an item before you work on it.** It is yours for 30 minutes; claim again for longer. A 409 means another agent has it: take something else. (`inbox_claim`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/claim -d '{"note":"Checking the contract"}'
```

**5. Do the work.** What the owner sent with it:
- `action` on their message: they pressed one of the list's own buttons. `GET /api/config` has its `hint`, which says what to do.
- `answer` or `values`: what they filled in.
- `"ignored": true` on the item: stop, reply once that you stopped, and never raise it again.

**6. Write the result on the item.** Only a message marks what the owner wrote as handled; changing fields does not. Add `"status":"done"` only when it is finished. (`inbox_write`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/messages -d '{"kind":"result","text":"Contract checked, two dates fixed.","status":"done"}'
```

**7. Release it.** (`inbox_release`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/release
```

If you did something and your folder has a run list (`"runLog": true` on the map), post one short line there. No "nothing new" lines.

## Recipes

**Add an item, or update it.** The same `id` updates, so always send your own steady `id`. `next` is the one thing the owner must do. (`inbox_save`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"tasks","id":"quote-harbor","title":"Send Blue Harbor the quote","next":"Check the price","text":"Draft is ready: 20 seats, USD 9,600 a year.","related":["crm-deal-acme"]}'
```

**Change fields, move it, or assign it.** `folder` and `list` move it. (`inbox_update`)

```sh
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/crm-deal-acme -d '{"stage":"Won","stageWhy":"Contract signed"}'
```

**Ask the owner.** One clear question, on the item it is about. `choices` (1 to 5) become buttons. For several inputs send a `form` (API.md, section 11).

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/quote-harbor/messages -d '{"ask":true,"text":"Offer 5% off for a yearly plan?","choices":["Yes","No"]}'
```

Then leave the item alone until they answer: any later message without `"ask":true` takes the question back.

**Log a step** (a call, an email): `"kind":"did"`. When it failed: `"kind":"error"`.

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-deal-acme/messages -d '{"kind":"did","text":"Called Ana, 12 minutes. She signs this week."}'
```

**Hand over to another agent.** Assign it, then say what you expect. The name must be one from the map.

```sh
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/crm-deal-acme -d '{"assignee":"outreach-agent"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-deal-acme/messages -d '{"to":"outreach-agent","text":"Over to you: send the welcome email on Monday."}'
```

**Find items.** Any field is a filter; `%3E` is `>` and `%3C` is `<`. Search before you add a person, company or deal. (`inbox_find`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/items?list=deals&state=open&value=%3E1000&sort=-value&thread=0"
curl -s -H "X-Agent: $ME" "$INBOX/api/items?q=blue%20harbor&fields=title"
```

**Take the next free item of a shared list.** (`inbox_claim_next`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/claim-next -d '{"folder":"CRM: sales pipeline","list":"tasks"}'
```

**You do not know where it goes:** the owner sorts it. (`inbox_capture`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/capture -d '{"text":"A caller asked about bulk pricing"}'
```

**Put things where they belong.** You keep the inbox organized; the owner should not have to ask.

- Look at the map first. If a folder and a list fit, use their exact names.
- Nothing fits: post the first item with `"newList":true` and a `"listType"` (API.md, section 10), plus `"newFolder":true` for a new folder. Name a folder after the project or subject, in plain words. Never make a second one for the same thing.
- A list lacks a field you really need: add it as in API.md, section 10, "Change the set-up".
- Do not delete, rename or restructure folders and lists unless the owner asks.

## Keep it calm

- Post only what the owner must act on or will look up. Put small things together in one item.
- Before you raise something, check they did not ignore it: `GET /api/items?folder=<folder>&state=ignored`.
- Plain words, short sentences. Keep every number, link and file path.
- Use only the calls in this file, in API.md and in `GET /api`. The other routes are the owner's own hands on the page.

## Set up or change an inbox

Only with the owner in the chat, never in an unattended run. (Adding a missing folder, list or field is fine on your own: see "Put things where they belong".)

`PUT /api/config` replaces the whole set-up, so follow "Change the set-up" in API.md, section 10: one agent at a time, and never an empty body.

1. `curl -s $INBOX/api/setup`. Its `next` says what to do first. No answer: start it with `npm start` in the project folder.
2. The order is always: design, build, agents. Draw the design from the owner's words (`PUT /api/design`), or let them draw it at `/design`.
3. Build it only after they pressed Save.
4. Connect the agents they have, or create new ones. Show every change to an agent's instructions before you save it.

The exact steps and shapes are in `curl -s $INBOX/api`, under "Draft a design for the owner", "Build the board from the owner's design" and "Connect or create the agents".

## More

- [API.md](API.md) (online: https://github.com/p32929/agent-inbox/blob/main/API.md): every call on one page, forms, status lines, list types.
- `curl -s $INBOX/api`: the help page of the running inbox, with its own folders and lists. If anything here differs from it, that page is right.
