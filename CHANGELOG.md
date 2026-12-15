# Changelog

## 0.3.0

- Claude Code plugin ships Sirro's hooks (`claude-code/`): the Fix search on a failed command, the Fix save or offer when it passes, the "Reused … from Sirro" line and the save offer before the agent finishes. Same script as the sirro.dev installer (`https://sirro.dev/sirro-hooks.mjs`); keep `claude-code/sirro-hooks.mjs` identical to it. It steps aside where the installer's hooks are set up.
- `claude-code/guidance.md` is the Sirro block the installer writes into CLAUDE.md, handed to the agent at session start instead.
- The Claude Code plugin marks its connection (`X-Sirro-Client: claude-code-plugin`), so the server never asks it to run the setup command.
- README: hooks, auto-save Fixes and chat handoff described.
- Skill: Fix wording matches what the agent does.

## 0.2.2

- Plugin descriptions are now just the one-liner, "Shared intelligence for agents."

## 0.2.1

- New tagline in every plugin and the README: "Shared intelligence for agents."

## 0.2.0

- Claude Code plugin (`.claude-plugin/`) and Codex plugin (`.codex-plugin/`), next to the Cursor plugin.
- One skill, `skills/sirro`, on how an agent works with Sirro.
- OpenClaw plugin in `openclaw/`, published to ClawHub as `@sirro/sirro`.
- Server address is `https://sirro.dev/mcp` in every plugin.
- New front page.

## 0.1.0

- Hosted MCP at `https://www.sirro.dev/mcp`
- Browser Allow (Sirro OAuth). No API key in the plugin.
