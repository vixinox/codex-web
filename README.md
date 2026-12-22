# Codex Web

Codex Web is a local-first, single-Owner browser interface for your installed Codex. Codex owns its account, Projects, Threads and saved history. Owner provides local access and optional remote control through Relay.

![Codex Web workspace](packages/app/src/assets/codex-web-workspace.png)

## Run locally

Requirements: Node.js 20.19+ or 22.12+, pnpm, and an installed Codex CLI available on `PATH`.

```bash
pnpm install
pnpm dev
pnpm server
```

Open <http://localhost:5173>. Local access requires the browser and Owner to run on the same machine. Owner starts the installed Codex App Server with the effective Codex Home. Its own remote trust and session state lives in a sibling `.codex-web` directory.

Owner uses your installed Codex configuration and account. See [Local development](docs/development.md) for the full workflow and [Remote access](docs/remote-access.md) before enabling Relay.

## Documentation

- [Documentation index](docs/README.md)
- [System architecture](docs/architecture.md)
- [API contract](docs/api/README.zh-CN.md)
- [Frontend boundaries](docs/frontend/README.zh-CN.md)
- [App Server schemas](docs/app-server/README.md)
- [Testing rules](docs/testing.md)

This repository provides source code and development commands. It does not provide hosted production services, database hosting, reverse-proxy configuration, domain setup or release distribution.
