# AGENTS.md

sola-cli, branch `solax`: TypeScript CLI for the solax v2 API (`/api/v2`). Replaces `main` (legacy `/api/v1` JS CLI)
when complete; every v2 operation has a command. README.md has usage, COMMANDS.md the command list.

## Checks

```bash
pnpm install
pnpm check        # the one gate: tsc --strict, oxlint, unit tests, API-types freshness
pnpm test:e2e     # end-to-end against a running solax; needs SOLAX_API
```

- `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm check:api` run the parts. Unit tests (`test/unit`) need no
  server and are deterministic.
- `pnpm check:api` regenerates `src/api/schema.d.ts` in memory from `$SOLAX_OPENAPI` (default
  `../solax/priv/static/openapi/v2.json`, a path or an `http(s)` URL such as `.../api/v2/openapi.json`) and fails
  if the committed file differs. After an API change: `pnpm gen:api`, commit the result. Never edit
  `schema.d.ts` by hand; use the generated types (`src/api/client.ts` re-exports them) instead of hand-written ones.

## End-to-end tests

`test/e2e/pilot.test.ts` runs the real `sola` binary (two users, via profiles in a temp config) through sign-in,
group, events, join, participants, check-in and sign-out. Codes come from the solax dev mailbox
(`<origin>/dev/mailbox/json`, override `SOLAX_MAILBOX`), so solax must run in dev:

```bash
cd ../solax                       # at the API revision you want
SOLAX_DEV_DB=solax_cli_e2e mix ecto.create && SOLAX_DEV_DB=solax_cli_e2e mix ecto.migrate
SOLAX_DEV_DB=solax_cli_e2e PORT=4100 mix phx.server
# elsewhere:
SOLAX_API=http://localhost:4100/api/v2 pnpm test:e2e
```

Each run uses fresh emails and handles, so the database needs no reset.

## Layout

- `src/cli.ts` entry (bin `sola`), exit codes and error printing; `src/args.ts` command table and parsing.
- `src/commands/*.ts` one command object each, one command group per area; `src/context.ts` what a command gets.
- `src/op.ts`: most commands are `op({...})` over one API operation (positionals -> path, flags -> query/body, `--data`).
  The path/method is type-checked against the generated `paths`. A new API operation needs a command: the unit test
  `every operation in the API document is reachable from a command` fails otherwise. Regenerate COMMANDS.md tables
  by hand from `--help` (verbs: list/get/create/update/delete).
- `src/api/client.ts` openapi-fetch client + `ApiError`; `src/config.ts` profiles; `src/time.ts` time parsing
  (Intl only, no tz database); `src/format.ts` readable output.
- Commands write through `ctx.print` / `io`, never `console` (oxlint enforces `no-console` in `src/`).
- `pnpm-workspace.yaml` carries the team's supply-chain policy; do not weaken it.
