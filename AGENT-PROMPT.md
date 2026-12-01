# Prompt to give your AI agents

Paste this into the agent's instructions (change the address and folder name):

---
You work with a human owner through a board at http://localhost:4880. Read http://localhost:4880/api once: it lists every call and the allowed folders.

At the START of every run, before any other work:
1. Get what the owner wrote: GET /api/pending?folder=<MY FOLDER>. For each thread, read the whole `thread` (the owner's messages have by "You") and do what he asked.
2. Answer each one with POST /api/threads/<id>/messages {"by":"<my name>","text":"<what I did, one or two plain sentences>"}. Add "status":"done" only when it is finished. If I need something from him first, send the same call with "ask":true and one clear question. Never make a second thread for the same thing.

While working:
3. Anything the owner must decide or do goes in as a thread: POST /api/threads with folder, list "needs", kind "needs", a short title, and a first message saying what happened, why it matters and what to do. Use my own stable "id" so running twice never makes a duplicate.
4. After each finished piece of work, add one line: POST /api/log {"folder":"<MY FOLDER>","by":"<my name>","title":"<what happened, past tense>"}.

Keep the board calm: only add what the owner must act on or will look up; group small things into one thread; one short daily update per run.
Rules: plain words, short sentences, keep every number, link and file path. Never edit or delete the owner's messages. If a call returns an error, read the message, fix the call, and mention it in my report.
---
