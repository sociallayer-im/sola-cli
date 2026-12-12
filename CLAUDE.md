# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Quick Start

**Installation & Setup:**
```bash
npm install
node bin/sola.js --help
npm link  # optional: makes 'sola' available globally
```

**Verify setup:**
```bash
node bin/sola.js auth signin --email your@email.com
```

## Project Overview

`sola-cli` is a minimal Node.js CLI wrapper for the Sola API — `soon`, the Rails
backend at [api.sola.day](https://api.sola.day). It's designed for scripting
event/venue management workflows, building integrations, and automating
community operations.

`soon` replaced an earlier backend, `sails`, in mid-2026. This CLI was
rewritten from scratch against `soon`'s actual contract — see "Migrated from
sails" below if you're diffing against old behavior.

**Tech Stack:**
- Node.js 18+ (native `fetch`)
- `yargs` for CLI argument parsing
- ESM modules (`"type": "module"`)
- No other dependencies

**Key facts about the API this wraps:**
- Base path `/api/v1`, auth via `Authorization: Bearer <jwt>` header (not a query param).
- Errors are real HTTP status codes with a `{"error": "..."}` body.
- IDs are opaque TSID strings (e.g. `"3mloe3vkidht3"`), not integers.
- Group/user handles live in the `name` field; display names in `nickname`.

## Architecture

### Entry Point: `bin/sola.js`
Imports all 40 command modules and registers them with yargs. Enables
automatic `--help` support across all commands.

### Core Modules: `lib/`

**`lib/api.js`** — Central HTTP transport + every endpoint function, grouped
by domain with a comment block per section.
- `request(method, path, { params, body, auth, headers, root })`: the one
  transport. `path` is relative to `/api/v1` (`root: true` addresses the
  issuer origin instead, for the OIDC `/.well-known/*` documents). `headers`
  carries non-session credentials (OAuth client Basic auth, an OAuth access
  token) for the `oauth` protocol commands.
- `auth` mirrors soon's own three-tier model — copy this pattern for any new
  endpoint rather than guessing:
  - `true` — required; `requireAuth()` throws locally with a friendly message
    if no token is saved, before any network call.
  - `'optional'` — attaches a token if present but never requires one; a
    stale/invalid token degrades to anonymous (matches
    `Api::BaseController#authenticate_optional!`'s own behavior server-side).
  - omitted — never sends a token.
- Errors normalize to `SolaApiError` (message from `{error}`, `status` from
  the HTTP status). RFC 6749 bodies print as `error: error_description`,
  `insufficient_scope` adds the scope, and a machine-readable `code`
  (`TICKET_WAITLIST_AVAILABLE`, `INSUFFICIENT_GROUP_BALANCE`, ...) is appended
  as `[CODE]` and kept on `err.code`.

**`lib/config.js`** — Token persistence & caching.
- `~/.sola/config.json`, 60s in-memory cache.
- `getToken()` returns `null` if unset (never throws) — callers decide whether
  that's fatal via `request`'s `auth` mode.

**`lib/utils.js`** — Shared helpers.
- `handleError(fn)`: catches, logs to stderr, exits 1.
- `requireAuth()`: throws a friendly error if no token.
- `buildQueryString(params)`: object → query string; arrays expand as
  `key[]=a&key[]=b` — this is the convention soon (Rails) expects for array
  params, mirrored exactly from `seastar-app`'s `sola-sdk/src/request.ts`.
- `splitList(v)`: comma-separated string → trimmed array, or `undefined`.
- `parseJsonOption(v, flagName)`: parses a `--foo-json` flag, throws a clear
  `--foo-json must be valid JSON` error on malformed input instead of a raw
  `SyntaxError`.

### Commands: `lib/commands/`

One file per domain, each exporting a yargs command builder (`command`,
`describe`, `builder(yargs)`). All handlers wrap with `handleError()` and
`console.log(JSON.stringify(result, null, 2))`.

| Module | Covers |
|---|---|
| `auth.js` | signin (interactive/send-only/with-code), whoami |
| `user.js` | get/me/update/groups/by-email/suggestions/check-handle; platform admins (admins/admin-add/admin-remove) |
| `group.js` | get/list/directory/create/update/delete/freeze/send-email/deleted-events/tags/calendar, memberships (members/add-member/set-role/remove-membership/leave/check-member/lookup-emails), popup-city-requests/popup-city-review (admin) |
| `invite.js` | send/list/pending/show/accept/cancel/revoke/request/accept-request/send-with-code/accept-with-code |
| `event.js` | get/list/days/pending-approval/create/update/cancel/approve/reject, email-recipients/send-email, activities, roles, calendar-url |
| `participant.js` | list/join/update/cancel/approve/reject/check-in, mine/registration (was folded into `event.js` pre-rewrite) |
| `venue.js` | get/list/create/update/remove/conflict/set-availability, floor-plan (group floor plan get/set/remove; venues carry bookable + floor_plan_zone) |
| `place.js` | get/search/create |
| `track.js` | list/get/create/update/remove |
| `ticket.js` | ticket types, rsvp/payments (verify-payment, checkout-session, wechat-prepay, wechat-cashier, report-crypto-tx), orders, refund/self-cancel/restricted-orders, waitlist (join/leave/roster/remove), coupons, group passes |
| `discover.js` | home/search (`--type all|event|group|user`)/suggest |
| `service.js` | upload-image |
| `form` | event forms + standalone forms (define, submit, read answers) |
| `team` | teams within a group (CRUD, members) |
| `marker` / `event-role` / `recurring` | map markers; event co-host/speaker/judge roles; recurring series |
| `comment` / `activity` | comments (star/remove); activity feed + mark-read |
| `category` / `topic` / `reply` | discussion boards (gated by `DISCUSSION_ENABLED` + group flag) |
| `poll` | polls: CRUD, vote/retract/close, flag, CSV export (`POLL_ENABLED`) |
| `hackathon` / `hackathon-project` | hackathons and projects (`HACKATHON_ENABLED`) |
| `badge-class` / `badge` / `voucher` / `remember` | badges, vouchers, shared commemorative badges |
| `project` / `social-profile` | community projects; community profiles (`SOCIAL_PROFILE_ENABLED`) |
| `oauth` | developer portal (apps, secrets saved to owner-only files), grants, admin review/disable/lift-block, and the OAuth/OIDC protocol: discovery/jwks/pkce/authorize-info/authorize/token/userinfo/revoke |
| `stripe` / `withdrawal` | payment settings incl. retry-webhook (`STRIPE_ENABLED`); CN withdrawals (`WECHAT_PAY_ENABLED`) and admin refund-fee rules |
| `upload` | file (document rail; `service upload-image` is the image rail) |
| `follow` / `block` | follows + following feed; blocked users |
| `message` | direct messages: conversations, requests, report (`MESSAGES_ENABLED`) |
| `report` / `campaign` | content reports (admin resolve); curated event campaigns with owner review |

## Key Implementation Patterns

### Self-service convenience over raw IDs
soon addresses memberships and participants by their *own* record id, not a
user id — e.g. removing yourself from a group needs a **membership id**, found
via `group members`, not your user id. Two commands hide this lookup as a
convenience (`group leave`, `participant cancel`): they call `getMe()`, list
the collection, find the caller's own row, and act on that id. This is the
only place the CLI does a multi-request "compound" action — every other
command is a single API call. Follow this pattern (don't invent a third
convenience shape) if adding more self-service actions.

### Nested params
Most write endpoints wrap the body under a domain key, matching soon's Rails
strong parameters:
```js
createGroup(fields)  →  { group: fields }
updateUser(fields)   →  { user: fields }
createVenue(fields)  →  { venue: fields }
```
`event.js`'s `create`/`update` are the exception worth knowing: `event_roles`
and `tickets` are sent as **top-level** params alongside `event: {...}`, not
nested inside it — they're created atomically with the event in one
transaction server-side (`EventsController#create`).

### Auth-required varies by resource — check, don't assume
Groups/events/tracks have public read paths; venues, places, and
group-invites require auth for *every* action, including reads (no
`skip_before_action :authenticate!` in those controllers). This is
non-obvious and was gotten wrong in the pre-rewrite CLI (`venue`/`place` were
assumed public). When adding a new endpoint, check the actual soon controller
for `skip_before_action :authenticate!` rather than assuming symmetry with
similar-looking resources.

## Common Development Tasks

**Add a new command:**
1. Add the endpoint function to `lib/api.js` in the right domain section, with
   the correct `auth` mode (check the soon controller, don't guess).
2. Add a subcommand to the matching `lib/commands/*.js` (or a new file,
   registered in `bin/sola.js`, if it's a new domain).
3. Use `handleError()`, `splitList()`, `parseJsonOption()` from `utils.js` as
   needed.

**Test a command:**
```bash
node bin/sola.js <command> --help
node bin/sola.js event list --group solaverse --limit 5
```

**Point at local `soon`** (from the monorepo's `Procfile.dev`, `soon` runs on
`:3000`):
```bash
SOLA_API_URL=http://localhost:3000 node bin/sola.js group get --id solaverse
```

**Debug API calls:**
```bash
NODE_DEBUG=fetch node bin/sola.js ...
```

## API Endpoint Reference

Base path: `https://api.sola.day/api/v1`. Full parameter documentation is in
[COMMANDS.md](./COMMANDS.md) — this is a quick map of endpoint → controller
for when you need to go read the source in `../soon/app/controllers/api/v1/`.

| CLI domain | Controller |
|---|---|
| `auth` | `auth_controller.rb` |
| `user` | `users_controller.rb` |
| `group` (+ freeze/send-email) | `groups_controller.rb` |
| `group` memberships | `memberships_controller.rb` |
| `invite` | `group_invites_controller.rb` |
| `event` | `events_controller.rb` |
| `participant` | `participants_controller.rb` |
| `venue` | `venues_controller.rb` |
| `place` | `places_controller.rb` |
| `track` | `tracks_controller.rb` |
| `ticket` | `tickets_controller.rb` |
| `discover` | `discover_controller.rb`, `search_controller.rb` |
| `user check-handle` | `handles_controller.rb` |
| `user admins` | `platform_admins_controller.rb` |
| `event activities`, `group deleted-events` | `event_activities_controller.rb` |
| `oauth` | `oauth_applications_controller.rb`, `oauth_grants_controller.rb`, `oauth_admin_applications_controller.rb`, `oauth_controller.rb`, `../well_known_controller.rb` |
| `follow` / `block` / `message` | `follows_controller.rb`, `blocks_controller.rb`, `conversations_controller.rb` |
| `report` / `campaign` | `reports_controller.rb`, `campaigns_controller.rb`, `reviews_controller.rb` |
| `withdrawal admin-*refund-fee*` | `admin_refund_fees_controller.rb` |
| `service upload-image` | `uploads_controller.rb` |

**Gotchas learned from the API:**
- Group/venue/track "handle"-like fields are `name`, not `handle`; group's
  description field is `bio`, not `about`.
- Event `location` is not a free-text field — resolve a `place_id` via
  `place create` first (find-or-create by name), same for venues.
- `event update` cannot change `group_id` — moving an event between groups
  would escape the authorization already checked against its current group.
- `venue update`/`track update` cannot change `group_id` either.
- A group's `name` (slug) is set once at create; the backend refuses any
  change (`a group's handle cannot be changed`).
- `event update` cannot set status `cancelled`/`cancelling` — use
  `event cancel`, which answers 202 `{status: "cancelling"}` while refunds run.
- Ticket/coupon/role management (`manage_tickets?`) excludes speakers; event
  edits (`update?`) include them.
- OAuth access tokens (from `oauth token`) are accepted only by actions that
  declare `oauth_scope` (events, participants, event roles, social profiles);
  everywhere else they 401 like a bad JWT. The OAuth protocol endpoints use
  RFC 6749 errors and client credentials, never the saved session — except
  `oauth authorize`, which acts as the signed-in user.
- `Participant`/`Ticket`/`GroupInvite` IDs are all distinct id spaces from
  `User`/`Group` IDs — don't assume a "profile_id"-style param exists anymore;
  every write is scoped to the specific child record's own id.

## Configuration & Paths

- **Config file:** `~/.sola/config.json` — `{ "auth_token": "..." }`
- **Auto-created** on first `sola auth signin`.
- **Token caching:** 60-second in-memory cache in `config.js`.
- **`SOLA_API_URL`** env var overrides the base URL (default
  `https://api.sola.day`) — point it at a local `soon` dev server.

## Migrated from sails (context for anyone diffing old behavior)

This CLI was rewritten wholesale when the backend moved from `sails` to
`soon`. Every command, param name, and endpoint path changed — this wasn't a
find-and-replace, it's a from-scratch mapping against `soon`'s actual routes,
controllers, and Blueprinter output. Notable shape changes, if you're
wondering why something that used to work no longer does:

- No more `/profile/*` — it's `/users/*` now (`profile` command → `user`).
- No more `auth_token` query param — `Authorization: Bearer` header.
- No more `{result: "error", message}` — real HTTP status + `{error}`.
- No more numeric ids — TSID strings.
- `check-availability` (boolean) → `conflict` (returns the clashing event).
- `event join`/`cancel`/`approve_participant`/etc. moved out of `event` into
  a new `participant` command group, matching soon's own controller split.
- `venue`/`place` went from "public, no auth" (sails) to "auth required for
  every action" (soon) — a real behavior change, not a doc fix.

## Testing

**Manual testing of core flows:**
```bash
# Sign in (interactive)
node bin/sola.js auth signin --email test@example.com

# Sign in (non-interactive, two-step)
node bin/sola.js auth signin --email test@example.com --send-only
node bin/sola.js auth signin --email test@example.com --code AB12CD

# Public reads
node bin/sola.js group get --id solaverse
node bin/sola.js event list --group solaverse --limit 5
node bin/sola.js discover search --keyword solaverse

# JSON output for scripting
node bin/sola.js event list --group solaverse | jq '.data[].id'
```

There is no automated test suite — verification here is manual, against the
live API (read-only calls are safe to run anytime; be mindful before running
create/update/delete commands against production data).

## Notes for Future Work

- **No external storage:** tokens live only in `~/.sola/config.json`.
- **One dependency:** `yargs`; everything else is Node.js built-ins.
- **Bearer auth:** unlike the retired sails API, the token is a header, never
  a query/body param.
- **JSON-only output:** no table formatting or other output modes.
- **Streaming not supported:** uploads use `FormData` but read the whole file
  into memory first (fine for the 10MB cap `soon` enforces).

### Newer modules

`lib/api-forms.js`, `lib/api-community.js`, `lib/api-assets.js`, `lib/api-projects.js`, `lib/api-social-profiles.js` and `lib/api-social.js` hold the endpoint functions for the modules added after the rewrite (forms/teams/markers/…; discussion/polls/hackathons; badges/OAuth/payments/uploads; community projects; community profiles; follows/blocks/messages/reports/campaigns). `lib/api.js` re-exports them, so `import … from "../api.js"` still works. Updated against soon (main, df9a21c) on 2026-12-11; see COMMANDS.md index.
