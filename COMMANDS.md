# Commands (pilot)

All commands accept `--json`, `--api URL`, `--profile NAME` and `--help`. Times print in the event's timezone.
Only the pilot flow exists on this branch; the remaining legacy commands return as the v2 API covers them.

## auth

| Command | API | Notes |
|---|---|---|
| `sola auth signin --email E` | `POST /auth/email-codes`, `POST /auth/sessions` | Sends a code and prompts for it; without a terminal prints how to finish. |
| `sola auth signin --email E --send-only` | `POST /auth/email-codes` | Step 1 of a scripted sign-in. |
| `sola auth signin --email E --code C` | `POST /auth/sessions` | Step 2: completes with a code already received (does not send another). Saves `{api, token}` to the profile. |
| `sola auth whoami` | `GET /me` | |
| `sola auth signout` | `DELETE /auth/session` | Revokes the token server-side, then forgets it locally. |

## group

| Command | API | Notes |
|---|---|---|
| `sola group create --handle H [--name N] [--timezone TZ]` | `POST /groups` | Handle: 6-20 of `a-z 0-9 -`. `--name` is the API's `nickname`. You become owner. |
| `sola group get H` | `GET /groups/{handle}` | Shows your role when signed in. |
| `sola group events H` | `GET /groups/{handle}/events` | Events visible to you. |

## event

| Command | API | Notes |
|---|---|---|
| `sola event create --group H --title T --start TIME --end TIME [--timezone TZ] [--content C] [--max N]` | `POST /groups/{handle}/events` | See times below. `--max` is `max_participant`. |
| `sola event get ID` | `GET /events/{id}` | Includes what you may do (`viewer`). |
| `sola event join ID` (alias `register`) | `POST /events/{id}/registration` | Idempotent; `full` / `closed` are exit 1. |
| `sola event participants ID` | `GET /events/{id}/participants` | Everyone for organizers, attendees otherwise. |
| `sola event checkin ID --user USER_ID` (alias `check-in`) | `POST /events/{id}/participants/{user_id}/check-in` | Organizers; idempotent. |

**Times.** `--start`/`--end` accept an ISO time with an offset (`2026-12-20T10:00:00+08:00`, `...Z`), or a local
time `YYYY-MM-DD HH:mm[:ss]` read in `--timezone` (or, without it, the group's timezone). Local times that a DST
change skips are refused; ones it repeats resolve to the earlier instant. `--timezone` also sets the zone the event
is shown in (default: the group's). Fractions of a second are kept to the millisecond; finer digits are truncated.

## Changes from the legacy CLI (`main`)

- `group get H` takes the handle as an argument (was `--id`).
- Registration and check-in moved back under `event` (`event join`, `event checkin`); `participant ...` is gone.
- `auth signin --code` no longer sends a fresh code before verifying.
- Output is readable text by default; `--json` gives the raw API response.
- Config is per profile (`profiles.<name>.{api, token}`); env `SOLA_API` replaces `SOLA_API_URL`.
