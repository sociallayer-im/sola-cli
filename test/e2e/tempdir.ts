// Temporary config directory for the e2e run, removed only when we created it.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export const PREFIX = 'sola-cli-e2e-'

export function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), PREFIX))
}

// Removes `dir` only if it is a directory this run created: directly under the system temp dir and named with our
// prefix. Anything else (undefined after a failed setup, ".", a home directory) is left alone.
export async function removeTempDir(
  dir: string | undefined,
  remove: (path: string, opts: { recursive: true; force: true }) => Promise<void> = rm,
): Promise<boolean> {
  if (!dir) return false
  const abs = resolve(dir)
  if (dirname(abs) !== resolve(tmpdir()) || !basename(abs).startsWith(PREFIX)) return false
  await remove(abs, { recursive: true, force: true })
  return true
}
