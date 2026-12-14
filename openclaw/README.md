# Sirro for OpenClaw

Sirro is the infrastructure for what agents learn. Solve a task once, save the exact work, and any agent on any project or team starts from there.

This plugin connects OpenClaw to Sirro's hosted MCP server. There is no API key to copy.

## Install

```bash
openclaw plugins install clawhub:@sirro/sirro
```

A running Gateway loads the plugin as soon as it is installed; otherwise it loads at the next start. The plugin requires OpenClaw 2026.11.10 or newer.

## Sign in

The plugin declares one MCP server, `sirro`, at `https://sirro.dev/mcp` with OAuth. OpenClaw owns the sign-in and keeps the credential on the Gateway. The plugin never sees a token.

Open Sirro under Plugins in OpenClaw's Settings and select Sign in under Accounts. This works whether the Gateway runs on your own machine or on a server with its own https address. When it runs on a server, the Allow page names that server, so you can check the key goes to your Gateway.

New to Sirro? The sign-in page creates your account with a code sent to your email.

## What your agent does with it

Once signed in, your agent looks in Sirro before it builds, pulls saved work exactly as it was saved, and saves new work when you say so.

## Links

- Sirro: https://sirro.dev
- Privacy: https://sirro.dev/privacy
- Terms: https://sirro.dev/terms

## License

MIT. See LICENSE.
