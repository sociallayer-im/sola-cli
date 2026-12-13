import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTempDir, removeTempDir } from '../e2e/tempdir.ts'

test('e2e cleanup never removes anything it did not create', async () => {
  const calls: string[] = []
  const record = (path: string) => {
    calls.push(path)
    return Promise.resolve()
  }
  // setup failed before mkdtemp: nothing to remove
  assert.equal(await removeTempDir(undefined, record), false)
  assert.equal(await removeTempDir('', record), false)
  for (const dir of ['.', process.cwd(), homedir(), tmpdir(), join(tmpdir(), 'other-dir'), join(tmpdir(), 'sola-cli-e2e-x', 'nested')]) {
    assert.equal(await removeTempDir(dir, record), false, dir)
  }
  assert.deepEqual(calls, [])

  const dir = await makeTempDir()
  assert.equal(await removeTempDir(dir, record), true)
  assert.deepEqual(calls, [dir])
  assert.equal(await removeTempDir(dir), true)
})
