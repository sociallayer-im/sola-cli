// Event times: the API wants RFC 3339 with an offset. The CLI also accepts a local wall-clock time
// ("YYYY-MM-DD HH:mm[:ss]") in an IANA zone and converts it with Intl (no tz database dependency).
import { UsageError } from './args.ts'

const WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/

interface Wall {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
}

export function assertTimeZone(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone
  } catch {
    throw new UsageError(`Unknown time zone "${tz}" (use an IANA name such as Asia/Shanghai).`)
  }
}

export function isLocalTime(input: string): boolean {
  return LOCAL.test(input)
}

// Convert a --start/--end value to an RFC 3339 UTC string ("2026-12-20T02:00:00Z").
// `tz` is needed only when the input has no offset.
export function toUtc(input: string, tz: string | undefined, flag: string): string {
  const off = WITH_OFFSET.exec(input)
  if (off) {
    const wall = wallOf(off, input, flag)
    const zone = off[8] ?? 'Z'
    const offsetMin = zone.toUpperCase() === 'Z' ? 0 : sign(zone) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)))
    if (Math.abs(offsetMin) >= 24 * 60 || Number(zone.slice(4, 6) || 0) > 59) {
      throw new UsageError(`--${flag}: invalid offset in "${input}".`)
    }
    // Fractions of a second are kept to the millisecond (finer digits are truncated).
    const millis = off[7] ? Math.floor(Number(off[7]) * 1000) : 0
    return iso(utcOfWall(wall) - offsetMin * 60_000 + millis)
  }
  const local = LOCAL.exec(input)
  if (!local) {
    throw new UsageError(
      `--${flag} must be an ISO time with offset (2026-12-20T10:00:00+08:00) or a local time "YYYY-MM-DD HH:mm" with --timezone; got "${input}".`,
    )
  }
  if (tz === undefined) throw new UsageError(`--${flag} "${input}" has no offset; pass --timezone (an IANA zone).`)
  return iso(zonedToUtc(wallOf(local, input, flag), assertTimeZone(tz), input, flag))
}

// Show an instant as "YYYY-MM-DD HH:mm" in a zone (UTC when the zone is unknown or missing).
export function formatInZone(isoTime: string, tz: string | null | undefined): string {
  const ms = Date.parse(isoTime)
  if (Number.isNaN(ms)) return isoTime
  let zone = 'UTC'
  if (tz) {
    try {
      zone = assertTimeZone(tz)
    } catch {
      zone = 'UTC'
    }
  }
  const w = wallIn(zone, ms)
  return `${w.y}-${pad(w.mo)}-${pad(w.d)} ${pad(w.h)}:${pad(w.mi)} ${zone}`
}

function sign(zone: string): number {
  return zone.startsWith('-') ? -1 : 1
}

function wallOf(m: RegExpExecArray, input: string, flag: string): Wall {
  const w: Wall = {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    h: Number(m[4]),
    mi: Number(m[5]),
    s: Number(m[6] ?? 0),
  }
  const t = new Date(utcOfWall(w))
  const real =
    t.getUTCFullYear() === w.y && t.getUTCMonth() + 1 === w.mo && t.getUTCDate() === w.d &&
    t.getUTCHours() === w.h && t.getUTCMinutes() === w.mi && t.getUTCSeconds() === w.s
  if (!real) throw new UsageError(`--${flag}: "${input}" is not a valid date and time.`)
  return w
}

function utcOfWall(w: Wall): number {
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s)
}

function wallIn(tz: string, ms: number): Wall {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(ms)
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') }
}

function offsetAt(tz: string, ms: number): number {
  const whole = Math.floor(ms / 1000) * 1000
  return utcOfWall(wallIn(tz, whole)) - whole
}

// The instant whose wall clock in `tz` is `w`. Offsets are sampled a day either side, which covers every
// transition; when the wall time occurs twice (DST ends) the earlier instant wins, and a wall time skipped
// by a transition (DST starts) is an error rather than a silent shift.
function zonedToUtc(w: Wall, tz: string, input: string, flag: string): number {
  const guess = utcOfWall(w)
  const candidates = [...new Set([offsetAt(tz, guess - 86_400_000), offsetAt(tz, guess), offsetAt(tz, guess + 86_400_000)])]
    .map((o) => guess - o)
    .filter((t) => utcOfWall(wallIn(tz, t)) === guess)
    .toSorted((a, b) => a - b)
  const first = candidates[0]
  if (first === undefined) throw new UsageError(`--${flag}: "${input}" does not exist in ${tz} (clocks skip it).`)
  return first
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z')
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
