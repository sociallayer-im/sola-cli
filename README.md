# sola-cli (branch `solax`)

Command-line client for the Sola API v2, served by [solax](https://github.com/sociallayer-im/solax) (`/api/v2`).
This branch is the rewrite that will replace `main` (the JS CLI for the legacy `/api/v1`). **It covers the pilot
flow only so far**: email sign-in, groups, events, registration, participants and check-in. The rest of the legacy
command set comes back as the v2 API grows; until then use the CLI on `main` for those.

Stack (sola-stack defaults): TypeScript strict on Node >= 24 (sources run directly with Node's type stripping,
no build step), pnpm, `node:util` `parseArgs` for arguments, API types generated from solax's OpenAPI document
with `openapi-typescript` and called through `openapi-fetch`, `oxlint`, `node:test`.

## Install

```bash
pnpm install
node src/cli.ts --help      # or: pnpm sola --help
pnpm link --global          # optional: puts `sola` on your PATH
```

## Use

```bash
sola auth signin --email me@example.com                 # sends a code and prompts for it
sola group create --handle my-meetup --name "My Meetup" --timezone Asia/Shanghai
sola event create --group my-meetup --title Coffee --start "2026-12-20 10:00" --end "2026-12-20 12:00" --max 20
sola group events my-meetup
sola event join <event-id>
sola event participants <event-id>
sola event checkin <event-id> --user <user-id>
```

Every command takes `--json` (print the API response as JSON), `--api URL` and `--profile NAME`. See
[COMMANDS.md](COMMANDS.md). Exit codes: `0` ok, `1` API error (printed as `code: message` plus field errors),
`2` usage error.

## Configuration

`~/.sola/config.json` (override the path with `SOLA_CONFIG`) holds one `{api, token}` per profile:

```json
{ "profiles": { "default": { "api": "https://solax.sola.center/api/v2", "token": "..." } } }
```

- API URL: `--api`, else `SOLA_API`, else the profile's saved `api`, else `https://solax.sola.center/api/v2`
  (a placeholder until the production host is fixed). Either the v2 base (`http://localhost:4000/api/v2`) or the
  bare origin works.
- Profile: `--profile`, else `SOLA_PROFILE`, else `default`. Sign in to several accounts with different profiles.
- A saved token is only sent to the API that issued it; pointing `--api` elsewhere acts signed out.
- The file is written `0600`. Keys this CLI does not use (such as the legacy CLI's `auth_token`) are kept.

## Develop

See [AGENTS.md](AGENTS.md) for checks, API type generation and end-to-end tests.
