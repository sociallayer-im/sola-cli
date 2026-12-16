# Commands

All commands accept `--json`, `--api URL`, `--profile NAME` and `--help`; `sola <group> <command> --help` lists every
option of a command. API paths below are relative to `/api/v2`. Every operation of the solax v2 OpenAPI document has a
command (a unit test checks this against `src/api/schema.d.ts`).

**Conventions.**

- Verbs: `list`, `get`, `create`, `update`, `delete`, plus the API's own actions (`join`, `approve`, `freeze`, ...).
  Ids and handles are positional arguments; everything else is a flag.
- Flag names are the API field names with `-` for `_` (a few are shortened: `--name` for `nickname`, `--user` for
  `user_id`, `--start`/`--end` for `start_time`/`end_time`, `--max` for `max_participant`). Only the flags given are sent,
  so `update` changes just those fields.
- Values: booleans are `true`/`false` (or `yes`/`no`), lists are comma-separated (`--tags a,b`), objects and arrays are
  JSON (`--social-links '{"github":"ada"}'`) or `@FILE` to read the JSON from a file. Give a negative number with `=`
  (`--start-shift=-3600`, `--longitude=-122.4`): `--longitude -122.4` reads `-122.4` as a flag.
- `--data JSON|@FILE` on every command that sends a JSON body: the request body as a JSON object; flags override its
  fields (a unit test checks every JSON-body operation of the API document). The exception is `upload image|file`,
  which sends the file as multipart form data (`--file PATH`).
  Use it for nested data and to clear a field (`--data '{"bio":null}'`). Required fields may come from either.
- Output: readable text by default (tables for lists, `key: value` rows for objects); `--json` prints the API response
  as is (`null` for an empty answer). Paged lists end with the flag for the next page (`More: --cursor X`).
  `group calendar`, `event calendar` and `group floor-plan-svg` print the document itself.
- Commands that need a session fail before any request when signed out. Exit codes: `0` ok, `1` API error, `2` usage.

