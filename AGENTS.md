# Agent entry point

## Read by task

- Start with [`README.md`](README.md) for product setup and [`docs/README.md`](docs/README.md) to find the relevant guide.
- Read [`docs/architecture/system.md`](docs/architecture/system.md) for changes affecting package boundaries, shared protocols, security, persistence, runtime topology or core responsibilities.
- Read [`docs/contracts/codex-app-server.md`](docs/contracts/codex-app-server.md) before changing Codex CLI/App Server behavior, JSON-RPC, authentication, startup, Thread/Turn/SSE semantics or another upstream protocol contract. The optional local schema cache lives under `.cache/codex-app-server/` and is not a project contract. Existing frontend consumption of a documented bridge endpoint does not require that cache.
- Read the relevant Owner contract in `docs/contracts/` for authentication/device, Conversation/event, or management/terminal changes; read [`docs/frontend/README.zh-CN.md`](docs/frontend/README.zh-CN.md) for frontend boundaries and data flow, and [`docs/guides/testing.md`](docs/guides/testing.md) for tests or validation changes.
- Read applicable scoped instructions such as `packages/server/AGENTS.md` and `packages/app/src/app/chat/AGENTS.md` when editing those areas.
- Do not implement unverified internal formats such as `auth.json` by guesswork.

## Current scope

The product scope is one Owner identity with local-first access and remote control through Relay. Local browser access is authorized only by the server-verified loopback peer, exact local Host, and exact local Origin boundary; it uses a connection-scoped in-memory Owner admission, not a bearer or persisted session. Remote access requires an Owner-issued one-time enrollment link, a registered device, and a valid device-bound session. Expired or revoked sessions require a new locally issued enrollment link. Guest runtime, API, lease/quota persistence, and compatibility flows have been removed. Do not reintroduce them.

Do not expand work into unrelated features, architecture, dependencies, or documentation.

## Editing rules

- Keep changes within the requested files and behavior. Preserve unrelated user changes.
- Keep durable, cross-module architecture facts in the appropriate topic documentation; update `docs/architecture/system.md` only when its system map or package responsibilities change. Do not create a second root architecture summary.
- Do not rely on Git history or Git rollback. `pnpm lint:staged` may use Git to identify staged paths and materialize the index snapshot; it does not subtract a `HEAD` warning baseline.
- When searching source, exclude `.data/**`, `.cache/codex-app-server/**`, and `docs/vendor/**`.
- Use `oxfmt` for TypeScript; Prettier is not used.
- `pnpm lint` requires zero errors and warnings across first-party production, test and tool code. Before an authorized commit, stage only its intended files and run `pnpm lint:staged`; it checks the index snapshot strictly, including unchanged code when configuration changes. Do not stage unrelated work to run this check.
- Pin every shadcn CLI command to `shadcn@4.21.0`.
- Check the service's default port before starting it. A free default port means the user has delegated permission to the Agent to start the service needed for the task without asking again. Use Vite `5173` and Fastify `3000` unless the task requires another documented port. Reuse a suitable service when its port is occupied. If the task requires a restart while the port is occupied, ask the user how to proceed before stopping or restarting the service; do not kill the process or switch ports on your own. Track services started by the Agent and clean them up, including their child processes and temporary resources, when all task work is complete; leave pre-existing services untouched unless the user authorizes otherwise.
- Always use `pnpm` as the package manager. Do not use `npm`, `yarn`, or `bun` for package management.
- Consider creating commits only when a formal development document or a concrete development plan calls for them. In all other cases, commit only when the user explicitly requests it.
- Before any authorized commit, stage only the intended files, run the applicable focused checks and `pnpm lint:staged`, then commit with a concise message describing the completed milestone. Preserve unrelated existing WIP and do not include it in milestone commits.

## Verification

Choose the smallest check that covers the change:

| Change | Required checks |
| --- | --- |
| UI, CSS, renderer, or page layout | `pnpm typecheck`, touched-file `oxfmt --check`, manual browser regression |
| Controller, transport, security projection, SSE, or pure frontend logic | focused test when available, `pnpm typecheck`, touched-file `oxfmt --check` |
| REST, bridge, persistence, lifecycle, or server behavior | focused server/bridge test, `pnpm typecheck`, touched-file `oxfmt --check` |
| Codex startup, authentication, Thread, Turn, or SSE runtime | applicable focused checks, `pnpm typecheck`, and manual browser regression; live test commands are retired |

Frontend automated tests cover transport, security projections, controller state, SSE behavior, and pure logic. Do not add React DOM, renderer, page-flow, Playwright, screenshot, or visual tests unless explicitly requested; UI acceptance uses manual browser regression. Required verification services follow the port, startup, restart and cleanup rules above.

New tests must protect a current behavior, boundary, or invariant, prefer pure logic over rendered UI, and be removed or rewritten when the behavior or boundary is removed. Do not add tests only to increase counts, mirror implementation details, or preserve retired `/api/*`, Guest, preview, or compatibility flows. Run the smallest affected package test during iteration; run `pnpm test` before a milestone is considered complete.

Product wording is not a test contract. Preserve exact input data and protocol values where relevant; avoid fixing current labels, translations or third-party output. Assert an observable result that fails for a concrete regression, at its primary owning boundary. Tests and fixtures are included in lint and typecheck; do not bypass diagnostics with `as never`, incomplete service casts, broad ignores or warning baselines. Use complete typed fixtures with throwing defaults, controlled asynchronous work and unconditional cleanup. See `docs/guides/testing.md` for the normative rules.

- `pnpm quality:report` observes core quality-command duration; `pnpm quality:check` applies the checked-in environment-specific baseline for milestone verification. Recalibrate only with an explicit reason via `pnpm quality:calibrate --reason "<reason>"`; do not roll baselines automatically.
