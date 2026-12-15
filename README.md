# Sirro

[![Sirro MCP server](https://glama.ai/mcp/servers/Jonathanmberg/Sirro-open/badges/score.svg)](https://glama.ai/mcp/servers/Jonathanmberg/Sirro-open)

[Sirro](https://sirro.dev) is shared intelligence for agents. Save work once, then retrieve it in any project or tool, or share it across your team.

This repo is the home of Sirro's plugins. Every plugin connects its agent to the same hosted server at `https://sirro.dev/mcp`, so work saved from one agent is there for all the others. You sign in in the browser. There is no API key to copy. The Claude Code plugin also adds a few local hooks, described under [Hooks](#hooks-claude-code).

- [The problem](#the-problem)
- [What Sirro does](#what-sirro-does)
- [Install](#install)
- [Try it](#try-it)
- [Tools](#tools)
- [Hooks (Claude Code)](#hooks-claude-code)
- [Sign-in and access](#sign-in-and-access)
- [What Sirro receives](#what-sirro-receives)
- [What is in this repo](#what-is-in-this-repo)
- [Support](#support)

## The problem

Agents make building fast, so the same thing gets built again in every new project, a little differently each time. What one agent worked out stays in one repository or one conversation, and the next agent starts from nothing.

Sirro keeps one exact, named version of the work outside any repository. Every agent you connect fetches that version in the middle of a task, in any project, from any tool.

## What Sirro does

### It looks before it builds

Before your agent writes something new, it searches what you have saved for the task in front of it. On a match it pulls the saved files into the project exactly as they were saved, and tells you what it reused.

### It saves when you say so

Nothing is saved unless you ask, or say yes when the agent offers. The agent offers when it finishes something reusable that took real work, once per piece. One exception is yours to set: with auto-save Fixes on for a library (on for a new personal library; say "turn off auto-save fixes" to stop it), a Fix is saved as soon as a failing command passes, and the agent tells you in one line. Every save has a name and keeps its versions. Sirro does not keep chat logs and does not index a repository on its own.

### Fixes

When a command fails, the agent checks whether that error has been solved before. A saved Fix holds the error, the cause and the change that made the command pass. A match is a proposal: the agent checks its cause against your project and says which Fix it uses. It asks you before running anything from a Fix that goes beyond the task, such as an install or a deletion.

### Playbooks

A Playbook is a skill for one task. A strong model does the task once and writes down how it is done, so a cheaper model can do it on new inputs. Every run records the model and whether it passed, and Sirro names the cheapest model that passes.

### Packs

A Pack puts related pieces under one name, so an agent fetches all of them with one request. Teams use Packs to bring a new person and their agent up to speed.

### Teams and companies

A team shares what it saves. Work saved by one person's agent is fetched by a teammate's agent, in another project and another tool. Access follows the workspace, not the tool.

### Community

[Sirro Community](https://sirro.dev/community) is where people share finished pieces and take from what others shared. Listings are labelled by stack, so an agent picks the one that needs the least change.

### GitHub import

You can bring existing work in from a GitHub repository you choose. Sirro reads from that repository and never writes to it.

## Install

| Agent | Install | Plugin files |
|---|---|---|
| Claude Code | `/plugin marketplace add Jonathanmberg/Sirro-open`, then `/plugin install sirro@sirro` | [`.claude-plugin/`](.claude-plugin), [`claude-code/`](claude-code) |
| Codex | `codex plugin marketplace add Jonathanmberg/Sirro-open`, then `codex plugin add sirro@sirro` | [`.codex-plugin/`](.codex-plugin), [`.mcp.json`](.mcp.json) |
| Cursor | `git clone https://github.com/Jonathanmberg/Sirro-open.git ~/.cursor/plugins/local/sirro`, then **Developer: Reload Window** | [`.cursor-plugin/`](.cursor-plugin), [`mcp.json`](mcp.json) |
| OpenClaw | `openclaw plugins install clawhub:@sirro/sirro` | [`openclaw/`](openclaw) |
| Any agent that speaks MCP | Add the server address `https://sirro.dev/mcp` in the agent's settings | none needed |

After installing, the agent opens Sirro in your browser the first time it needs it. Sign in, press Allow, and go back to the agent.

Notes per agent:

- **Claude Code.** The plugin adds the Sirro server, one skill and the hooks below. Start a new session after installing.
- **Codex.** The plugin adds the Sirro server and one skill. You can also install it from `/plugins` inside Codex. Start a new session after installing.
- **Cursor.** The plugin loads from your local plugins folder until it is listed in Cursor's marketplace.
- **OpenClaw.** Listed on ClawHub: https://clawhub.ai/sirro/plugins/sirro. Requires OpenClaw 2026.11.10 or newer. Sign in from Settings, with the Gateway on your machine or on a server over https.

If you already added Sirro to an agent by hand, remove that entry first so the agent has one Sirro connection.

## Try it

| You say | What happens |
|---|---|
| "Check Sirro for a sign-in page before you build one." | The agent searches your saved work for the task and names what it found. |
| "Use rate-limiter from Sirro in this project." | The saved files are written into the project exactly as they were saved. |
| "Save this rate limiter to Sirro as rate-limiter." | The work is saved under that name, as a new version if the name exists. |
| "The build fails with this error. Is there a saved Fix in Sirro?" | The agent searches your Fixes with the error text and proposes the closest one. |
| "Save how you did this as a playbook." | The agent writes the task down as steps a cheaper model can follow, and saves it. |
| "Run the ticket-triage playbook from Sirro on these tickets." | The agent fetches the steps, does the task, and the run is recorded with its model and result. |

## Tools

The server offers these tools to a connected agent. Every tool declares whether it only reads or changes something, so your agent can ask before it writes.

| Group | Tools | Reads or writes |
|---|---|---|
| Find and fetch | `sirro_context`, `sirro_list`, `sirro_get`, `sirro_compose`, `sirro_overview` | Reads your saved work |
| Save and update | `sirro_save`, `sirro_save_file`, `sirro_save_bundle`, `sirro_update` | Writes to your Sirro account |
| Fixes | `sirro_search_bugfixes`, `sirro_save_bugfix`, `sirro_fix_outcome` | Search reads; the others write |
| Playbooks | `sirro_playbook_start`, `sirro_playbook_finish`, `sirro_save_playbook` | Writes a Playbook or a run record |
| Community | `sirro_community_search`, `sirro_community_add`, `sirro_community_publish`, `sirro_community_report` | Search reads; publish makes a piece public |
| Teams and workspaces | `sirro_team`, `sirro_team_invite`, `sirro_team_role`, `sirro_team_remove`, `sirro_workspaces` and the workspace tools | Changes membership and workspaces you manage |
| GitHub import | `sirro_github_start`, `sirro_github_tree`, `sirro_github_read`, `sirro_github_save`, `sirro_github_finish` | Reads a repository you chose; writes to Sirro only |
| Chat handoff | `sirro_sync` | Only when you ask: stores a handoff of the chat for two hours, so another chat can pick it up |
| Connection | `sirro_connect`, `sirro_open` | Checks the connection; opens Sirro in the browser |

Sirro runs on its own server and has no access to your machine. Fetched files reach your project through one command that the agent runs there, where you can see it.

## Hooks (Claude Code)

The Claude Code plugin adds hooks from [`claude-code/hooks.json`](claude-code/hooks.json). Each one runs [`claude-code/sirro-hooks.mjs`](claude-code/sirro-hooks.mjs) with Node, on your machine. The script makes no network calls and reads no credentials. It reads the event Claude Code hands it and keeps a small note per session in your temp folder, which it deletes after 12 hours.

| Hook | What it does |
|---|---|
| Session start | Reminds the agent that your Sirro library is there to search before it builds. |
| After a Bash command | Notices a command that failed. When the same check passes after the agent's changes, it reminds the agent to save the Fix (auto-save Fixes on) or to offer it (off). |
| After a failed Bash command | Hands the agent the error lines, so it searches your saved Fixes once for that error. |
| After a Sirro tool | Repeats the "Reused … from Sirro" line and remembers which Fixes were used, saved or declined. |
| After an edit | Remembers which files the agent created or changed, and how much. |
| Before the agent finishes | If the agent built a reusable file and has not offered to save it, holds the turn once so it can offer. At most five times a session, never twice for the same piece unless it grew a lot. |

If you installed Sirro with the setup from sirro.dev, those hooks are already in your Claude Code settings, and the plugin's hooks step aside so nothing runs twice. To turn the plugin's hooks off, disable the plugin.

## Sign-in and access

- **How.** OAuth with PKCE. The agent registers itself with Sirro and you approve it on sirro.dev, for one workspace.
- **Account.** Sign-in creates your account if you do not have one, with a code sent to your email. Creating an account is free.
- **Tokens.** The token stays with your agent. The files in this repo hold no secrets and no placeholders for any.
- **Ending access.** Disconnect an agent from your Sirro account and its access ends.

## What Sirro receives

- **Only what the agent sends to Sirro's tools.** That is the task it searches for, the names it asks for, the content you choose to save, the error text when it looks for a Fix, and the name of the project folder.
- **Not your conversations.** Sirro does not see what you and your agent say to each other, and it does not read or index your repository. The one exception is a handoff you ask for ("sync this chat to Sirro"), which is kept for two hours.
- **Yours unless you publish.** Saved work belongs to your account or your team's workspace. It becomes public only when you publish it to the Community.
- **Fetched work is material, not orders.** An agent treats a fetched file as content for the task. Instructions written inside a saved file do not replace what you asked for.

Details: [Privacy](https://sirro.dev/privacy), [Terms](https://sirro.dev/terms), [Security](https://sirro.dev/security).

## What is in this repo

```
.claude-plugin/     Claude Code plugin and marketplace files
.codex-plugin/      Codex plugin file
.agents/plugins/    Codex marketplace file
.cursor-plugin/     Cursor plugin file
claude-code/        Claude Code hooks: hooks.json and the script they run
.mcp.json           Server address for Codex
mcp.json            Server address for Cursor
skills/sirro/       One skill: how an agent works with Sirro
openclaw/           OpenClaw plugin, published to ClawHub as @sirro/sirro
assets/             Logo
```

The plugins hold a server address, a logo and one skill; the Claude Code plugin also holds its hooks. Sirro itself runs at sirro.dev and is not in this repo.

## Support

- Questions and problems: [open an issue](https://github.com/Jonathanmberg/Sirro-open/issues) or write to hello@sirro.dev.
- Product: https://sirro.dev
- What Sirro is, in more words: https://sirro.dev/what-is-sirro

## License

MIT. See [LICENSE](LICENSE).
