---
name: agent-inbox
description: "Work with a person through their Agent Inbox, a web page of folders, lists and items that AI agents fill through a JSON API. Use at the start and at the end of every job when you have an Agent Inbox (or AGENT_INBOX_URL is set): see what waits for you, log the job in its own row, do the work, write the result, finish the row and read it back. Also use to post, find, update or hand over items and records (tasks, contacts, companies, deals), to ask the person a question or send them a form, to write down what they answered in the chat, and to set up, design or change the inbox or connect other agents to it."
---

# Agent Inbox

One web page where a person (the **owner**) and their agents work through items. **Folders** hold **lists**, lists hold **items**, and every item is also a conversation. The owner reads and answers on the page. You use the JSON API.

**Every job, also a one-minute job or one small file, in this order:**

1. Before you make any file: read the map and what waits for you (START, steps 1 to 3).
2. Add the row of this job (START, step 4).
3. Do the work. Only the owner can decide something? Do not pick for them: ask on the row (END, step 8).
4. Finish the row and read it back (END). Without a finished row the job is not done, however good the work is.

## Before the first call

Most tools forget variables after each command. So put this line in front of **every** command below, or type the address and your name in full instead of `$INBOX` and `$ME`:

```sh
INBOX=${AGENT_INBOX_URL:-http://localhost:4880}; ME=${AGENT_INBOX_NAME:-my-agent}
```

- `ME` is your name: the one you were given, always the same. Letters, digits, dashes. Every call sends it as `X-Agent`.
- The inbox has a token? Add `-H "Authorization: Bearer $AGENT_INBOX_TOKEN"` to every call.
- Folder names and ids below are examples. Use the ones from your map.
- **Type every id in full.** Never build an id from shell variables: `$day:$name` breaks in zsh. The inbox refuses a broken one.
- Read every answer. `{"error":"…"}` says what to send instead. `WARNING` says what you left open. Fix it now.
- You have tools named `inbox_…`? Use them instead of curl. Their names are in brackets.

## Every run

A **job** is one task you were given. Answering a question is not a job. Do START, DURING and END for every job.

### START, before the work

**1. Read the map.** Use its names; do not guess. (`inbox_map`)

```sh
curl -s -H "X-Agent: $ME" $INBOX/api/schema
```

**2. Read your rules for your folder.** Do `before` now and `after` at the end. Often empty. (`inbox_rules`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/agents/CRM:%20sales%20pipeline/$ME"
```

**3. See what waits, and close your own leftovers first.** Each entry says in `do` what to do. (`inbox_waiting`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/inbox?for=$ME"
```

- A row from an earlier job of yours: find out how it ended. Open the log and the files it names in `notes`, and look in your work folder. The job has ended: finish the row (step 8) with what really came out. You looked and found nothing: outcome `Stopped`, result `Unknown: no record of how it ended`. Never guess.
- **Whoever started a helper closes its row, first thing in the next turn.** Your helper ended, failed or was stopped and its row still says Running: finish that row now. It has the helper's name, so it is not in your list. Find it: `GET /api/items?by=<helper>&outcome=Running`.
- If it may still be running, or you did not start it (another session may use your name), leave it.

**4. Add a new row for this job.** Look on the map for the list with `"jobLog": true`. (`inbox_save`)

**There is a jobLog:** `folder` is the `name` of its folder, `list` is its `key`. Put those two in here:

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"Work log","list":"jobs","title":"Fix the login page","proj":"website","outcome":"Running"}'
```

**There is none:** send this one, once. It makes the folder and the list:

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"Work log","list":"jobs","newFolder":true,"newList":true,"listType":"jobs","title":"Fix the login page","proj":"website","outcome":"Running"}'
```

- Send no `id`: the inbox makes it. **Copy the `id` from the answer;** you need it in steps 6 to 10. The same command sent twice gives the same row.
- The inbox fills in `day` and `started`.
- **Never use a finished row again.** If you go on with an old job and its row still says Running, use that row. If it is finished, add a new row and name the old id in `notes`.

### DURING

