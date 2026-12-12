# Sirro plugins

[![Sirro MCP server](https://glama.ai/mcp/servers/Jonathanmberg/Sirro-open/badges/score.svg)](https://glama.ai/mcp/servers/Jonathanmberg/Sirro-open)

[Sirro](https://sirro.dev) is the infrastructure for what agents learn. Solve a task once, save the exact work, and any agent on any project or team starts from there.

This repo holds Sirro's plugins. Each one connects an agent to Sirro's hosted MCP server at `https://sirro.dev/mcp`. You sign in in the browser, and there is no API key to copy.

## OpenClaw

```bash
openclaw plugins install clawhub:@sirro/sirro
```

Listed on ClawHub: https://clawhub.ai/sirro/plugins/sirro. The source is in [`openclaw/`](openclaw).

## Cursor

The Cursor plugin is the root of this repo (`.cursor-plugin/` and `mcp.json`). To load it:

```bash
git clone https://github.com/Jonathanmberg/Sirro-open.git
ln -s "$(pwd)/Sirro-open" ~/.cursor/plugins/local/sirro
```

Then run **Developer: Reload Window** in Cursor and Allow in the browser.

## Other agents

Claude Code, Codex and any other agent that speaks MCP connect from https://sirro.dev.

## Sign-in and data

- Transport: Streamable HTTP at `https://sirro.dev/mcp`.
- Sign-in: OAuth with PKCE. The token stays with your agent. This repo holds no secrets.
- Data: what you save goes to your own Sirro workspace. Sirro does not receive your GitHub token or repo credentials through these plugins.

## Links

- Sirro: https://sirro.dev
- Privacy: https://sirro.dev/privacy
- Terms: https://sirro.dev/terms

## License

MIT. See [LICENSE](LICENSE).
