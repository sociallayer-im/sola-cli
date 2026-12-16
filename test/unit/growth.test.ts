// Growth commands (campaigns, hackathons, community projects, OAuth): the hand-written flag shorthands.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UsageError } from '../../src/args.ts'
import { mediaList } from '../../src/commands/campaign.ts'
import { galleryList, trackList } from '../../src/commands/hackathon.ts'
import { basicAuth, originOf, scopeParam } from '../../src/commands/oauth.ts'

const usage = (pattern: RegExp) => (e: unknown) => e instanceof UsageError && pattern.test(e.message)

test('hackathon tracks: comma titles, or JSON titles and {id, title, description, color} to keep tracks', () => {
  assert.deepEqual(trackList('AI, Web3,,', 'tracks'), [{ title: 'AI' }, { title: 'Web3' }])
  assert.deepEqual(trackList('[{"id":"t1","title":"AI","color":"#ff0000","extra":1},"Web3, DeFi"]', 'tracks'), [{ id: 't1', title: 'AI', color: '#ff0000' }, { title: 'Web3, DeFi' }])
  assert.deepEqual(trackList('[]', 'tracks'), [])
  assert.throws(() => trackList('{"title":"AI"}', 'tracks'), usage(/--tracks must be a JSON array/))
  assert.throws(() => trackList('[{"name":"AI"}]', 'tracks'), usage(/each track must be a title/))
  assert.throws(() => trackList('[{"id":1,"title":"AI"}]', 'tracks'), usage(/a track's "id" must be a string/))
})

test('image lists: campaign media and community project gallery take URLs or JSON', () => {
  assert.deepEqual(mediaList('https://x/a.png, https://x/b.png', 'media'), [{ type: 'image', url: 'https://x/a.png' }, { type: 'image', url: 'https://x/b.png' }])
  assert.deepEqual(mediaList('[{"type":"image","url":"https://x/a.png"},"https://x/b.png"]', 'media'), [{ type: 'image', url: 'https://x/a.png' }, { type: 'image', url: 'https://x/b.png' }])
  assert.throws(() => mediaList('[{"src":"x"}]', 'media'), usage(/each image must be a URL/))
  assert.deepEqual(galleryList('https://x/a.png', 'gallery'), [{ url: 'https://x/a.png' }])
  assert.deepEqual(galleryList('[{"url":"https://x/a.png","caption":null},{"url":"https://x/b.png","caption":"B"}]', 'gallery'), [{ url: 'https://x/a.png', caption: null }, { url: 'https://x/b.png', caption: 'B' }])
  assert.throws(() => galleryList('[{"url":"u","caption":3}]', 'gallery'), usage(/a caption must be text/))
})

test('oauth helpers: scopes, the API origin and form-encoded Basic credentials', () => {
  assert.equal(scopeParam('openid,profile  email'), 'openid profile email')
  assert.equal(originOf('https://api.example/api/v2'), 'https://api.example')
  assert.equal(originOf('http://localhost:4000/prefix/api/v2'), 'http://localhost:4000/prefix')
  assert.equal(basicAuth('a b', 'x:y'), `Basic ${Buffer.from('a+b:x%3Ay').toString('base64')}`)
})
