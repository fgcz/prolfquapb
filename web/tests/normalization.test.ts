import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { startServer } from './server.ts'
import type { PreviewJob, Sample } from '../src/types.ts'

test('preview uses included samples and leaves workspace annotations and analyses alone', async (t) => {
  const base = (await startServer(t)) + '/api/workspaces'
  const ws = await (await fetch(base + '?example=QExactive_MaxQuant', { method: 'POST' })).json()
  const url = base + '/' + ws.id
  const samples: Sample[] = await (await fetch(url + '/annotation')).json()
  const path = url + '/plots/normalization'
  const submit = (method: string) =>
    fetch(path, {
      method: 'POST',
      body: JSON.stringify({
        samples: samples.slice(1).reverse(),
        values: 'peptide',
        normalization: method,
        calibration: true
      })
    })
  assert.equal((await submit('bad')).status, 422)
  const res = await submit('robscale')
  assert.equal(res.status, 202)
  let job: PreviewJob = await res.json()
  assert.equal((await submit('vsn')).status, 409)
  const deadline = Date.now() + 120_000
  while (job.state === 'queued' || job.state === 'running') {
    assert.ok(Date.now() < deadline)
    await wait(400)
    job = await (await fetch(path + '/' + job.name)).json()
  }
  assert.equal(job.state, 'done', job.error)
  const p = job.preview!
  assert.equal(p.before.length, 5)
  assert.equal(p.after.length, 5)
  for (const trend of [p.trendBefore, p.trendAfter]) {
    assert.ok(trend && trend.x.length === 80 && trend.y.length === trend.x.length)
    assert.ok(trend.y.every(Number.isFinite))
  }
  assert.notDeepEqual(p.trendBefore, p.trendAfter)
  assert.equal(p.views.observed.length, 100)
  assert.equal(p.views.imputed[0].length, 5)
  assert.ok(p.views.observed.flat().includes(null))
  assert.ok(p.views.imputed.flat().every(Number.isFinite))
  assert.equal(p.views.filledPca?.coords?.length, 5)
  assert.equal(p.spread.length, 3)
  assert.ok(p.check!.eta > 0 && p.check!.eta < 1)
  assert.equal(p.check!.null!.splits, 6)
  assert.deepEqual((await (await fetch(url)).json()).jobs, [])
  assert.deepEqual(await (await fetch(url + '/annotation')).json(), samples)
})
