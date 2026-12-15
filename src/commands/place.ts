// Venues, saved places, map markers, programs (tracks), floor plans, partners and the group schedule.
import type { Args, Command } from '../args.ts'
import type { Context } from '../context.ts'
import { autoTable, eventsTable, more } from '../format.ts'
import type { EventSummary } from '../api/client.ts'
import { bool, cursor, type Field, int, json, limit, list, num, op, s, time, tz } from '../op.ts'

const handleArg = { name: 'handle', describe: 'Group handle (or id)' }
const venueId = [{ name: 'id', describe: 'Venue id' }]

const venueFields: Field[] = [
  s('about', 'About the venue'),
  s('place_id', 'Saved place id (see `sola place save`)', { flag: 'place' }),
  int('capacity', 'Capacity (> 0)'),
  bool('bookable', 'Events may book it'),
  bool('require_approval', 'Bookings wait for approval'),
  s('start_date', 'Available from (YYYY-MM-DD)'),
  s('end_date', 'Available until (YYYY-MM-DD)'),
  list('amenities', 'Amenities'),
  list('tags', 'Tags'),
  list('track_ids', 'Only events of these programs (track ids) may book it', { flag: 'tracks' }),
  s('floor_plan_zone', 'Zone on the group floor plan'),
  s('featured_image_url', 'Main image URL'),
  list('image_urls', 'More image URLs'),
  s('website', 'Website'),
  json('availabilities', 'Opening hours: array of {day_of_week|day, intervals...} (see `venue availability`)'),
]

function venues(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'name', 'capacity', 'bookable', 'place'], 'No venues.')
}

const venueList = op({
  group: 'venue',
  name: 'list',
  describe: "A group's venues (not archived).",
  method: 'get',
  path: '/api/v2/groups/{handle}/venues',
  positionals: [handleArg],
  query: [bool('for_booking', 'Only those you may book for an event')],
  readable: venues,
})

const venueCreate = op({
  group: 'venue',
  name: 'create',
  describe: 'Create a venue in a group (group managers).',
  method: 'post',
  path: '/api/v2/groups/{handle}/venues',
  positionals: [handleArg],
  auth: true,
  body: [s('name', 'Name', { required: true }), ...venueFields],
  readable: (v: { id: string; name: string }) => `Created venue ${v.name} (${v.id}).`,
  examples: ['sola venue create my-meetup --name "Main hall" --capacity 120 --bookable true'],
})

const venueGet = op({ group: 'venue', name: 'get', describe: 'Show a venue (archived ones too).', method: 'get', path: '/api/v2/venues/{id}', positionals: venueId })

const venueUpdate = op({
  group: 'venue',
  name: 'update',
  describe: 'Change a venue (group managers); only the fields given change.',
  method: 'patch',
  path: '/api/v2/venues/{id}',
  positionals: venueId,
  auth: true,
  body: [s('name', 'Name'), ...venueFields],
})

const venueDelete = op({
  group: 'venue',
  name: 'delete',
  aliases: ['archive'],
  describe: 'Remove (archive) a venue (group managers).',
  method: 'delete',
  path: '/api/v2/venues/{id}',
  positionals: venueId,
  auth: true,
  done: (a: Args) => `Archived venue ${a.positional.id}.`,
})

const venueAvailability = op({
  group: 'venue',
  name: 'availability',
  describe: "Replace a venue's opening hours (group managers); [] means open 7x24.",
  method: 'put',
  path: '/api/v2/venues/{id}/availability',
  positionals: venueId,
  auth: true,
  body: [json('availabilities', 'The opening hours (JSON array, or @FILE)', { required: true })],
  examples: ['sola venue availability 3mloe3vkidht5 --availabilities @hours.json', "sola venue availability 3mloe3vkidht5 --availabilities '[]'"],
})

const venueConflict = op({
  group: 'venue',
  name: 'conflict',
  describe:
    'Whether the venue can take an event at a time (opening hours, bookings, programs).\n' +
    'Times: ISO with offset, or local "YYYY-MM-DD HH:mm" read in --timezone (default: the venue group\'s zone).',
  method: 'get',
  path: '/api/v2/venues/{id}/conflict',
  positionals: venueId,
  query: [
    time('start_time', 'Start', { flag: 'start', required: true, serverLocal: true }),
    time('end_time', 'End', { flag: 'end', required: true, serverLocal: true }),
    tz('timezone', 'IANA zone of local times'),
    s('event_id', 'The event being edited (does not conflict with itself)', { flag: 'event' }),
    s('track_id', "The event's program", { flag: 'track' }),
  ],
})

export const venueCommands = [venueList, venueCreate, venueGet, venueUpdate, venueDelete, venueAvailability, venueConflict]

function places(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'name', 'address', 'latitude', 'longitude'], 'No places.') + more(d)
}

const placeList = op({
  group: 'place',
  name: 'list',
  describe: 'Saved places, newest first.',
  method: 'get',
  path: '/api/v2/places',
  auth: true,
  query: [limit, cursor],
  readable: places,
})

