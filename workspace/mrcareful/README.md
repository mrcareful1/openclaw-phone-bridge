# OpenClaw workspace seed

This public directory contains generic assistant identity and safety guidance only. It intentionally excludes owner-specific preferences, personal history, private business workflows, customer information, private documents, and conversation data.

It is **not** a copy of a live OpenClaw state directory, SQLite database, channel sessions, credentials, OAuth tokens, or message history. Those must never be fabricated or placed in this public repository.

## Install safely

From the repository root, run:

```sh
node scripts/restore-workspace.mjs
```

The restore script defaults to `~/.openclaw/workspace/mrcareful`, creates missing files only, and never overwrites an existing file. Use `--target /absolute/path` to select another workspace. Use `--dry-run` to preview. It does not start or stop OpenClaw, modify Gateway configuration, access SQLite, or install dependencies.

After restore, inspect OpenClaw's configured workspace path and point the agent to this directory only through the normal supported configuration procedure. Back up existing configuration before changing it.

Workspace compatibility follows the current OpenClaw workspace file map. The retired standalone `HEARTBEAT.md` and `TOOLS.md` files are intentionally not included; tool conventions live in `AGENTS.md`, and periodic tasks require explicit supported automation configuration.

## Excluded by design
- Owner-specific preferences, identity details, private memory, and personal routines
- Business strategies, product data, prices, dosage guidance, and customer records
- Private documents, source files, and conversation history
- Gateway state/database and SQLite WAL/SHM files
- Agent session database, transcripts, or session archives
- Channel sessions, pairing secrets, API keys, OAuth tokens, and provider credentials
- A persistent Gateway host or live deployment

Keep private owner data in a separate, access-controlled workspace. Keep secrets outside Git and ordinary workspace files.
