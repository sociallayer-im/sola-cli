// Hackathons, hackathon projects (the project is the team) and community projects (solax docs/api.md "Hackathons").
// Everything answers 404 where the site or the group has the feature off.
import type { Args, Command } from '../args.ts'
import { UsageError } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, more } from '../format.ts'
import { bool, cursor, type Field, limit, list, oneOf, op, page, type PathWith, readJson, s, time } from '../op.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }
const hackathonArg = [{ name: 'id', describe: 'Hackathon id' }]
const projectId = { name: 'id', describe: 'Hackathon project id' }
const projectArg = [projectId]
const communityId = { name: 'id', describe: 'Community project id' }
const communityArg = [communityId]

type Track = { id?: string; title: string; description?: string; color?: string }

// --tracks: titles `AI,Web3`, or JSON (@FILE) to keep tracks by id or set a description or colour:
// `["AI","Web3"]` or `[{"id":"...","title":"AI"},{"title":"New","color":"#ff0000"}]`. Always the full list.
export function trackList(raw: string, flag: string): Track[] {
  if (!/^[[{@]/.test(raw)) return raw.split(',').map((t) => t.trim()).filter((t) => t !== '').map((title) => ({ title }))
  const value = readJson(raw, flag)
  if (!Array.isArray(value)) throw new UsageError(`--${flag} must be a JSON array of titles or {id?, title, description?, color?} objects.`)
  return value.map((t: unknown) => {
    if (typeof t === 'string') return { title: t }
    if (t !== null && typeof t === 'object' && typeof (t as { title?: unknown }).title === 'string') {
      const out: Track = { title: (t as Track).title }
      for (const k of ['id', 'description', 'color'] as const) {
        const v = (t as Record<string, unknown>)[k]
        if (v === undefined) continue
        if (typeof v !== 'string') throw new UsageError(`--${flag}: a track's "${k}" must be a string.`)
        out[k] = v
      }
      return out
    }
    throw new UsageError(`--${flag}: each track must be a title or an object with a "title".`)
  })
}

// --gallery: image URLs `U1,U2`, or JSON (@FILE) `[{"url":"...","caption":"..."}]` (or bare URLs).
export function galleryList(raw: string, flag: string): { url: string; caption?: string | null }[] {
  if (!/^[[@]/.test(raw)) return raw.split(',').map((u) => u.trim()).filter((u) => u !== '').map((url) => ({ url }))
  const value = readJson(raw, flag)
  if (!Array.isArray(value)) throw new UsageError(`--${flag} must be a JSON array of image URLs or {url, caption} objects.`)
  return value.map((g: unknown) => {
    if (typeof g === 'string') return { url: g }
    if (g !== null && typeof g === 'object' && typeof (g as { url?: unknown }).url === 'string') {
      const { url, caption } = g as { url: string; caption?: unknown }
      if (caption === undefined) return { url }
      if (caption !== null && typeof caption !== 'string') throw new UsageError(`--${flag}: a caption must be text.`)
      return { url, caption }
    }
    throw new UsageError(`--${flag}: each image must be a URL or an object with a "url".`)
  })
}

const tzOption = { timezone: { type: 'string' as const, describe: 'IANA zone local times (--start-at, ...) are read in', placeholder: 'TZ' } }

// ---- hackathon ----

const hackathonFields = (create: boolean): Field[] => [
  s('title', 'Title (up to 200 characters)', create ? { required: true } : {}),
  s('tagline', 'Tagline (up to 300 characters; none clears it)', { noneIsNull: true }),
  s('content', 'Description (up to 64 KB; none clears it)', { noneIsNull: true }),
  s('cover_url', 'Cover image URL (none clears it)', { noneIsNull: true }),
  s('event_id', 'Registration event id, an event of the same group (none unlinks it)', { flag: 'event', noneIsNull: true }),
  time('start_at', 'Start (none clears it)', { noneIsNull: true }),
  time('end_at', 'End (none clears it)', { noneIsNull: true }),
  time('submit_open_at', 'Submissions open (none: no start)', { noneIsNull: true }),
  time('submit_close_at', 'Submissions close (none: no deadline; required with after_submit)', { noneIsNull: true }),
  oneOf('projects_visibility', ['always', 'after_submit', 'after_review'], 'When outsiders see submitted projects (default after_submit)'),
  oneOf('can_submit_project', ['participant', 'member', 'everyone'], 'Who creates projects (default participant: needs --event); organisers always'),
  list('tracks', 'Tracks, at most 20: titles A,B or JSON [{"id":"..","title":"..","description":"..","color":".."}] (the full list)', { parse: trackList }),
]

type Hackathon = { id: string; title: string; status: string; flagged?: boolean }
const hackathonLine = (verb: string) => (h: Hackathon) => `${verb} hackathon ${h.title} (${h.id}): ${h.status}${h.flagged ? ', hidden' : ''}.`

const hackathonList = op({
  group: 'hackathon',
  name: 'list',
  describe: "A page of a group's hackathons, newest first (drafts and hidden ones for organisers).",
  method: 'get',
  path: '/api/v2/groups/{handle}/hackathons',
  positionals: [handleArg],
  query: [oneOf('status', ['draft', 'published'], 'Only drafts or published ones'), limit, cursor],
  readable: (d: { data: unknown[]; next_cursor?: string | null }) =>
    autoTable(d.data, ['id', 'title', 'status', 'submission_open', 'projects_count', 'submit_close_at', 'flagged'], 'No hackathons.') + more(d),
})

const hackathonGet = op({ group: 'hackathon', name: 'get', describe: 'Show a hackathon as you see it (tracks with ids, window, your project).', method: 'get', path: '/api/v2/hackathons/{id}', positionals: hackathonArg })

const hackathonCreate = op({
  group: 'hackathon',
  name: 'create',
  describe: "Create a draft hackathon in a group (by the group's can_create_hackathon; managers always).",
  method: 'post',
  path: '/api/v2/groups/{handle}/hackathons',
  positionals: [handleArg],
  auth: true,
  body: hackathonFields(true),
  options: tzOption,
  readable: hackathonLine('Created'),
  examples: [
    'sola hackathon create my-group --title "Test Hack" --submit-close-at 2026-12-31T23:59:00+08:00',
    'sola hackathon create my-group --title Hack --can-submit-project member --tracks AI,Web3 --start-at "2026-12-20 09:00" --timezone Asia/Shanghai',
  ],
})

const hackathonUpdate = op({
  group: 'hackathon',
  name: 'update',
  describe: 'Change a hackathon (organisers); only the flags given change. --tracks is the full list.',
  method: 'patch',
  path: '/api/v2/hackathons/{id}',
  positionals: hackathonArg,
  auth: true,
  body: hackathonFields(false),
  options: tzOption,
  readable: hackathonLine('Updated'),
})

const hackathonTracks = op({
  group: 'hackathon',
  name: 'tracks',
  describe: 'Replace the tracks (organisers): keep a track by its id (JSON); a track a project still names cannot go.',
  method: 'put',
  path: '/api/v2/hackathons/{id}/tracks',
  positionals: hackathonArg,
  auth: true,
  body: [list('tracks', 'Tracks, at most 20: titles A,B or JSON [{"id":"..","title":".."}] (the full list; [] removes all)', { parse: trackList, required: true })],
  readable: (h: Hackathon & { tracks: Track[] }) => `Hackathon ${h.id} tracks:\n${autoTable(h.tracks, ['id', 'title', 'description', 'color'], 'No tracks.')}`,
  examples: ['sola hackathon tracks HACKATHON --tracks AI,Web3', 'sola hackathon tracks HACKATHON --tracks \'[{"id":"TRACK","title":"AI"},{"title":"Web3"}]\''],
})

const hackathonAction = <M extends 'post' | 'delete'>(name: string, method: M, path: PathWith<M>, describe: string, verb: string) =>
  op({ group: 'hackathon', name, describe, method, path, positionals: hackathonArg, auth: true, readable: hackathonLine(verb) })

const hackathonPublish = hackathonAction('publish', 'post', '/api/v2/hackathons/{id}/publish', 'Publish a hackathon (organisers).', 'Published')
const hackathonUnpublish = hackathonAction('unpublish', 'delete', '/api/v2/hackathons/{id}/publish', 'Take a hackathon back to draft (organisers).', 'Unpublished')
const hackathonUnflag = hackathonAction('unflag', 'delete', '/api/v2/hackathons/{id}/flag', 'Show a hidden hackathon again (group managers).', 'Unflagged')
const hackathonRestore = hackathonAction('restore', 'post', '/api/v2/hackathons/{id}/restore', 'Bring back a deleted hackathon (group managers).', 'Restored')

const hackathonFlag = op({
  group: 'hackathon',
  name: 'flag',
  describe: 'Hide a hackathon from all but its organisers (group managers).',
  method: 'post',
  path: '/api/v2/hackathons/{id}/flag',
  positionals: hackathonArg,
  auth: true,
  body: [s('reason', 'Reason, shown to organisers (up to 500 characters)')],
  readable: hackathonLine('Flagged'),
})

const hackathonRemove = op({
  group: 'hackathon',
  name: 'remove',
  aliases: ['delete'],
  describe: 'Delete a hackathon (organisers; group managers may restore it).',
  method: 'delete',
  path: '/api/v2/hackathons/{id}',
  positionals: hackathonArg,
  auth: true,
  done: (a: Args) => `Deleted hackathon ${a.positional.id}.`,
})

const hackathonExport = op({
  group: 'hackathon',
  name: 'export',
  describe: 'The projects as CSV, printed as is (organisers).',
  method: 'get',
  path: '/api/v2/hackathons/{id}/export',
  positionals: hackathonArg,
  auth: true,
  text: true,
  examples: ['sola hackathon export HACKATHON > projects.csv'],
})

type JudgesTeam = { team: { id: string; name: string; slug: string }; added: unknown[]; removed: unknown[]; skipped: unknown[] }

const hackathonJudgesTeam = op({
  group: 'hackathon',
  name: 'judges-team',
  describe: "Sync the registration event's judges into the private group team judges-<id> (organisers).",
  method: 'post',
  path: '/api/v2/hackathons/{id}/judges-team',
  positionals: hackathonArg,
  auth: true,
  readable: (j: JudgesTeam) => `Team ${j.team.name} (${j.team.id}): ${j.added.length} added, ${j.removed.length} removed, ${j.skipped.length} skipped.`,
})

export const hackathonCommands: Command<Context>[] = [
  hackathonList,
  hackathonGet,
  hackathonCreate,
  hackathonUpdate,
  hackathonTracks,
  hackathonPublish,
  hackathonUnpublish,
  hackathonFlag,
  hackathonUnflag,
  hackathonRemove,
  hackathonRestore,
  hackathonExport,
  hackathonJudgesTeam,
]

// ---- hackathon-project ----

const projectFields = (create: boolean): Field[] => [
  s('title', 'Title (up to 200 characters)', create ? { required: true } : {}),
  s('tagline', 'Tagline (up to 300 characters; none clears it)', { noneIsNull: true }),
  s('content', 'Description (up to 64 KB; none clears it)', { noneIsNull: true }),
  s('cover_url', 'Cover image URL (none clears it)', { noneIsNull: true }),
  list('track_ids', "The hackathon's track ids (from `sola hackathon get`)", { flag: 'tracks' }),
  list('repo_links', 'Repository URLs'),
  list('demo_links', 'Demo URLs'),
  list('video_links', 'Video URLs'),
  list('tech', 'Technologies (at most 20, each up to 40 characters)'),
  list('seeking', 'Roles the team is looking for (at most 20, each up to 40 characters)'),
  bool('recruiting', 'Looking for members (listed with --recruiting true)'),
]

type Project = { id: string; title: string; status: string; stars_count?: number; award?: string | null; flagged?: boolean }
const projectLine = (verb: string) => (p: Project) =>
  `${verb} project ${p.title} (${p.id}): ${p.status}${p.award ? `, award ${p.award}` : ''}${p.flagged ? ', hidden' : ''}${p.stars_count !== undefined ? `, ${p.stars_count} stars` : ''}.`

const projectList = op({
  group: 'hackathon-project',
  name: 'list',
  describe: "A page of a hackathon's projects you may see.",
  method: 'get',
  path: '/api/v2/hackathons/{id}/projects',
  positionals: hackathonArg,
  query: [
    s('track', 'A track id'),
    bool('recruiting', 'true: recruiting drafts too / only recruiting ones'),
    oneOf('status', ['draft', 'submitted', 'approved', 'rejected'], 'Only projects in this state'),
    oneOf('sort', ['newest', 'stars'], 'Order (default newest)'),
    page,
    limit,
  ],
  readable: (d: { data: unknown[]; next_page?: number | null }) =>
    autoTable(d.data, ['id', 'title', 'user', 'status', 'members_count', 'stars_count', 'award', 'recruiting'], 'No projects.') + more(d),
})

const projectGet = op({ group: 'hackathon-project', name: 'get', describe: 'Show a project as you see it (tracks, links, members, stars).', method: 'get', path: '/api/v2/hackathon-projects/{id}', positionals: projectArg })

const projectCreate = op({
  group: 'hackathon-project',
  name: 'create',
  describe: "Create a draft project in a hackathon, owned by you (by the hackathon's can_submit_project).",
  method: 'post',
  path: '/api/v2/hackathons/{id}/projects',
  positionals: hackathonArg,
  auth: true,
  body: projectFields(true),
  readable: projectLine('Created'),
  examples: ['sola hackathon-project create HACKATHON --title "P1 Project" --recruiting true --seeking designer,frontend'],
})

const projectUpdate = op({
  group: 'hackathon-project',
  name: 'update',
  describe: 'Change a project (the owner; other members while it is a draft); only the flags given change.',
  method: 'patch',
  path: '/api/v2/hackathon-projects/{id}',
  positionals: projectArg,
  auth: true,
  body: projectFields(false),
  readable: projectLine('Updated'),
})

const projectRemove = op({
  group: 'hackathon-project',
  name: 'remove',
  aliases: ['delete'],
  describe: 'Delete a draft project (its owner).',
  method: 'delete',
  path: '/api/v2/hackathon-projects/{id}',
  positionals: projectArg,
  auth: true,
  done: (a: Args) => `Deleted project ${a.positional.id}.`,
})

const projectAction = <M extends 'post' | 'put' | 'delete'>(name: string, method: M, path: PathWith<M>, describe: string, verb: string) =>
  op({ group: 'hackathon-project', name, describe, method, path, positionals: projectArg, auth: true, readable: projectLine(verb) })

const projectSubmit = projectAction('submit', 'post', '/api/v2/hackathon-projects/{id}/submit', 'Submit the project (its owner, inside the submission window; recruiting stops, the team locks).', 'Submitted')
const projectUnsubmit = projectAction('unsubmit', 'delete', '/api/v2/hackathon-projects/{id}/submit', 'Withdraw the submission to draft, clearing the review (its owner, inside the window).', 'Withdrew')
const projectStar = projectAction('star', 'put', '/api/v2/hackathon-projects/{id}/star', 'Star a project (once).', 'Starred')
const projectUnstar = projectAction('unstar', 'delete', '/api/v2/hackathon-projects/{id}/star', 'Take your star back.', 'Unstarred')
const projectUnflag = projectAction('unflag', 'delete', '/api/v2/hackathon-projects/{id}/flag', 'Show a hidden project again (organisers).', 'Unflagged')
const projectLeave = projectAction('leave', 'post', '/api/v2/hackathon-projects/{id}/leave', 'Leave the team (members other than the owner, before submission).', 'Left')

const projectReview = op({
  group: 'hackathon-project',
  name: 'review',
  describe: 'Approve or reject a submitted project (organisers).',
  method: 'post',
  path: '/api/v2/hackathon-projects/{id}/review',
  positionals: projectArg,
  auth: true,
  body: [oneOf('decision', ['approve', 'reject'], 'The decision', { required: true }), s('note', 'Note, shown to the owner')],
  readable: projectLine('Reviewed'),
})

const projectAward = op({
  group: 'hackathon-project',
  name: 'award',
  describe: 'Set or clear the award (organisers).',
  method: 'put',
  path: '/api/v2/hackathon-projects/{id}/award',
  positionals: projectArg,
  auth: true,
  body: [s('award', 'Award (up to 100 characters; none clears it)', { required: true, noneIsNull: true })],
  readable: projectLine('Awarded'),
  examples: ['sola hackathon-project award PROJECT --award "Best idea"', 'sola hackathon-project award PROJECT --award none'],
})

const projectFlag = op({
  group: 'hackathon-project',
  name: 'flag',
  describe: 'Hide a project from outsiders (organisers).',
  method: 'post',
  path: '/api/v2/hackathon-projects/{id}/flag',
  positionals: projectArg,
  auth: true,
  body: [s('reason', 'Reason (up to 500 characters)')],
  readable: projectLine('Flagged'),
})

const userField = [s('user_id', 'User id', { flag: 'user', required: true })]

const projectAddMember = op({
  group: 'hackathon-project',
  name: 'add-member',
  describe: 'Add someone to the team (the owner, before submission).',
  method: 'post',
  path: '/api/v2/hackathon-projects/{id}/members',
  positionals: projectArg,
  auth: true,
  body: userField,
  readable: projectLine('Updated'),
})

const projectRemoveMember = op({
  group: 'hackathon-project',
  name: 'remove-member',
  describe: 'Remove someone from the team (the owner, before submission; not the owner).',
  method: 'delete',
  path: '/api/v2/hackathon-projects/{id}/members/{user_id}',
  positionals: [projectId, { name: 'user_id', describe: 'User id' }],
  auth: true,
  readable: projectLine('Updated'),
})

const projectTransfer = op({
  group: 'hackathon-project',
  name: 'transfer',
  describe: 'Hand the project to another member of the team (the owner).',
  method: 'post',
  path: '/api/v2/hackathon-projects/{id}/transfer',
  positionals: projectArg,
  auth: true,
  body: userField,
  readable: projectLine('Transferred'),
})

export const hackathonProjectCommands: Command<Context>[] = [
  projectList,
  projectGet,
  projectCreate,
  projectUpdate,
  projectRemove,
  projectSubmit,
  projectUnsubmit,
  projectReview,
  projectAward,
  projectStar,
  projectUnstar,
  projectAddMember,
  projectRemoveMember,
  projectLeave,
  projectTransfer,
  projectFlag,
  projectUnflag,
]

// ---- project (community projects) ----

const communityFields = (create: boolean): Field[] => [
  s('title', 'Title (up to 160 characters)', create ? { required: true } : {}),
  s('tagline', 'Tagline (up to 240 characters; none clears it)', { noneIsNull: true }),
  s('content', 'Description (up to 20000 characters; none clears it)', { noneIsNull: true }),
  s('icon_url', 'Icon image URL (none clears it)', { noneIsNull: true }),
  s('cover_url', 'Cover image URL (none clears it)', { noneIsNull: true }),
  s('website_url', 'Website URL (none clears it)', { noneIsNull: true }),
  list('gallery', 'Up to 8 images: URLs U1,U2 or JSON [{"url":"..","caption":".."}] (the full list)', { parse: galleryList }),
  oneOf('status', ['draft', 'published'], 'Publishing needs a tagline, content, icon and cover'),
]

type Community = { id: string; title: string; status: string }
const communityLine = (verb: string) => (p: Community) => `${verb} project ${p.title} (${p.id}): ${p.status}.`

const communityList = op({
  group: 'project',
  name: 'list',
  describe: "A page (20) of a group's community projects: published ones and your own.",
  method: 'get',
  path: '/api/v2/groups/{handle}/community-projects',
  positionals: [handleArg],
  query: [page],
  readable: (d: { data: unknown[]; next_page?: number | null }) => autoTable(d.data, ['id', 'title', 'user', 'status', 'tagline', 'published_at'], 'No projects.') + more(d),
})

const communityGet = op({ group: 'project', name: 'get', describe: 'Show a community project (members with their ids, gallery).', method: 'get', path: '/api/v2/community-projects/{id}', positionals: communityArg })

const communityCreate = op({
  group: 'project',
  name: 'create',
  describe: 'Submit a community project to a group (valid members).',
  method: 'post',
  path: '/api/v2/groups/{handle}/community-projects',
  positionals: [handleArg],
  auth: true,
  body: communityFields(true),
  readable: communityLine('Created'),
  examples: ['sola project create my-group --title Tool --tagline "Does X" --content "..." --icon-url URL --cover-url URL --status published'],
})

const communityUpdate = op({
  group: 'project',
  name: 'update',
  describe: 'Change a community project (its submitter, unless hidden); only the flags given change.',
  method: 'patch',
  path: '/api/v2/community-projects/{id}',
  positionals: communityArg,
  auth: true,
  body: communityFields(false),
  readable: communityLine('Updated'),
})

const communityHide = op({ group: 'project', name: 'hide', describe: 'Hide a community project for good (group managers).', method: 'post', path: '/api/v2/community-projects/{id}/hide', positionals: communityArg, auth: true, readable: communityLine('Hid') })

const communityInvite = op({
  group: 'project',
  name: 'invite',
  describe: 'Invite someone to a published project by handle (its submitter).',
  method: 'post',
  path: '/api/v2/community-projects/{id}/invites',
  positionals: communityArg,
  auth: true,
  body: [s('handle', "The invitee's handle", { required: true }), s('role', 'Their role (up to 80 characters)')],
  readable: (m: { id: string; role: string | null }) => `Invited (participant ${m.id}${m.role ? `, ${m.role}` : ''}).`,
})

const memberArgs = [communityId, { name: 'member_id', describe: 'Participant id (from `sola project get`)' }]

const communityAccept = op({
  group: 'project',
  name: 'accept-invite',
  describe: 'Accept your invitation to a published project.',
  method: 'post',
  path: '/api/v2/community-projects/{id}/members/{member_id}/accept',
  positionals: memberArgs,
  auth: true,
  done: (a: Args) => `Joined project ${a.positional.id}.`,
})

const communityRemoveMember = op({
  group: 'project',
  name: 'remove-member',
  aliases: ['leave'],
  describe: 'Remove a participant (the submitter), or leave (the participant).',
  method: 'delete',
  path: '/api/v2/community-projects/{id}/members/{member_id}',
  positionals: memberArgs,
  auth: true,
  done: (a: Args) => `Removed participant ${a.positional.member_id} from project ${a.positional.id}.`,
})

const communityComments = op({
  group: 'project',
  name: 'comments',
  describe: 'A page (20) of the comments on a published project, oldest first.',
  method: 'get',
  path: '/api/v2/community-projects/{id}/comments',
  positionals: communityArg,
  query: [page],
  readable: (d: { data: unknown[]; next_page?: number | null }) => autoTable(d.data, ['id', 'user', 'content', 'created_at'], 'No comments.') + more(d),
})

const communityComment = op({
  group: 'project',
  name: 'comment',
  describe: 'Comment on a published project (valid members of the group).',
  method: 'post',
  path: '/api/v2/community-projects/{id}/comments',
  positionals: communityArg,
  auth: true,
  body: [s('content', 'Comment (up to 3000 characters)', { required: true })],
  readable: (c: { id: string }) => `Commented (${c.id}).`,
})

const communityRemoveComment = op({
  group: 'project',
  name: 'remove-comment',
  describe: 'Delete a comment (its author or a group manager).',
  method: 'delete',
  path: '/api/v2/community-projects/{id}/comments/{comment_id}',
  positionals: [communityId, { name: 'comment_id', describe: 'Comment id' }],
  auth: true,
  done: (a: Args) => `Deleted comment ${a.positional.comment_id}.`,
})

export const communityProjectCommands: Command<Context>[] = [
  communityList,
  communityGet,
  communityCreate,
  communityUpdate,
  communityHide,
  communityInvite,
  communityAccept,
  communityRemoveMember,
  communityComments,
  communityComment,
  communityRemoveComment,
]