const placeSave = op({
  group: 'place',
  name: 'save',
  describe: 'Save a place (or find the one already saved); use its id for venues, markers and events.',
  method: 'post',
  path: '/api/v2/places',
  auth: true,
  body: [
    s('name', 'Name', { required: true }),
    s('address', 'Address'),
    num('latitude', 'Latitude'),
    num('longitude', 'Longitude'),
    s('description', 'Description'),
    s('country_code', 'ISO 3166 alpha-2 country code'),
    s('amap_poi_id', 'Amap POI id (from `sola place lookup`)'),
    s('google_place_id', 'Google place id'),
    json('data', 'Map provider extras (the body field `data`; --data is the whole body)', { flag: 'extras' }),
  ],
  readable: (p: { id: string; name: string }) => `Place ${p.name} (${p.id}).`,
})

const placeLookup = op({
  group: 'place',
  name: 'lookup',
  describe: 'Find places with Amap: a pasted Amap link, or keywords near a city.',
  method: 'get',
  path: '/api/v2/places/lookup',
  auth: true,
  positionals: [{ name: 'query', describe: 'Amap link or keywords', query: 'query' }],
  query: [s('region', 'City to search near')],
})

const placeSearch = op({
  group: 'place',
  name: 'search',
  describe: 'Saved places whose name or address contains the text (at most 20).',
  method: 'get',
  path: '/api/v2/places/search',
  auth: true,
  positionals: [{ name: 'q', describe: 'Text to look for', query: 'q' }],
  readable: places,
})

const placeGet = op({
  group: 'place',
  name: 'get',
  describe: 'Show a saved place.',
  method: 'get',
  path: '/api/v2/places/{id}',
  positionals: [{ name: 'id', describe: 'Place id' }],
  auth: true,
})

export const placeCommands = [placeList, placeSave, placeLookup, placeSearch, placeGet]

const markerFields: Field[] = [
  s('category', 'Category (free text, e.g. Food & Drink)'),
  s('about', 'About'),
  s('link', 'Link'),
  s('cover_image_url', 'Cover image URL'),
  s('pin_image_url', 'Pin image URL'),
  json('data', 'Free-form extras (the body field `data`; --data is the whole body)', { flag: 'extras' }),
]

function markers(d: { data: unknown[] }): string {
  return autoTable(d.data, ['id', 'title', 'category', 'place', 'owner'], 'No markers.') + more(d)
}

const markerList = op({
  group: 'marker',
  name: 'list',
  describe: 'Markers of your groups, newest first.',
  method: 'get',
  path: '/api/v2/markers',
  auth: true,
  query: [s('category', 'Only this category'), limit, cursor],
  readable: markers,
})

const markerGroup = op({
  group: 'marker',
  name: 'group',
  describe: "A group's map markers, newest first.",
  method: 'get',
  path: '/api/v2/groups/{handle}/markers',
  positionals: [handleArg],
  query: [s('category', 'Only this category'), limit, cursor],
  readable: markers,
})

const markerCreate = op({
  group: 'marker',
  name: 'create',
  describe: "Put a marker on a group's map (valid members; you own it).",
  method: 'post',
  path: '/api/v2/groups/{handle}/markers',
  positionals: [handleArg],
  auth: true,
  body: [s('title', 'Title', { required: true }), s('place_id', 'Saved place id (see `sola place save`)', { flag: 'place', required: true }), ...markerFields],
  readable: (m: { id: string; title: string }) => `Created marker ${m.title} (${m.id}).`,
})

const markerId = [{ name: 'id', describe: 'Marker id' }]

const markerGet = op({ group: 'marker', name: 'get', describe: 'Show a map marker.', method: 'get', path: '/api/v2/markers/{id}', positionals: markerId })

const markerUpdate = op({
  group: 'marker',
  name: 'update',
  describe: 'Change a marker (its owner or a group manager).',
  method: 'patch',
  path: '/api/v2/markers/{id}',
  positionals: markerId,
  auth: true,
  body: [s('title', 'Title'), s('place_id', 'Saved place id', { flag: 'place' }), ...markerFields],
})

const markerDelete = op({
  group: 'marker',
  name: 'delete',
  describe: 'Delete a marker for good (its owner or a group manager).',
  method: 'delete',
  path: '/api/v2/markers/{id}',
  positionals: markerId,
  auth: true,
  done: (a: Args) => `Deleted marker ${a.positional.id}.`,
})

export const markerCommands = [markerList, markerGroup, markerCreate, markerGet, markerUpdate, markerDelete]

const trackFields: Field[] = [
  s('description', 'Description'),
  s('name', 'Site-wide slug (1-80 of a-z 0-9 - _); default from the group handle', { flag: 'slug' }),
  s('start_date', 'First day (YYYY-MM-DD)'),
  s('end_date', 'Last day (YYYY-MM-DD)'),
  s('image_url', 'Icon shown on the schedule'),
  bool('private', "Only managers and the track's managers see its events"),
  list('manager_ids', "The track's managers (user ids); replaces them", { flag: 'managers' }),
]

