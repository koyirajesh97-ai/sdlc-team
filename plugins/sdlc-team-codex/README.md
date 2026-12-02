# SDLC Team for Codex

The Codex plugin provides the project intake skill and three tools for the standalone SDLC Team platform. Submit a product idea, list saved intakes, or open one by ID. Submissions go to the same durable queue as the local web interface.

## Install

Use Node.js 24 LTS for the complete local setup. With a Codex CLI that supports local plugin marketplaces, run these commands from the repository root.

```sh
codex plugin marketplace add .
codex plugin add sdlc-team@sdlc-team-local
codex mcp get sdlc-intake --json
```

Start the standalone platform on the same machine. See the [platform setup guide](../../platform/README.md). Set `SDLC_OWNER_TOKEN` to the platform's local owner token in your shell, and set `SDLC_PORT` if the server uses a port other than 4317. Run the setup helper under the same OS account and with the same Codex profile that installed the plugin.

```sh
node plugins/sdlc-team-codex/configure.mjs
```

The setup helper saves the owner token and port in the Codex plugin data directory with owner-only permissions on POSIX systems. The owner token grants access to saved intakes. Protect that directory with your OS account permissions. Update the configuration after rotating the platform owner token. Codex uses its normal account or model authentication, and the platform's provider API key stays with the platform.

Start a new Codex session and select the **SDLC Project Intake** skill. Ask it to submit an idea explicitly, then keep the returned task ID to check its status. The plugin connects only to the platform on IPv4 loopback. Use the platform UI to check pending tasks or provider errors.

## Verification

Run the protocol tests with Node.js.

```sh
node --test tests/codex-intake.test.mjs
```

Run the same test file with `SDLC_VERIFY_CODEX=1` to also verify plugin installation, skill discovery, and authenticated tool calls through Codex app-server. That test uses a temporary Codex profile and the real loopback intake API with a temporary SQLite database. It requires no model or production credentials.