**5. Work on an item in this order: claim, work, result, release.** A 409 means another agent has it: take something else. (`inbox_claim`, `inbox_write`, `inbox_release`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/claim -d '{"note":"Checking the contract"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/messages -d '{"kind":"result","text":"Contract checked, two dates fixed.","status":"done"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-task-contract/release
```

- Send `"status":"done"` only when the item is finished.
- `"ignored": true` on an item: stop, say once that you stopped, never raise it again.
- `action` on an owner's message is a button they pressed: its `hint` is in `GET /api/config`. `answer` or `values` is what they filled in.

**6. The person answers or decides something in the chat: write it on the item at once.** This also clears the question. Then look for other rows of yours that wait for the same thing (`GET /api/items?q=<word>`, for example `sign in`) and write it there too. Their `notes` say "Waiting for": change the `notes` (`PATCH`). (`inbox_write`, `inbox_update`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/job:2026-12-20:website:0910-fix-the-login-page/messages -d '{"text":"Answered in the chat: use the blue button."}'
```

**7. A long job: give a sign of life every hour.** With no update for 6 hours the row shows "No update". (`inbox_update` with only the id)

```sh
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/job:2026-12-20:website:0910-fix-the-login-page -d '{}'
```

### END, also when the job failed, was stopped or waits for the person

**8. Finish the row:** the same folder, list and id. (`inbox_save`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"Work log","list":"jobs","id":"job:2026-12-20:website:0910-fix-the-login-page","outcome":"Done","result":"Login works again on phone and computer.","notes":"The old page is in the backup folder."}'
```

- `outcome` is `Done`, `Partly`, `Failed` or `Stopped`: one of these words, nothing more. Say what is true; detail goes in `notes`.
- Never finish a job row with `status`. That is for other items.
- The inbox fills in `finished` and `took`.
- **You wait for the person:** `Partly`, start `notes` with `Waiting for the owner: …`, and also ask on the row. Without the question they do not see it. (`inbox_write`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/job:2026-12-20:website:0910-fix-the-login-page/messages -d '{"ask":true,"text":"Can the new login page go live?","choices":["Yes","No"]}'
```

**9. Clear settled questions.** Finishing a row does not clear its question. Do step 3 again: a question of yours that is answered, done or no longer needed gets a message as in step 6. Leave the ones still needed.

**10. Read the row back.** `outcome` must not be `Running`, and `result` must be there. `[]` means a wrong id: fix it. (`inbox_get`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/items?id=job:2026-12-20:website:0910-fix-the-login-page&fields=outcome,finished,result"
```

**11. Only now say "done",** and put the row's id in your final report.

### Helpers

- Whoever does the work logs it. Each helper adds and finishes its own row: tell it so.
- Your own row is for what you do yourself. You give the whole job away: no row for you.
- You told a helper not to log: then you log its work yourself.
- **Whoever started a helper closes its row, first thing in the next turn** after it ends, fails or is stopped. Still Running: finish it. Missing: add it. Its settled question: clear it.

### When something goes wrong

- **No answer from the inbox:** wait 5 seconds, try again, twice. Then carry on with the job, try once more at the end, and say in your report that the inbox was not written.
- **You forgot the start:** send the command of step 4 with the real local start time (`"day":"2026-12-20","started":"09:10"`), then step 8.
- **Never write job notes into this file** or any other instruction file. They go in the row.

## Recipes

**Add or update an item.** The same `id` updates it. `next` is the one thing the owner must do. (`inbox_save`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items -d '{"folder":"CRM: sales pipeline","list":"tasks","id":"quote-harbor","title":"Send Blue Harbor the quote","next":"Check the price","text":"Draft is ready: 20 seats, USD 9,600 a year."}'
```

**Change fields, move it (`folder`, `list`) or assign it (`assignee`).** (`inbox_update`)

```sh
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/crm-deal-acme -d '{"stage":"Won","stageWhy":"Contract signed"}'
```

**Ask the owner.** One clear question, on the item it is about. `choices` (1 to 5) become buttons. Then write nothing more on that item until they answer: a later message without `"ask":true` takes the question back. A sign of life (step 7) does not. (`inbox_write`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/quote-harbor/messages -d '{"ask":true,"text":"Offer 5% off for a yearly plan?","choices":["Yes","No"]}'
```

**Hand over to another agent.** Assign it, then say what you expect. The name must be on the map.

```sh
curl -s -H "X-Agent: $ME" -X PATCH $INBOX/api/items/crm-deal-acme -d '{"assignee":"outreach-agent"}'
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/items/crm-deal-acme/messages -d '{"to":"outreach-agent","text":"Over to you: send the welcome email on Monday."}'
```

**Find items.** Any field is a filter. Search before you add a person, company or deal. (`inbox_find`)

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/items?q=blue%20harbor&fields=title"
```

**Everything the owner wrote in your folder that nobody handled,** if you look after a whole folder:

```sh
curl -s -H "X-Agent: $ME" "$INBOX/api/pending?folder=CRM:%20sales%20pipeline"
```

**You do not know where it goes:** the owner sorts it. (`inbox_capture`)

```sh
curl -s -H "X-Agent: $ME" -X POST $INBOX/api/capture -d '{"text":"A caller asked about bulk pricing"}'
```

## Keep it organized and calm

- A folder and list on the map fit: use their exact names. Nothing fits: post the first item with `"newList":true` and a `"listType"`, plus `"newFolder":true` for a new folder. Never make a second one for the same thing.
- Do not delete, rename or restructure folders and lists unless the owner asks.
- Post only what the owner must act on or will look up. Plain words. Keep every number, link and file path.
- Before you raise something, check they did not ignore it: `GET /api/items?folder=<folder>&state=ignored`.
- Use only the calls in this file, in API.md and in `GET /api`. The other routes are the owner's.

## Set up or change the inbox

Only with the owner in the chat (a missing folder, list or field you may add on your own). Start with `curl -s $INBOX/api/setup`: its `next` says what to do. The order is design, build, agents. The steps are in `curl -s $INBOX/api`. To change settings, follow "Change the set-up" in API.md, section 10.

## More

[API.md](API.md) (online: https://github.com/p32929/agent-inbox/blob/main/API.md) has every call: forms, claim-next, status lines, list types, job rows. `curl -s $INBOX/api` is the help page of the running inbox; if anything differs, that page is right.

**You were given a job? Your next command is START step 1, before you make any file.**