const trackList = op({
  group: 'track',
  name: 'list',
  describe: "A group's programs (tracks) you may see.",
  method: 'get',
  path: '/api/v2/groups/{handle}/tracks',
  positionals: [handleArg],
  readable: (d: { data: unknown[] }) => autoTable(d.data, ['id', 'title', 'name', 'start_date', 'end_date', 'private'], 'No programs.'),
})

const trackCreate = op({
  group: 'track',
  name: 'create',
  describe: 'Create a program (track) in a group (group managers).',
  method: 'post',
  path: '/api/v2/groups/{handle}/tracks',
  positionals: [handleArg],
  auth: true,
  body: [s('title', 'Title', { required: true }), ...trackFields],
  readable: (t: { id: string; title: string }) => `Created program ${t.title} (${t.id}).`,
})

const trackId = [{ name: 'id', describe: 'Track id' }]

const trackGet = op({ group: 'track', name: 'get', describe: 'Show a program (track) and its managers.', method: 'get', path: '/api/v2/tracks/{id}', positionals: trackId })

const trackUpdate = op({
  group: 'track',
  name: 'update',
  describe: 'Change a program (track) (group managers).',
  method: 'patch',
  path: '/api/v2/tracks/{id}',
  positionals: trackId,
  auth: true,
  body: [s('title', 'Title'), ...trackFields],
})

const trackDelete = op({
  group: 'track',
  name: 'delete',
  describe: 'Delete a program (track); its events stay, outside any track.',
  method: 'delete',
  path: '/api/v2/tracks/{id}',
  positionals: trackId,
  auth: true,
  done: (a: Args) => `Deleted program ${a.positional.id}.`,
})

export const trackCommands = [trackList, trackCreate, trackGet, trackUpdate, trackDelete]

// Group-level map and schedule commands (`sola group ...`).
const floorPlan = op({
  group: 'group',
  name: 'floor-plan',
  describe: "The group's floor plan and venues.",
  method: 'get',
  path: '/api/v2/groups/{handle}/floor-plan',
  positionals: [handleArg],
  query: [bool('compact', 'Compact form')],
})

const floorPlanSet = op({
  group: 'group',
  name: 'floor-plan-set',
  describe: "Save the group's floor plan (group managers).",
  method: 'put',
  path: '/api/v2/groups/{handle}/floor-plan',
  positionals: [handleArg],
  auth: true,
  body: [json('floor_plan', 'The plan (JSON object, or @FILE)', { required: true })],
  readable: () => 'Floor plan saved.',
  examples: ['sola group floor-plan-set my-meetup --floor-plan @plan.json'],
})

const floorPlanRemove = op({
  group: 'group',
  name: 'floor-plan-remove',
  describe: "Remove the group's floor plan (group managers).",
  method: 'delete',
  path: '/api/v2/groups/{handle}/floor-plan',
  positionals: [handleArg],
  auth: true,
  done: (a: Args) => `Removed the floor plan of ${a.positional.handle}.`,
})

const floorPlanArt = op({
  group: 'group',
  name: 'floor-plan-svg',
  describe: "The static layer of the group's floor plan as SVG (printed as is).",
  method: 'get',
  path: '/api/v2/groups/{handle}/floor-plan/art.svg',
  positionals: [handleArg],
  query: [s('v', 'Version (cache key)')],
  text: true,
  examples: ['sola group floor-plan-svg my-meetup > plan.svg'],
})

const partners = op({
  group: 'group',
  name: 'partners',
  describe: "Set the group's partner groups (group managers): whose events and venues it shares.",
  method: 'put',
  path: '/api/v2/groups/{handle}/partners',
  positionals: [handleArg],
  auth: true,
  body: [list('event_union', 'Groups whose events show in this schedule (ids)', { flag: 'events' }), list('venue_union', 'Groups whose venues it may book (ids)', { flag: 'venues' })],
})

const schedule = op({
  group: 'group',
  name: 'schedule',
  describe: "The group's schedule: events overlapping a range of local dates (default: 30 days from today).",
  method: 'get',
  path: '/api/v2/groups/{handle}/schedule',
  positionals: [handleArg],
  query: [
    s('start_date', 'First local date (YYYY-MM-DD)'),
    s('end_date', 'Last local date (YYYY-MM-DD), inclusive'),
    tz('timezone', 'IANA zone the dates are read in'),
    s('track_id', 'Only this program', { flag: 'track' }),
    s('venue_id', 'Only this venue', { flag: 'venue' }),
    bool('joined', 'Only events you attend'),
    bool('skip_multi_day', 'Leave out events spanning several days'),
  ],
  readable: (d: { data: EventSummary[] }) => eventsTable(d.data),
})

export const groupMapCommands: Command<Context>[] = [floorPlan, floorPlanSet, floorPlanRemove, floorPlanArt, partners, schedule]
