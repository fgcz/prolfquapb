import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, readTable } from '../src/api.ts'
import { startServer } from './server.ts'

test('unmatched API requests report the received method without echoing workspace URLs', async (t) => {
  const base = await startServer(t)
  const path = base + '/api/workspaces'
  const id = 'a'.repeat(48)
  for (const endpoint of ['?example=QExactive_MaxQuant', '/' + id + '/plots/normalization', '/' + id + '/extra']) {
    const response = await fetch(path + endpoint)
    assert.equal(response.status, 404)
    assert.match(response.headers.get('Content-Type')!, /application\/json/)
    const { error } = await response.json()
    assert.match(error, /received GET/)
    assert.ok(!error.includes(id))
  }
  await assert.rejects(get('Read workspace', path + '/' + id), /Workspace not found/)
})

test('reading contrasts names the operation on an empty error or success response', async (t) => {
  const id = 'a'.repeat(48)
  for (const status of [502, 200]) {
    const stub = t.mock.method(globalThis, 'fetch', async () => new Response('', { status }))
    await assert.rejects(readTable('http://example.invalid/' + id + '/dea/job/contrasts'), (err: Error) => {
      assert.ok(err.message.includes('Read contrasts') && err.message.includes(String(status)))
      assert.match(err.message, /empty response/)
      assert.ok(!err.message.includes(id))
      return true
    })
    stub.mock.restore()
  }
})