**Times.** `--start`/`--end` accept an ISO time with an offset (`2026-12-20T10:00:00+08:00`, `...Z`), or a local
time `YYYY-MM-DD HH:mm[:ss]` read in `--timezone` (or, without it, the group's timezone). Local times that a DST
change skips are refused; ones it repeats resolve to the earlier instant. `--timezone` also sets the zone the event
is shown in (default: the group's). `event update`, `series create` and `venue conflict` also take a local time without
`--timezone`: the API reads it in the event's (or venue group's) zone. Fractions of a second are kept to the millisecond; finer digits are truncated.

## auth

| Command | API | Notes |
|---|---|---|
| `sola auth signin --email EMAIL [options]` | `POST /auth/email-codes`, `POST /auth/sessions` | Sign in with a one-time code sent by email; saves the session token to the config profile. |
| `sola auth signin-google --token TOKEN [options]` | `POST /auth/google-sessions` | Sign in with a Google OAuth access token; saves the session token to the config profile. |
| `sola auth nonce` | `GET /auth/siwe-nonce` | Mint a Sign-In with Ethereum nonce (put it in the EIP-4361 message you sign for `auth signin-wallet`). |
| `sola auth signin-wallet --message TEXT --signature HEX [options]` | `POST /auth/wallet-sessions` | Sign in with an Ethereum wallet (SIWE); saves the session token to the config profile. |
| `sola auth whoami` | `GET /me` | Show the signed-in user. |
| `sola auth signout` | `DELETE /auth/session` | Revoke the session token on the server and forget it locally. |

## me

| Command | API | Notes |
|---|---|---|
| `sola me get` | `GET /me` | Show your own profile, with your email, contact and settings. |
| `sola me update [options]` | `PATCH /me` | Edit your profile; only the fields given change. Clear a field with --data '{"bio":null}'. |
| `sola me add-email --email EMAIL [options]` | `POST /me/email-codes`, `POST /me/email` | Add an email to your account (for accounts that signed in with a wallet or WeChat). |
| `sola me groups [options]` | `GET /me/groups` | The groups you are a member of, oldest first. |
| `sola me invites` | `GET /me/invites` | Your open invites (accept with `sola invite accept ID`). |
| `sola me following [options]` | `GET /me/following` | Whom you follow, newest first. --target-ids checks a batch of users (comma-separated ids). |
| `sola me feed [options]` | `GET /me/feed` | Your follow feed: upcoming public events that people you follow attend. |
| `sola me registrations` | `GET /me/registrations` | Your registrations. |
| `sola me registration ID` | `GET /me/registrations/{id}` | One of your registrations. |
| `sola me team-events` | `GET /me/team-events` | Events you are on the team of. |
| `sola me form-submissions` | `GET /me/form-submissions` | Forms you filled: your submissions, newest first, with each form. |

## user

| Command | API | Notes |
|---|---|---|
| `sola user get ID` | `GET /users/{id}` | Show a profile by id or handle. |
| `sola user by-email --email TEXT` | `GET /users/by-email` | Find the account with this exact email (prints None. when there is none). |
| `sola user followers ID [options]` | `GET /users/{id}/followers` | Who follows a user, newest first. |
| `sola user following ID [options]` | `GET /users/{id}/following` | Whom a user follows, newest first. |
| `sola user follow-counts ID` | `GET /users/{id}/follow-counts` | A user's follow counts. |
| `sola user groups ID [options]` | `GET /users/{id}/groups` | A user's groups. |
| `sola user suggestions [options]` | `GET /users/suggestions` | People to follow. |
| `sola user role-candidates [options]` | `GET /users/role-candidates` | People to pick for an event role (Soda/Surf). |
| `sola user topics ID [options]` | `GET /users/{id}/topics` | A person's topics, newest first (Soda/Surf profile posts). |

## handle

| Command | API | Notes |
|---|---|---|
| `sola handle check NAME [options]` | `GET /handles/{name}` | Whether a handle can be taken (users and groups share handles), with alternatives when it cannot. |

## group

| Command | API | Notes |
|---|---|---|
| `sola group list [options]` | `GET /groups` | The group directory: groups that are not frozen, oldest first. |
| `sola group create --handle TEXT [options]` | `POST /groups` | Create a group; you become its owner. |
| `sola group get HANDLE` | `GET /groups/{handle}` | Show a group (and your role in it when signed in). |
| `sola group update HANDLE [options]` | `PATCH /groups/{handle}` | Change a group's settings (group managers, platform admins); only the fields given change. |
| `sola group delete HANDLE` | `DELETE /groups/{handle}` | Delete a group for good, with its events (the owner only; not a frozen group). |
| `sola group events HANDLE [options]` | `GET /groups/{handle}/events` | List a group's events as visible to you. |
| `sola group deleted-events HANDLE [options]` | `GET /groups/{handle}/deleted-events` | The group's deleted events, latest first (group managers). |
| `sola group calendar HANDLE` | `GET /groups/{handle}/calendar.ics` | The group's public events as iCalendar (printed as is; subscribe to the URL with webcal://). |
| `sola group email HANDLE --subject TEXT --content TEXT [options]` | `POST /groups/{handle}/emails` | Email the group's members (group managers). --test-recipient sends a preview to one address only. |
| `sola group followers HANDLE [options]` | `GET /groups/{handle}/followers` | Who follows a group, newest first. |
| `sola group freeze HANDLE` | `POST /groups/{handle}/freeze` | Freeze (archive) a group: the owner or a platform admin. |
| `sola group unfreeze HANDLE` | `DELETE /groups/{handle}/freeze` | Unfreeze a group (platform admins). |
| `sola group transfer HANDLE --user TEXT [options]` | `POST /groups/{handle}/owner-transfer` | Hand the group to a member: they become owner, you (the owner) a manager. |
| `sola group cities` | `GET /cities` | The city list groups pick from (Soda/Surf). |
| `sola group popup-cities` | `GET /popup-cities` | The pop-up cities: groups tagged `top` and not hidden or frozen, latest first. |
| `sola group popup-requests` | `GET /popup-city-requests` | Pending pop-up city requests, oldest first (platform admins). |
| `sola group popup-review HANDLE --decision approve|reject [options]` | `POST /groups/{handle}/popup-city-review` | Approve (adds `top`) or reject a group's pop-up city request (platform admins). |
| `sola group floor-plan HANDLE [options]` | `GET /groups/{handle}/floor-plan` | The group's floor plan and venues. |
| `sola group floor-plan-set HANDLE --floor-plan JSON|@FILE [options]` | `PUT /groups/{handle}/floor-plan` | Save the group's floor plan (group managers). |
| `sola group floor-plan-remove HANDLE` | `DELETE /groups/{handle}/floor-plan` | Remove the group's floor plan (group managers). |
| `sola group floor-plan-svg HANDLE [options]` | `GET /groups/{handle}/floor-plan/art.svg` | The static layer of the group's floor plan as SVG (printed as is). |
| `sola group partners HANDLE [options]` | `PUT /groups/{handle}/partners` | Set the group's partner groups (group managers): whose events and venues it shares. |
| `sola group schedule HANDLE [options]` | `GET /groups/{handle}/schedule` | The group's schedule: events overlapping a range of local dates (default: 30 days from today). |

## member

| Command | API | Notes |
|---|---|---|
| `sola member list HANDLE [options]` | `GET /groups/{handle}/members` | A group's roster: owners first, then managers, then members, by joining time. |
| `sola member add HANDLE --user TEXT [options]` | `POST /groups/{handle}/members` | Add a user to the group directly (group managers, platform admins). |
| `sola member update HANDLE ID [options]` | `PATCH /groups/{handle}/members/{id}` | Change a member's role, or your own event-submission mail preference. |
| `sola member remove HANDLE ID` (alias leave) | `DELETE /groups/{handle}/members/{id}` | Remove a member, or leave the group (your own membership id). |
| `sola member check HANDLE [options]` | `POST /groups/{handle}/member-check` | Is the person with this email or phone a valid member? (group managers, platform admins) |
| `sola member emails HANDLE [options]` | `POST /groups/{handle}/member-emails` | Members' verified email addresses by user id or handle (group managers, platform admins). |
| `sola member candidates HANDLE [options]` | `GET /groups/{handle}/invite-candidates` | Member picker: accounts by name or exact phone (Soda/Surf; group managers). |

## invite

| Command | API | Notes |
|---|---|---|
| `sola invite list HANDLE [options]` | `GET /groups/{handle}/invites` | A group's invites and join requests, newest first (group managers, platform admins). |
| `sola invite send HANDLE --to A,B [options]` | `POST /groups/{handle}/invites` | Invite people by handle, email, eth address, user id or mainland phone (group managers, platform admins). |
| `sola invite code HANDLE [options]` | `POST /groups/{handle}/invite-codes` | Create a reusable invite code (8 characters, 30 days; group managers, platform admins). |
| `sola invite redeem HANDLE --code TEXT [options]` | `POST /groups/{handle}/invite-codes/redeem` | Join a group with an invite code. |
| `sola invite request HANDLE` | `POST /groups/{handle}/join-requests` | Ask to join a group (managers approve with `sola invite approve ID`). |
| `sola invite get ID` | `GET /invites/{id}` | Show an invite. |
| `sola invite accept ID` | `POST /invites/{id}/accept` | Accept an invite (its recipient), or join with an invite code's link. |
| `sola invite approve ID` | `POST /invites/{id}/approve` | Approve a join request (group managers, platform admins). |
| `sola invite cancel ID` (alias revoke) | `DELETE /invites/{id}` | End an open invite or join request. |

## team

| Command | API | Notes |
|---|---|---|
| `sola team list HANDLE [options]` | `GET /groups/{handle}/teams` | A group's teams, highest `sort` first. |
| `sola team create HANDLE --name TEXT [options]` | `POST /groups/{handle}/teams` | Create a team (group managers, platform admins). |
| `sola team update ID [options]` | `PATCH /teams/{id}` | Change a team (group managers, platform admins). |
| `sola team delete ID` | `DELETE /teams/{id}` | Delete a team, even with members (nobody leaves the group). |
| `sola team members ID` | `GET /teams/{id}/members` | A team's members, in the order they were added. |
| `sola team add-member ID --user TEXT [options]` | `POST /teams/{id}/members` | Put a member of the group in the team (idempotent). |
| `sola team remove-member ID USER_ID` | `DELETE /teams/{id}/members/{user_id}` | Take someone out of the team (idempotent). |

## card

| Command | API | Notes |
|---|---|---|
| `sola card list HANDLE [options]` | `GET /groups/{handle}/social-profiles` | A group's community cards. |
| `sola card mine HANDLE` | `GET /groups/{handle}/social-profiles/mine` | Your card in a group (draft or not); None. when you have none. |
| `sola card save HANDLE [options]` | `PUT /groups/{handle}/social-profiles/mine` | Create or update your card in a group; only the fields given change. |
| `sola card delete-mine HANDLE` | `DELETE /groups/{handle}/social-profiles/mine` | Delete your card in a group. |
| `sola card get ID` | `GET /social-profiles/{id}` | Show one card. |
| `sola card delete ID` | `DELETE /social-profiles/{id}` | Delete a card (its author or a group manager). |
| `sola card hide ID` | `POST /social-profiles/{id}/hide` | Hide a card (group managers). |
| `sola card unhide ID` | `POST /social-profiles/{id}/unhide` | Show a hidden card again (group managers). |

## event

| Command | API | Notes |
|---|---|---|
| `sola event list [options]` | `GET /events` | Events listed for you, across groups (filters combine). |
| `sola event create --group HANDLE --title TITLE --start TIME --end TIME [options]` | `POST /groups/{handle}/events` | Create an event in a group you manage. |
| `sola event get ID` | `GET /events/{id}` | Show an event and what you may do with it. |
| `sola event update ID [options]` | `PATCH /events/{id}` | Edit an event; only the fields given change. |
| `sola event cancel ID` | `POST /events/{id}/cancel` | Cancel an event (registrants are told). |
| `sola event days --start-date TEXT --end-date TEXT [options]` | `GET /events/days` | The local dates that have listed events in a window (the schedule day strip). |
| `sola event tags [options]` | `GET /events/tag-suggestions` | Tags of publicly discoverable events containing the text, most used first. |
| `sola event import --url TEXT [options]` | `POST /event-imports` | Read an external (Luma) event into fields for `event create` (nothing is created). |
| `sola event calendar ID` | `GET /events/{id}/calendar.ics` | The event as an iCalendar file (printed as is). |
| `sola event activities ID [options]` | `GET /events/{id}/activities` | The event's change history, latest first (organizers). |
| `sola event email-recipients ID` | `GET /events/{id}/email-recipients` | How many registrants each email audience reaches (organizers). |
| `sola event email ID --subject TEXT --content TEXT [options]` | `POST /events/{id}/emails` | Email the event's registrants (organizers). --test true sends only to your own email. |
| `sola event track ID --track TEXT [options]` | `PUT /events/{id}/track` | Move an event into a program (track), or out of any with --track none. |
| `sola event join ID [options]` (alias register) | `POST /events/{id}/registration` | Register yourself for an event (idempotent: joining again shows the existing registration). `--answers` answers the event's application form (see `event-form`). |
| `sola event rsvp ID PARTICIPANT_ID --status attending|maybe|cancelled [options]` | `PATCH /events/{id}/participants/{participant_id}` | Change your own registration: attending, maybe or cancelled; `--answers` when re-joining an event with an application form. |
| `sola event participants ID [options]` | `GET /events/{id}/participants` | List an event's participants (everyone for those who run it, otherwise those attending). |
| `sola event approve ID PARTICIPANT_ID` | `POST /events/{id}/participants/{participant_id}/approve` | Approve an application (organizers). |
| `sola event reject ID PARTICIPANT_ID [options]` | `POST /events/{id}/participants/{participant_id}/reject` | Reject an application or a waitlisted registration (organizers); --reason is mailed to them. |
| `sola event withdraw ID PARTICIPANT_ID` (alias remove-participant) | `DELETE /events/{id}/participants/{participant_id}` | Withdraw your registration, or remove anyone's (organizers). It becomes cancelled. |
| `sola event checkin ID --user USER_ID` (alias check-in) | `POST /events/{id}/participants/{user_id}/check-in` | Check a registered participant in (event organizers; idempotent). |
| `sola event team-checkin ID USER_ID` | `POST /events/{id}/team/{user_id}/check-in` | Check in an event team member (Soda/Surf; owner or role holders; idempotent). |
| `sola event star ID` | `PUT /events/{id}/star` | Star an event (idempotent). |
| `sola event unstar ID` | `DELETE /events/{id}/star` | Unstar an event (idempotent). |
| `sola event discussion ID [options]` | `GET /events/{id}/discussion` | A page of an event's discussion topics (Soda/Surf). |
| `sola event discuss ID --content TEXT [options]` | `POST /events/{id}/discussion` | Post in an event's discussion (Soda/Surf); --sync-to-community also lists it in the group's forum. |

## event-role

| Command | API | Notes |
|---|---|---|
| `sola event-role list ID` | `GET /events/{id}/roles` | The event's hosts, co-hosts, speakers and judges. |
| `sola event-role add ID --role TEXT [options]` | `POST /events/{id}/roles` | Add a role: an account (--user), a group (--group-id), or someone by --email or just a --name. |
| `sola event-role update ID ROLE_ID [options]` | `PATCH /events/{id}/roles/{role_id}` | Change a role's kind, name or image. |
| `sola event-role remove ID ROLE_ID` | `DELETE /events/{id}/roles/{role_id}` | Remove a role. |

## series

| Command | API | Notes |
|---|---|---|
| `sola series create HANDLE --title TEXT --start TIME --end TIME --interval day|week|month --count N [options]` | `POST /groups/{handle}/event-series` | Create a recurring series: --count events, one every --interval, the first at --start/--end. |
| `sola series get ID` | `GET /event-series/{id}` | A series and its occurrences you may see. |
| `sola series update ID [options]` | `PATCH /event-series/{id}` | Edit every occurrence, or --from one occurrence on. Move times with --start-shift/--end-shift (seconds). |
| `sola series cancel ID [options]` | `POST /event-series/{id}/cancel` | Cancel every occurrence, or --from one occurrence on. |

## venue

| Command | API | Notes |
|---|---|---|
| `sola venue list HANDLE [options]` | `GET /groups/{handle}/venues` | A group's venues (not archived). |
| `sola venue create HANDLE --name TEXT [options]` | `POST /groups/{handle}/venues` | Create a venue in a group (group managers). |
| `sola venue get ID` | `GET /venues/{id}` | Show a venue (archived ones too). |
| `sola venue update ID [options]` | `PATCH /venues/{id}` | Change a venue (group managers); only the fields given change. |
| `sola venue delete ID` (alias archive) | `DELETE /venues/{id}` | Remove (archive) a venue (group managers). |
| `sola venue availability ID --availabilities JSON|@FILE [options]` | `PUT /venues/{id}/availability` | Replace a venue's opening hours (group managers); [] means open 7x24. |
| `sola venue conflict ID --start TIME --end TIME [options]` | `GET /venues/{id}/conflict` | Whether the venue can take an event at a time (opening hours, bookings, programs). |

## place

| Command | API | Notes |
|---|---|---|
| `sola place list [options]` | `GET /places` | Saved places, newest first. |
| `sola place save --name TEXT [options]` | `POST /places` | Save a place (or find the one already saved); use its id for venues, markers and events. |
| `sola place lookup QUERY [options]` | `GET /places/lookup` | Find places with Amap: a pasted Amap link, or keywords near a city. |
| `sola place search Q` | `GET /places/search` | Saved places whose name or address contains the text (at most 20). |
| `sola place get ID` | `GET /places/{id}` | Show a saved place. |

## marker

| Command | API | Notes |
|---|---|---|
| `sola marker list [options]` | `GET /markers` | Markers of your groups, newest first. |
| `sola marker group HANDLE [options]` | `GET /groups/{handle}/markers` | A group's map markers, newest first. |
| `sola marker create HANDLE --title TEXT --place TEXT [options]` | `POST /groups/{handle}/markers` | Put a marker on a group's map (valid members; you own it). |
| `sola marker get ID` | `GET /markers/{id}` | Show a map marker. |
| `sola marker update ID [options]` | `PATCH /markers/{id}` | Change a marker (its owner or a group manager). |
| `sola marker delete ID` | `DELETE /markers/{id}` | Delete a marker for good (its owner or a group manager). |

## track

| Command | API | Notes |
|---|---|---|
| `sola track list HANDLE` | `GET /groups/{handle}/tracks` | A group's programs (tracks) you may see. |
| `sola track create HANDLE --title TEXT [options]` | `POST /groups/{handle}/tracks` | Create a program (track) in a group (group managers). |
| `sola track get ID` | `GET /tracks/{id}` | Show a program (track) and its managers. |
| `sola track update ID [options]` | `PATCH /tracks/{id}` | Change a program (track) (group managers). |
| `sola track delete ID` | `DELETE /tracks/{id}` | Delete a program (track); its events stay, outside any track. |

## follow

| Command | API | Notes |
|---|---|---|
| `sola follow add [options]` | `POST /follows` | Follow a user (--user) or a group (--group). Following again is a no-op. |
| `sola follow remove ID` (alias unfollow) | `DELETE /follows/{id}` | Unfollow, by the follow id (see `sola follow list`). |
| `sola follow list [options]` | `GET /me/following` | Whom you follow (same as `sola me following`). |

## block

| Command | API | Notes |
|---|---|---|
| `sola block list [options]` | `GET /blocks` | Your blocks, newest first. |
| `sola block add --user TEXT [options]` | `POST /blocks` | Block a user (also ends follows both ways). |
| `sola block remove ID` (alias unblock) | `DELETE /blocks/{id}` | Unblock, by the block id (see `sola block list`). |

## search

| Command | API | Notes |
|---|---|---|
| `sola search all KEYWORD [options]` (alias query) | `GET /search` | Search public events (by title), groups and users. Without --type: the first few of each kind. |
| `sola search suggest KEYWORD` | `GET /search/suggest` | Typeahead: up to 5 events, groups and users. |
| `sola search click --search-id TEXT --type event|group|user --position N [options]` | `POST /search/click` | Record which result a search led to (only the first click of a search is kept). |
| `sola search discover` | `GET /discover` | The discover page: featured groups, pop-up cities, pinned communities and the next public events. |

## upload

| Command | API | Notes |
|---|---|---|
| `sola upload image --file PATH` | `POST /uploads/images` | Upload an image (PNG, JPEG, GIF or WebP, at most 10 MB); prints its URL. |
| `sola upload file --file PATH` | `POST /uploads/files` | Upload a document or an image (PDF, text, CSV, ZIP, Office, images; at most 10 MB); prints its URL. |

## ticket

| Command | API | Notes |
|---|---|---|
| `sola ticket list ID` | `GET /events/{id}/tickets` | An event's ticket types (on sale or listed; ticket managers see all). |
| `sola ticket create ID --title TEXT [options]` | `POST /events/{id}/tickets` | Create a ticket type with its prices (event owner, hosts, co-hosts, group managers). |
| `sola ticket update ID TICKET_ID [options]` | `PATCH /events/{id}/tickets/{ticket_id}` | Change a ticket type; --prices replaces the list (keep a price by its id). --total-quantity counts sold units. |
| `sola ticket delete ID TICKET_ID` | `DELETE /events/{id}/tickets/{ticket_id}` | Remove a ticket type: retired (inactive) when it has orders or a waitlist, else deleted. |
| `sola ticket group-types HANDLE` | `GET /groups/{handle}/tickets` | A group's pass and membership-card tickets. |
| `sola ticket quote ID [options]` | `GET /ticket-prices/{id}/quote` | Price preview of a price with a coupon code. |

## order

| Command | API | Notes |
|---|---|---|
| `sola order create ID TICKET_ID [options]` | `POST /events/{id}/tickets/{ticket_id}/orders` | Order a ticket: free ones succeed at once, paid ones hold a unit for 35 minutes. `--answers` answers the event's application form. |
| `sola order get ID` | `GET /orders/{id}` | Show an order with refunds, history and cancellation terms. |
| `sola order cancel ID` | `POST /orders/{id}/cancel` | Abandon your unpaid order (stock and coupon come back). |
| `sola order pay ID [options]` | `POST /orders/{id}/payment` | Start paying your order: prints the checkout URL / WeChat or PayHub data. |
| `sola order report-tx ID --txhash TEXT [options]` | `POST /orders/{id}/transaction` | Report the crypto transaction you broadcast (keeps the hold while it is mined). |
| `sola order verify ID [options]` | `POST /orders/{id}/verify` | Confirm payment: a crypto transaction is verified on chain; card and WeChat are asked of the provider. |
| `sola order list ID [options]` | `GET /events/{id}/orders` | An event's orders (event owner and group managers). |
| `sola order mine ID` | `GET /events/{id}/orders/mine` | Your orders on an event. |
| `sola order summary ID` | `GET /events/{id}/orders/summary` | An event's revenue by rail and currency (WeChat: withdrawable after 4%). |
| `sola order all-mine` | `GET /me/orders` | All your orders, newest first. |
| `sola order restricted` | `GET /me/orders/restricted` | Your paid orders on private-track events you can no longer see. |
| `sola order refund ID [options]` | `POST /orders/{id}/refunds` | Refund a card or WeChat order (event owner, group managers); default amount: what is left. |
| `sola order refund-offline ID [options]` | `POST /orders/{id}/offline-refund` | Mark a paid crypto order refunded outside the system (event owner, group managers); no provider call. |
| `sola order self-cancel ID` | `POST /orders/{id}/self-cancel` | Cancel your own ticket before the deadline (paid ones are refunded). |
| `sola order refund-requests ID` | `GET /orders/{id}/refund-requests` | An order's exit-and-refund requests. |
| `sola order request-refund ID [options]` | `POST /orders/{id}/refund-requests` | Ask to leave the event and be refunded (before it starts). |
| `sola order reject-request ID --reason TEXT [options]` | `POST /refund-requests/{id}/reject` | Reject an exit-and-refund request, with a reason. |
| `sola order approve-request ID` | `POST /refund-requests/{id}/approve` | Approve an exit-and-refund request: the rest of the order is refunded. |

## coupon

| Command | API | Notes |
|---|---|---|
| `sola coupon list ID` | `GET /events/{id}/coupons` | An event's coupons (ticket managers). |
| `sola coupon create ID [options]` | `POST /events/{id}/coupons` | Create a coupon (code generated when left out). |
| `sola coupon get ID` | `GET /coupons/{id}` | A coupon and the orders that used it. |
| `sola coupon update ID [options]` | `PATCH /coupons/{id}` | Change a coupon. |
| `sola coupon delete ID` | `DELETE /coupons/{id}` | Remove a coupon (kept for its orders). |
| `sola coupon lookup ID --code TEXT` | `GET /events/{id}/coupons/lookup` | Find a coupon of an event by code. |

## waitlist

| Command | API | Notes |
|---|---|---|
| `sola waitlist join ID TICKET_ID` | `POST /events/{id}/tickets/{ticket_id}/waitlist` | Join a sold-out ticket's waitlist. |
| `sola waitlist leave ID TICKET_ID` | `DELETE /events/{id}/tickets/{ticket_id}/waitlist` | Leave a ticket's waitlist. |
| `sola waitlist list ID` | `GET /events/{id}/waitlist` | An event's ticket waitlist, first come first (organizers). |
| `sola waitlist remove ID ENTRY_ID` | `DELETE /events/{id}/waitlist/{entry_id}` | Remove someone from the waitlist (organizers). |

## pass

| Command | API | Notes |
|---|---|---|
| `sola pass event HANDLE --event TEXT [options]` | `PUT /groups/{handle}/pass-event` | Designate the group's pass event; --require-pass makes joining the group's events need a pass. |
| `sola pass defaults HANDLE TICKET_ID --tracks A,B [options]` | `PUT /groups/{handle}/tickets/{ticket_id}/pass-defaults` | A pass ticket's default private tracks and administrator-import-only switch. |
| `sola pass grant HANDLE --emails A,B --tickets A,B [options]` | `POST /groups/{handle}/passes/grants` | Grant passes by email (unknown emails claim them on sign-in). |
| `sola pass update HANDLE USER_ID [options]` | `PATCH /groups/{handle}/members/{user_id}/passes` | Grant pass tickets to, or revoke passes (order ids) from, a member. |
| `sola pass lookup HANDLE --emails A,B [options]` | `POST /groups/{handle}/passes/lookup` | The valid passes of up to 100 emails. |
| `sola pass track-access HANDLE --track TEXT --passes A,B --op grant|revoke [options]` | `POST /groups/{handle}/passes/track-access` | Grant or revoke a private track on passes. |

## admin

| Command | API | Notes |
|---|---|---|
| `sola admin refund-fee-rules [options]` | `GET /admin/refund-fee-rules` | Groups and their WeChat refund fee rule (platform admins). |
| `sola admin set-refund-fee-rule ID --mode none|organizer|buyer [options]` | `PUT /admin/groups/{id}/refund-fee-rule` | Set a group's WeChat refund fee rule (platform admins). |

## Changes from the legacy CLI (`main`)

- `group get H` takes the handle as an argument (was `--id`).
- Registration and check-in moved back under `event` (`event join`, `event checkin`); `participant ...` is gone.
- `auth signin --code` no longer sends a fresh code before verifying.
- Output is readable text by default; `--json` gives the raw API response.
- Config is per profile (`profiles.<name>.{api, token}`); env `SOLA_API` replaces `SOLA_API_URL`.
- `campaign`, `hackathon`, `hackathon-project`, `project` and `oauth` take ids as arguments (was `--id`, `--review`,
  `--hackathon`, `--group`); booleans take a value (`--recruiting true`, `oauth app-create --confidential false` for
  `--public`, `oauth admin-app-review --reviewed false` for `--no-reviewed`); `campaign --cover-url` and `--group`
  replace `--featured-image-url` and `--group-id`; `oauth apps` is `oauth app-list` (alias kept);
  `oauth app-create` without `--credentials-out` prints the secret instead of refusing.

## payment, stripe

| Command | API | Notes |
|---|---|---|
| `sola payment settings` | `GET /payment-settings` | Which payment rails this deployment has (Stripe keys, WeChat Pay merchant, crypto). |
| `sola stripe list` | `GET /stripe-settings` | Your Stripe keys (masked), with how many ticket prices use each. |
| `sola stripe create --secret-key TEXT [options]` | `POST /stripe-settings` | Connect a Stripe key (sk_… or rk_…); Stripe validates it and a webhook endpoint is created. The key is redacted from anything printed. |
| `sola stripe update ID [options]` | `PATCH /stripe-settings/{id}` | Rename a key, or rotate it in place with `--secret-key` (refused while orders still need the old one). |
| `sola stripe retry-webhook ID` | `POST /stripe-settings/{id}/retry-webhook` | Turn on instant confirmation: create the webhook endpoint the key was saved without. |
| `sola stripe delete ID` | `DELETE /stripe-settings/{id}` | Remove a key (refused while orders still need it). |
| `sola stripe for-event ID` | `GET /events/{id}/stripe-settings` | The keys an event's card prices may charge to (organizers only). |

## withdrawal

| Command | API | Notes |
|---|---|---|
| `sola withdrawal groups` | `GET /payouts/groups` | The groups you manage, each with its WeChat Pay balance. |
| `sola withdrawal balance HANDLE` | `GET /groups/{handle}/payouts/balance` | A group's WeChat Pay balance, explained. |
| `sola withdrawal list HANDLE` | `GET /groups/{handle}/withdrawals` | Every withdrawal request against the group's pool, newest first. |
| `sola withdrawal create HANDLE --bank TEXT --account TEXT --holder TEXT` | `POST /groups/{handle}/withdrawals` | Ask for the whole available balance to be paid out. |
| `sola withdrawal admin-list [--status pending\|completed\|rejected]` | `GET /admin/withdrawals` | Every request (platform admins). |
| `sola withdrawal admin-get ID` | `GET /admin/withdrawals/{id}` | One request with its bank details (platform admins). |
| `sola withdrawal admin-update ID --status completed\|rejected [--note TEXT]` | `PATCH /admin/withdrawals/{id}` | Mark paid or reject (platform admins). |

## ticket wechat-cashier

| Command | API | Notes |
|---|---|---|
| `sola ticket wechat-cashier ID` | `POST /orders/{id}/payment` (`mode: cashier`) | A signed link (10 minutes) to pay your WeChat order in WeChat; outside WeChat the page shows it as a QR code. |
| `sola ticket wechat-cashier-prepay --token T --code C` | `POST /wechat-cashier/prepay` | The cashier page's call: the JSAPI prepay for the WeChat user of an authorize code. |

## notification

| Command | API | Notes |
|---|---|---|
| `sola notification list [--limit N] [--cursor TEXT]` | `GET /notifications` | Your notifications, newest first (`--cursor` is the `before` of the API). |
| `sola notification summary` | `GET /notifications/summary` | Your unread count and open tasks. |
| `sola notification tasks [--page N] [--limit N]` | `GET /notifications/tasks` | Your to-do list, oldest first (Soda/Surf). |
| `sola notification read [--ids A,B] [--all true]` | `POST /notifications/mark-read` | Mark notifications read. |
| `sola notification read-all` | `POST /notifications/mark-all-read` | Mark every notification of yours read. |
| `sola notification review ID` | `GET /notifications/{id}/review` | A review receipt's detail (Soda/Surf). |

## event-review

| Command | API | Notes |
|---|---|---|
| `sola event-review list [--group ID]` | `GET /event-reviews` | Events waiting for your review (groups you own or manage), soonest first. |
| `sola event-review approve ID` | `POST /events/{id}/approve` | Publish an event waiting for review; the owner is told and mailed. |
| `sola event-review reject ID [--reason TEXT]` | `POST /events/{id}/reject` | Turn it down: it is cancelled; the reason is told to the owner. |

## platform-admin

| Command | API | Notes |
|---|---|---|
| `sola platform-admin list [--limit N] [--offset N]` | `GET /platform-admins` | Every platform admin, oldest first (platform admins). |
| `sola platform-admin add --user TEXT` | `POST /platform-admins` | Make an account (id or handle) a platform admin (idempotent). |
| `sola platform-admin remove ID` | `DELETE /platform-admins/{id}` | Take platform admin rights away (not your own, not the last admin's). |

## conversation, message

Who may message you: `sola me update --dm-policy everyone|community|following|nobody --dm-email true|false`.

| Command | API | Notes |
|---|---|---|
| `sola conversation list [--box inbox\|requests] [--page N]` | `GET /conversations` | Your conversations, latest message first, 20 a page. |
| `sola conversation unread` | `GET /conversations/unread-count` | Unread inbox messages and request conversations. |
| `sola conversation start --to TEXT --body TEXT` | `POST /conversations` | Message someone (starts or continues the conversation). |
| `sola conversation get ID` | `GET /conversations/{id}` | One of your conversations, with whether you may send. |
| `sola conversation delete ID` | `DELETE /conversations/{id}` | Clear the conversation for you only. |
| `sola conversation messages ID [--before ID] [--after ID]` | `GET /conversations/{id}/messages` | Messages, oldest first, 30 a page. |
| `sola conversation send ID --body TEXT` | `POST /conversations/{id}/messages` | Send a message in the conversation. |
| `sola conversation read ID` | `POST /conversations/{id}/read` | Mark it read (the other side never sees it). |
| `sola conversation accept ID` | `POST /conversations/{id}/accept` | Move a request into your inbox. |
| `sola conversation mute ID` / `unmute ID` | `POST` / `DELETE /conversations/{id}/mute` | Mute (out of the unread count and the digest) or unmute. |
| `sola conversation permission USER` | `GET /users/{id}/dm-permission` | May you message this person (id or handle)? |
| `sola message report ID [--reason TEXT]` | `POST /messages/{id}/reports` | Report the other side's message in one of your conversations. |
| `sola message context ID` | `GET /messages/{id}/context` | A reported message, the 20 before it and both participants (platform admins). |

## report, content-report

| Command | API | Notes |
|---|---|---|
| `sola report create --target-type TEXT --reason TEXT [--target-id TEXT]` | `POST /reports` | Report a user, event, group, comment, ... (not a message: `message report`). |
| `sola report list [--status open\|resolved\|dismissed] [--page N] [--limit N]` | `GET /reports` | Reports, newest first (platform admins). |
| `sola report resolve ID --status resolved\|dismissed [--note TEXT]` | `POST /reports/{id}/resolve` | Mark a report resolved or dismissed (platform admins). |
| `sola content-report create --target-type Event\|Topic --target-id TEXT --reason TEXT` | `POST /content-reports` | Report an event (or topic) you can see (Soda/Surf). |
| `sola content-report admin-list [--status pending\|reviewed] [--page N]` | `GET /admin/content-reports` | Content reports, newest first (platform admins). |
| `sola content-report review ID --decision dismiss\|hide --note TEXT` | `POST /admin/content-reports/{id}/review` | Review a pending report once: dismiss it or hide the content. |
| `sola content-report restore ID --note TEXT` | `POST /admin/content-reports/{id}/restore` | Restore what a hide took down, once. |

## badge-class, voucher, badge, remember

| Command | API | Notes |
|---|---|---|
| `sola badge-class list [options]` | `GET /badge-classes` | Badge classes, newest first (`--group`, `--group-id`, `--type`, `--creator`). |
| `sola badge-class get ID` | `GET /badge-classes/{id}` | A badge class. |
| `sola badge-class create --title TEXT [options]` | `POST /badge-classes` | Create a personal class, or a group one with `--group-id` (group managers). |
| `sola badge-class for-user USER [options]` | `GET /users/{id}/badge-classes` | The badge classes of a user's groups. |
| `sola badge-class invites ID` | `GET /badge-classes/{id}/invites` | The open invites of a class's group (group managers). |
| `sola badge-class send ID [options]` | `POST /badge-classes/{id}/vouchers` | Send a badge: one code voucher (default), or one voucher per `--receivers` entry (`--receiver-type user\|address\|email`). |
| `sola voucher list [--sender TEXT] [--group TEXT] [options]` | `GET /vouchers` | Active vouchers, newest first. |
| `sola voucher get ID` | `GET /vouchers/{id}` | A voucher with the badges it gave. |
| `sola voucher code ID` | `GET /vouchers/{id}/code` | A code voucher's code (the sender or a group manager). |
| `sola voucher revoke ID` | `POST /vouchers/{id}/revoke` | Revoke a voucher. |
| `sola voucher reject ID` | `POST /vouchers/{id}/reject` | Turn down a voucher sent to you. |
| `sola voucher use ID [--code TEXT]` (alias `redeem`) | `POST /vouchers/{id}/use` | Redeem a voucher; you get the badge. |
| `sola badge list [options]` | `GET /badges` | Minted badges, newest first (`--owner`, `--user` with `--owned`/`--created`, `--class`). |
| `sola badge get ID` | `GET /badges/{id}` | A badge. |
| `sola badge update ID --display normal\|hidden\|pinned` | `PATCH /badges/{id}` | How you show a badge you hold. |
| `sola badge transfer ID --to TEXT` | `POST /badges/{id}/transfer` | Give a badge you hold to someone (transferable classes). |
| `sola badge burn ID` | `POST /badges/{id}/burn` | Burn a badge you hold. Final. |
| `sola badge swap-code ID` | `POST /badges/{id}/swap-code` | A swap token for a badge you hold (valid 30 days). |
| `sola badge swap ID --swap-token TEXT` | `POST /badges/{id}/swap` | Swap your badge with the one the token names. |
| `sola remember meta` | `GET /remember/meta` | The remember class and how many joiners a mint needs. |
| `sola remember create --class TEXT [options]` | `POST /remember` | Start a remember (you are its first joiner). |
| `sola remember get ID` | `GET /remember/{id}` | Who joined, whether it is minted. |
| `sola remember join ID` / `cancel ID` | `POST /remember/{id}/join`, `/cancel` | Join, or leave before it is minted. |
| `sola remember mint ID` | `POST /remember/{id}/mint` | Mint: one badge per joiner (its creator, at least 2 joiners). |
| `sola remember related-groups --users A,B` | `GET /remember/related-groups` | Pop-up cities the users attended events in. |
## Discussion, polls and forms

Group forums (`board`, `topic`, `reply`), `comment`s, stars (`event|topic|reply star`), the Soda/Surf event
discussion (`event discussion|discuss`, `user topics`), group `poll`s, and forms (`event-form` for an event's
application form, `form` for standalone ones). The forum and polls answer 404 where the site or the group has them
off.

- `poll create|update --options`: titles `A,B,C`, or JSON (`'["A, with a comma","B"]'`, `@FILE`); on update the list
  is the whole set, so keep an option (and its votes) by its id: `'[{"id":"OPTION","title":"A"},"New"]'`.
  `--groups`/`--teams` limit who may vote (`none`: back to the group's members). `--close-at` is a time like `--start`
  (`--timezone` for a local one; `none` clears it).
- `poll vote`: exactly one of `--option ID` (single choice), `--options ID,ID` (multiple choice: the whole set) and
  `--value N` (number poll). Option ids are shown by `poll get`.
- `--fields` (`event-form save`, `form create|update`): the whole list of questions as JSON; a bare string is a text
  question: `'["Name", {"label":"Size","field_type":"select","options":["S","M"],"required":true}]'`. Keep a question
  and its answers by its `id`; one left out is deleted with every answer to it.
- `--answers` (`form submit`, `event-form answer|fill`, `event join`, `order create`): JSON by question id,
  `'{"FIELD":"text","FIELD2":["choice","choice"]}'` (several choices are sent as `a|b`), or the API's
  `[{"field_id":"FIELD","value":"text"}]`.
- `poll export` and `form export` print the CSV as is (with its byte order mark): `sola form export FORM > answers.csv`.

## board

| Command | API | Notes |
|---|---|---|
| `sola board list HANDLE [options]` | `GET /groups/{handle}/boards` | The boards of a group's forum you may see. |
| `sola board create HANDLE --name TEXT [options]` | `POST /groups/{handle}/boards` | Create a board (group managers). |
| `sola board update ID [options]` | `PATCH /boards/{id}` | Change a board (group managers); --teams replaces its teams. |
| `sola board delete ID` | `DELETE /boards/{id}` | Delete a board that never had a topic (group managers; archive it otherwise). |

## topic

| Command | API | Notes |
|---|---|---|
| `sola topic list HANDLE [options]` | `GET /groups/{handle}/topics` | A page of a group's topics: pinned first, then last active (or --collection newest\|unanswered). |
| `sola topic create ID --title TEXT [options]` (alias post) | `POST /boards/{id}/topics` | Post a topic in a board. |
| `sola topic get ID` | `GET /topics/{id}` | Show a topic with its content. |
| `sola topic update ID [options]` | `PATCH /topics/{id}` | Change a topic: its author the text, a manager the board (--board, within the group). |
| `sola topic delete ID` | `DELETE /topics/{id}` | Delete a topic (its author or a manager; managers may restore it). |
| `sola topic restore ID` | `POST /topics/{id}/restore` | Restore a deleted topic (managers). |
| `sola topic pin ID` | `POST /topics/{id}/pin` | Pin a topic (managers). |
| `sola topic unpin ID` | `DELETE /topics/{id}/pin` | Unpin a topic (managers). |
| `sola topic lock ID` | `POST /topics/{id}/lock` | Lock a topic: no more replies (its author or a manager). |
| `sola topic unlock ID` | `DELETE /topics/{id}/lock` | Unlock a topic (its author or a manager; one a manager locked: managers only). |
| `sola topic flag ID [options]` | `POST /topics/{id}/flag` | Hide a topic from all but its author and managers (managers). |
| `sola topic unflag ID` | `DELETE /topics/{id}/flag` | Show a hidden topic again (managers). |
| `sola topic star ID` | `PUT /topics/{id}/star` | Star a topic (idempotent). |
| `sola topic unstar ID` | `DELETE /topics/{id}/star` | Unstar a topic (idempotent). |

## reply

| Command | API | Notes |
|---|---|---|
| `sola reply list ID [options]` | `GET /topics/{id}/replies` | A page of a topic's replies, oldest first. |
| `sola reply create ID --content TEXT [options]` (alias post) | `POST /topics/{id}/replies` | Reply to a topic (--reply-to quotes another reply of the same topic). |
| `sola reply update ID [options]` | `PATCH /replies/{id}` | Change a reply's content (its author, while the topic is not locked). |
| `sola reply delete ID` | `DELETE /replies/{id}` | Delete a reply (its author or a manager; managers may restore it). |
| `sola reply restore ID` | `POST /replies/{id}/restore` | Restore a deleted reply (managers). |
| `sola reply flag ID [options]` | `POST /replies/{id}/flag` | Hide a reply from all but its author and managers (managers). |
| `sola reply unflag ID` | `DELETE /replies/{id}/flag` | Show a hidden reply again (managers). |
| `sola reply star ID` | `PUT /replies/{id}/star` | Star a reply (idempotent). |
| `sola reply unstar ID` | `DELETE /replies/{id}/star` | Unstar a reply (idempotent). |

## comment

| Command | API | Notes |
|---|---|---|
| `sola comment list [options]` | `GET /comments` | A page of comments of one kind, newest first (by item and/or author). |
| `sola comment create --kind TEXT --item-type TEXT --item TEXT [options]` (alias add) | `POST /comments` | Comment on an event, group, topic or reply (a feedback mails the event owner). |
| `sola comment delete ID` | `DELETE /comments/{id}` | Remove a comment (its author, the item's managers, platform admins). |

## poll

| Command | API | Notes |
|---|---|---|
| `sola poll list HANDLE [options]` | `GET /groups/{handle}/polls` | A page of a group's polls, newest first. |
| `sola poll get ID` | `GET /polls/{id}` | Show a poll as you see it (options with ids, counts if shown, your vote). |
| `sola poll create HANDLE --title TEXT [options]` | `POST /groups/{handle}/polls` | Create a poll in a group (by the group's can_create_poll; managers always). |
| `sola poll update ID [options]` | `PATCH /polls/{id}` | Change a poll (its author). --options is the full list: keep an option by its id (JSON), or its votes go. |
| `sola poll delete ID` | `DELETE /polls/{id}` | Delete a poll (its author or a manager; managers may restore it). |
| `sola poll vote ID [options]` | `PUT /polls/{id}/vote` | Vote, replacing your previous vote. Option ids are in `sola poll get`. |
| `sola poll retract ID` (alias unvote) | `DELETE /polls/{id}/vote` | Withdraw your vote. |
| `sola poll close ID` | `POST /polls/{id}/close` | Close a poll now, no mail (its author or a manager). |
| `sola poll flag ID [options]` | `POST /polls/{id}/flag` | Hide a poll from all but its author and managers (managers). |
| `sola poll unflag ID` | `DELETE /polls/{id}/flag` | Show a flagged poll again (managers). |
| `sola poll restore ID` | `POST /polls/{id}/restore` | Bring back a deleted poll (managers). |
| `sola poll export ID [options]` | `GET /polls/{id}/export` | The poll as CSV, printed as is (its author or a manager); --by voter needs who-chose-what access. |

## event-form

| Command | API | Notes |
|---|---|---|
| `sola event-form get ID` | `GET /events/{id}/form` | An event's application form with its questions (None: no form). |
| `sola event-form save ID --fields JSON\|@FILE [options]` (alias set) | `PUT /events/{id}/form` | Save an event's application form, created on the first save (operations level). --fields is the whole list. |
| `sola event-form detach ID` (alias delete) | `DELETE /events/{id}/form` | Detach an event's form; the form and its answers stay (operations level). |
| `sola event-form submissions ID` | `GET /events/{id}/form/submissions` | Every submission to an event's form, oldest first, with contact details (operations level). |
| `sola event-form mine ID` | `GET /events/{id}/form/submissions/mine` | Your submission to an event's form (None: not yet). |
| `sola event-form answer ID --answers JSON\|@FILE [options]` | `PATCH /events/{id}/form/submissions/mine` | Correct your answers to an event's form (replaces them) while the edit window is open. |
| `sola event-form submission ID USER_ID` | `GET /events/{id}/form/submissions/{user_id}` | One applicant's submission (the applicant or the operations level). |
| `sola event-form fill ID USER_ID --answers JSON\|@FILE [options]` | `PATCH /events/{id}/form/submissions/{user_id}` | Fill in the admin-only answers of an applicant's submission (operations level). |

## form

| Command | API | Notes |
|---|---|---|
| `sola form list` | `GET /forms` | Your forms: standalone ones and the forms of events you run, newest first. |
| `sola form create [options]` | `POST /forms` | Create a standalone form (a draft unless --published true); share its id as the link. |
| `sola form get ID` | `GET /forms/{id}` | A form and its questions (public when published). |
| `sola form update ID [options]` | `PATCH /forms/{id}` | Change a form (its author; an event's form: the event's operations level). --fields is the whole list. |
| `sola form delete ID` | `DELETE /forms/{id}` | Delete a standalone form with every response (its author). |
| `sola form submit ID --answers JSON\|@FILE [options]` | `POST /forms/{id}/submissions` | Answer a published standalone form; submitting again replaces your answers. |
| `sola form mine ID` | `GET /forms/{id}/submissions/mine` | Your submission to a form (None: not yet). |
| `sola form submissions ID [options]` | `GET /forms/{id}/submissions` | A page of a form's responses, newest first (managers; anyone, names only, with public submissions). |
| `sola form export ID` | `GET /forms/{id}/submissions.csv` | Every response as CSV, printed as is (the form's managers). |

## Campaigns, hackathons, projects and OAuth

Campaigns (`campaign`), hackathons (`hackathon`, `hackathon-project`: the project is the team), community projects
(`project`) and the OAuth provider (`oauth`). Campaigns follow the site's model: on Sola the creator `submit`s and
`decide`s reviews; on Soda/Surf platform admins use `admin-reviews` / `admin-review` (the other model's commands get
404). Hackathons and community projects answer 404 where the site or the group has them off.

- `hackathon create|update|tracks --tracks`: titles `AI,Web3`, or JSON, the whole list; keep a track (projects name
  it) by its id: `'[{"id":"TRACK","title":"AI"},{"title":"Web3","color":"#3366ff"}]'`. `--start-at`, `--end-at`,
  `--submit-open-at` and `--submit-close-at` are times like `--start` (`--timezone` for a local one; `none` clears).
- `hackathon-project create|update --tracks` takes track ids (from `hackathon get`); `award --award none` clears the
  award; `hackathon export` prints the CSV as is.
- `campaign create|update --media` and `project create|update --gallery`: image URLs `U1,U2`, or JSON
  (`'[{"url":"...","caption":"..."}]'`), the whole list.
- `project accept-invite|remove-member` take the participant id shown by `project get`; `project leave` is
  `remove-member` with your own participant id.
- `oauth discovery|jwks|authorize-info|authorize|token|userinfo|revoke|identity|wifi-admission` call the protocol
  endpoints at the API's origin (legacy paths, outside `/api/v2`; RFC 6749 errors print as `error: description`).
  `oauth pkce` makes a verifier and its S256 challenge locally.
- Client secrets and tokens are shown once. `oauth app-create|app-rotate-secret --credentials-out FILE` and `oauth
  token --out FILE` write the answer to a new owner-only (`0600`) file and print it without the secret or tokens
  (without the flag the secret is printed); the file must not exist, and it is removed again if the call fails.
  `oauth token|revoke` read the client from `--credentials-file FILE` (or `--client-id` with
  `SOLA_OAUTH_CLIENT_SECRET`; a public client needs only `--client-id`) and send it with HTTP Basic;
  `oauth userinfo|identity` read `access_token` from `--token-file` (or `SOLA_OAUTH_ACCESS_TOKEN`).

## campaign

| Command | API | Notes |
|---|---|---|
| `sola campaign list [options]` | `GET /campaigns` | A page of campaigns, newest first: published ones; --mine (or --owner yourself) also your drafts. |
| `sola campaign get ID` | `GET /campaigns/{id}` | Show a campaign as you see it. |
| `sola campaign create --title TEXT [options]` | `POST /campaigns` | Create a campaign (Sola: anyone signed in, a draft; Soda/Surf: managers of --group). |
| `sola campaign update ID [options]` | `PATCH /campaigns/{id}` | Change a campaign; only the flags given change. Sola: a change while in review opens the next round. |
| `sola campaign delete ID` | `DELETE /campaigns/{id}` | Delete a campaign with its reviews (the events stay). |
| `sola campaign submit ID` | `POST /campaigns/{id}/submit` | Sola: submit a draft or changes-requested campaign for review (its creator). |
| `sola campaign reviews [options]` | `GET /campaign-reviews` | Sola: the reviews of your campaigns, newest first. |
| `sola campaign decide ID --decision approved\|changes_requested [options]` | `POST /campaign-reviews/{id}/decide` | Sola: decide the pending review of a campaign's current round (its creator); approved publishes it. |
| `sola campaign admin-reviews [options]` | `GET /admin/campaign-reviews` | Soda/Surf, platform admins: published campaigns by review state (default pending), newest first. |
| `sola campaign admin-review ID --decision approved\|rejected [options]` | `POST /admin/campaign-reviews/{id}/review` | Soda/Surf, platform admins: approve or reject a published campaign waiting for review (once). |

## hackathon

| Command | API | Notes |
|---|---|---|
| `sola hackathon list HANDLE [options]` | `GET /groups/{handle}/hackathons` | A page of a group's hackathons, newest first (drafts and hidden ones for organisers). |
| `sola hackathon get ID` | `GET /hackathons/{id}` | Show a hackathon as you see it (tracks with ids, window, your project). |
| `sola hackathon create HANDLE --title TEXT [options]` | `POST /groups/{handle}/hackathons` | Create a draft hackathon in a group (by the group's can_create_hackathon; managers always). |
| `sola hackathon update ID [options]` | `PATCH /hackathons/{id}` | Change a hackathon (organisers); only the flags given change. --tracks is the full list. |
| `sola hackathon tracks ID --tracks A,B [options]` | `PUT /hackathons/{id}/tracks` | Replace the tracks (organisers): keep a track by its id (JSON); a track a project still names cannot go. |
| `sola hackathon publish ID` | `POST /hackathons/{id}/publish` | Publish a hackathon (organisers). |
| `sola hackathon unpublish ID` | `DELETE /hackathons/{id}/publish` | Take a hackathon back to draft (organisers). |
| `sola hackathon flag ID [options]` | `POST /hackathons/{id}/flag` | Hide a hackathon from all but its organisers (group managers). |
| `sola hackathon unflag ID` | `DELETE /hackathons/{id}/flag` | Show a hidden hackathon again (group managers). |
| `sola hackathon remove ID` (alias delete) | `DELETE /hackathons/{id}` | Delete a hackathon (organisers; group managers may restore it). |
| `sola hackathon restore ID` | `POST /hackathons/{id}/restore` | Bring back a deleted hackathon (group managers). |
| `sola hackathon export ID` | `GET /hackathons/{id}/export` | The projects as CSV, printed as is (organisers). |
| `sola hackathon judges-team ID` | `POST /hackathons/{id}/judges-team` | Sync the registration event's judges into the private group team judges-<id> (organisers). |

## hackathon-project

| Command | API | Notes |
|---|---|---|
| `sola hackathon-project list ID [options]` | `GET /hackathons/{id}/projects` | A page of a hackathon's projects you may see. |
| `sola hackathon-project get ID` | `GET /hackathon-projects/{id}` | Show a project as you see it (tracks, links, members, stars). |
| `sola hackathon-project create ID --title TEXT [options]` | `POST /hackathons/{id}/projects` | Create a draft project in a hackathon, owned by you (by the hackathon's can_submit_project). |
| `sola hackathon-project update ID [options]` | `PATCH /hackathon-projects/{id}` | Change a project (the owner; other members while it is a draft); only the flags given change. |
| `sola hackathon-project remove ID` (alias delete) | `DELETE /hackathon-projects/{id}` | Delete a draft project (its owner). |
| `sola hackathon-project submit ID` | `POST /hackathon-projects/{id}/submit` | Submit the project (its owner, inside the submission window; recruiting stops, the team locks). |
| `sola hackathon-project unsubmit ID` | `DELETE /hackathon-projects/{id}/submit` | Withdraw the submission to draft, clearing the review (its owner, inside the window). |
| `sola hackathon-project review ID --decision approve\|reject [options]` | `POST /hackathon-projects/{id}/review` | Approve or reject a submitted project (organisers). |
| `sola hackathon-project award ID --award TEXT [options]` | `PUT /hackathon-projects/{id}/award` | Set or clear the award (organisers). |
| `sola hackathon-project star ID` | `PUT /hackathon-projects/{id}/star` | Star a project (once). |
| `sola hackathon-project unstar ID` | `DELETE /hackathon-projects/{id}/star` | Take your star back. |
| `sola hackathon-project add-member ID --user TEXT [options]` | `POST /hackathon-projects/{id}/members` | Add someone to the team (the owner, before submission). |
| `sola hackathon-project remove-member ID USER_ID` | `DELETE /hackathon-projects/{id}/members/{user_id}` | Remove someone from the team (the owner, before submission; not the owner). |
| `sola hackathon-project leave ID` | `POST /hackathon-projects/{id}/leave` | Leave the team (members other than the owner, before submission). |
| `sola hackathon-project transfer ID --user TEXT [options]` | `POST /hackathon-projects/{id}/transfer` | Hand the project to another member of the team (the owner). |
| `sola hackathon-project flag ID [options]` | `POST /hackathon-projects/{id}/flag` | Hide a project from outsiders (organisers). |
| `sola hackathon-project unflag ID` | `DELETE /hackathon-projects/{id}/flag` | Show a hidden project again (organisers). |

## project

| Command | API | Notes |
|---|---|---|
| `sola project list HANDLE [options]` | `GET /groups/{handle}/community-projects` | A page (20) of a group's community projects: published ones and your own. |
| `sola project get ID` | `GET /community-projects/{id}` | Show a community project (members with their ids, gallery). |
| `sola project create HANDLE --title TEXT [options]` | `POST /groups/{handle}/community-projects` | Submit a community project to a group (valid members). |
| `sola project update ID [options]` | `PATCH /community-projects/{id}` | Change a community project (its submitter, unless hidden); only the flags given change. |
| `sola project hide ID` | `POST /community-projects/{id}/hide` | Hide a community project for good (group managers). |
| `sola project invite ID --handle TEXT [options]` | `POST /community-projects/{id}/invites` | Invite someone to a published project by handle (its submitter). |
| `sola project accept-invite ID MEMBER_ID` | `POST /community-projects/{id}/members/{member_id}/accept` | Accept your invitation to a published project. |
| `sola project remove-member ID MEMBER_ID` (alias leave) | `DELETE /community-projects/{id}/members/{member_id}` | Remove a participant (the submitter), or leave (the participant). |
| `sola project comments ID [options]` | `GET /community-projects/{id}/comments` | A page (20) of the comments on a published project, oldest first. |
| `sola project comment ID --content TEXT [options]` | `POST /community-projects/{id}/comments` | Comment on a published project (valid members of the group). |
| `sola project remove-comment ID COMMENT_ID` | `DELETE /community-projects/{id}/comments/{comment_id}` | Delete a comment (its author or a group manager). |

## oauth

| Command | API | Notes |
|---|---|---|
| `sola oauth discovery` | `GET /.well-known/openid-configuration` | The OpenID discovery document (/.well-known/openid-configuration): issuer, endpoints, scopes. |
| `sola oauth jwks` | `GET /.well-known/jwks.json` | The keys that sign id_tokens (/.well-known/jwks.json). |
| `sola oauth pkce` | none (local) | Make a PKCE pair locally (no request): keep code_verifier for `oauth token`, send code_challenge. |
| `sola oauth authorize-info --client-id ID --redirect-uri URL --scope A,B --code-challenge TEXT [options]` | `GET /api/v1/oauth/authorize` | Check an authorization request and show what the consent page would (app, owner, scopes); session optional. |
| `sola oauth authorize --client-id ID --redirect-uri URL --scope A,B --code-challenge TEXT [options]` | `POST /api/v1/oauth/authorize` | Answer an authorization request as yourself: allow gives {code, redirect_uri, state} (the code lives 60 s). |
| `sola oauth token [options]` | `POST /api/v1/oauth/token` | Exchange a code, or refresh a token, at the token endpoint. --out saves the tokens to a new private file. |
| `sola oauth userinfo [options]` | `GET /api/v1/oauth/userinfo` | UserInfo with an OAuth access token (not your sola session): the granted scopes' claims. |
| `sola oauth revoke --token-file FILE [options]` | `POST /api/v1/oauth/revoke` | Revoke a token as the client holding it (RFC 7009); the refresh token ends the whole chain. Always ok. |
| `sola oauth identity [options]` | `GET /api/v1/oauth/identity` | Identity assertion with an OAuth access token (flag oauth_identity): subject, and a group's membership. |
| `sola oauth wifi-admission --client-id ID --redirect-uri URL --code-challenge TEXT --email EMAIL [options]` | `POST /api/v1/oauth/wifi_admission` | Surf provider (flag wifi_admission): a code for a venue member by email, for a 60-second Wi-Fi token. |
| `sola oauth app-list` (alias apps) | `GET /oauth/applications` | Your applications, newest first. |
| `sola oauth app-get ID` | `GET /oauth/applications/{id}` | One of your applications (never its secret). |
| `sola oauth app-create --name TEXT [options]` | `POST /oauth/applications` | Register an application (at most 10 per owner). A confidential client gets its secret once. |
| `sola oauth app-update ID [options]` | `PATCH /oauth/applications/{id}` | Change an application; new redirect URIs or scopes end `trusted` (the consent page comes back). |
| `sola oauth app-rotate-secret ID [options]` | `POST /oauth/applications/{id}/rotate-secret` | Issue a new client secret (confidential clients); the old one stops working. |
| `sola oauth app-delete ID` | `DELETE /oauth/applications/{id}` | Delete an application with its codes, tokens and grants. |
| `sola oauth grants` | `GET /oauth/grants` | The applications you granted access to, newest first. |
| `sola oauth grant-revoke ID` | `DELETE /oauth/grants/{id}` | Withdraw a grant: the app's tokens for you are revoked. |
| `sola oauth admin-apps [options]` | `GET /admin/oauth/applications` | Every application of this provider, newest first (platform admins). |
| `sola oauth admin-app-get ID` | `GET /admin/oauth/applications/{id}` | One application, admin view (trusted, token and grant counts; platform admins). |
| `sola oauth admin-app-review ID [options]` | `POST /admin/oauth/applications/{id}/review` | Mark an application reviewed, shown on the consent page (--reviewed false clears it; platform admins). |
| `sola oauth admin-app-disable ID` | `POST /admin/oauth/applications/{id}/disable` | Disable an application: live tokens revoked, grants deleted, the owner blocked from re-enabling (platform admins). |
| `sola oauth admin-app-lift-block ID` | `POST /admin/oauth/applications/{id}/lift-block` | Lift an admin block so the owner may enable the app again; it stays disabled (platform admins). |
