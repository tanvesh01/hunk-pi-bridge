# hunk-pi-bridge

Pi package that combines:

- a Pi extension that watches `.hunk/pi-selection.json` (from Hunk PR #73 flow)
- a `hunk-review` skill for Hunk-oriented review workflows

## Install

```bash
pi install git:github.com/<you>/hunk-pi-bridge
```

Or local development:

```bash
pi -e ./extensions/hunk-selection-bridge.ts
```

## How It Works

1. In Hunk, focus a hunk and press `p`.
2. Hunk writes `.hunk/pi-selection.json`.
3. This extension detects new payloads and forwards them into Pi as user messages.

## Notes

- The extension deduplicates repeated payloads.
- It validates the expected payload schema and ignores invalid content.
- It does not require MCP.

## Skill

This package includes `skills/hunk-review/SKILL.md`.
Use it in Pi with:

```text
/skill:hunk-review
```
