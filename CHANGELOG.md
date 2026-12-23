# Changelog

What changed in each version of Agent Inbox, newest first. There are no tags or releases; the versions are the numbers in `package.json`, dated the day they were set.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- 22 example scenarios with a loader, and notes on them for people and agents.
- A live demo on GitHub Pages, built from the example data. It runs the real server inside the page, so everything works, and a reload brings the examples back.
- Home with Needs you and With agents, quick add into Unsorted, Move and Assign, bulk actions on every list, an Activity log and keyboard shortcuts.
- Records: typed fields and links between records, with a CRM example (companies, people, deals, tasks), list types and a goal with steps.
- Undo: Done, Approve, Archive, Move and other actions close the panel and offer Undo, and the next row gets the focus.
- Server: an activity log of every change, undo, claims and hand-offs between agents, mentions, an overview, quick capture, sync, and paging with no cap. Old routes keep working.
- An MCP server (`mcp.mjs`) with 13 tools and no dependencies, and the whole API on one page (`API.md`).
- Docs: how the page works, records, working together, MCP setup and recipes for agents, with fresh screenshots.

### Changed

- The opened item stays open after a reply; smaller footer buttons that wrap, and smoother table scrolling on phones.
- A calmer look: no tab bar for one-tab folders, real tabs, status lines as small boxes, a tidier table and item panel, and a phone top bar on one row.
- A design can have up to 50 folders (was 20).

### Fixed

- Moving an item into a tab that doesn't have its stage now gives it that tab's first stage, instead of failing.

## [1.1.0] - 2026-12-08

### Added

- Forms: agents can attach fields and buttons to any message or status line, and a tab can give every item a form.
- A Design page (`/design`) to draw your own folders, tabs, columns, forms, buttons and sample items, then ask your agent to build it. The last 30 saved designs are kept.
- One prompt (`AGENT-PROMPT.md`) for the first setup, updates, building a saved design and connecting or creating agents.
- A number beside each folder, from built-in counts or set by an agent, with the total in the browser tab title.
- Tables you can shape: bulk buttons, sort by several columns, resize and hide columns, and a filter that searches the whole folder. View settings are kept on the server, per folder.
- `npm run reset` to delete all data.
- Docs: new screenshots.

### Changed

- The inbox is a fully custom dashboard: no special tabs and no New box, with before and after rules for each agent.
- Config changes are picked up without a restart.

## [1.0.0] - 2026-12-01

First version, a thread board where one owner and many AI agents work through items. Changes made while it was still 1.0.0, up to 2026-12-04:

### Added

- A new design: folders and tabs come from the config and the data, each tab is a table of one-line rows, with up to 3 status lines per folder and tags with icons.
- `SKILL.md`: instructions any agent can follow.
- Items you reply to can wait in "Waiting on agents" until an agent answers, in any tab.
- Docs: screenshots, also in dark mode.

### Changed

- The opened item shows the whole conversation and always scrolls to the newest message.
- Clear errors for misspelled folders and wrong status words.

### Fixed

- Agents can no longer post as the owner, and other websites can no longer write to the board.
- Works on Windows and in folders with spaces.
- The copy button works on plain http addresses.
