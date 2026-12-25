import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { app } from '../server/http.ts'
import { checkManifest } from '../server/archive.ts'
import { lifetime, Store, token } from '../server/store.ts'
import type { Job, Workspace, Sample } from '../src/types.ts'

test('manifest paths stay inside an uploaded APB directory', () => {
  const meta = { format: 'apb2-parsed-levels-parquet', levels: { protein: { obs: { file: '../outside' } } } }
  assert.throws(() => checkManifest(meta), /path/)
})

test('unused workspaces expire after 30 days', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apb-'))
  t.after(() => rm(dir, { recursive: true }))
  const store = new Store(dir)
  const { mkdir } = await import('node:fs/promises')
  const old = token()
  const recent = token()
  await mkdir(join(dir, old))
  await mkdir(join(dir, recent))
  const earlier = new Date(Date.now() - lifetime - 1)
  await utimes(join(dir, old), earlier, earlier)
  await store.sweep()
  assert.deepEqual(await store.ids(), [recent])
})

test('both Zenodo inputs run through the mounted HTTP API on private copies', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apb-'))
  const server = await app(dir)
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/prolfqua/api'
  const api = async (path: string, method = 'GET', data?: unknown, status = 200) => {
    const res = await fetch(url + path, { method, body: data ? JSON.stringify(data) : undefined })
    if (res.status !== status) assert.fail(path + ' ' + res.status + ' ' + (await res.text()))
    return res
  }
  const examples = await (await api('/examples')).json()
  assert.equal(examples.length, 2)
  for (const example of examples) {
    const source = 'examples/' + example.id + '/result.parquet/manifest.json'
    const before = await readFile(source)
    const ws: Workspace = await (await api('/workspaces?example=' + example.id, 'POST', undefined, 201)).json()
    const path = '/workspaces/' + ws.id
    const a: Sample[] = await (await api(path + '/annotation')).json()
    assert.equal(a.length, example.runs)
    const qc = await (await api(path + '/plots/qc')).json()
    assert.equal(qc.missing.length, example.runs)
    assert.equal(qc.pca.coords.length, example.runs)
    const ref = a.find((row) => row.CONTROL === 'C')!.group
    const groups = [...new Set(a.map((r) => r.group))]
    assert.equal(groups.length, example.groups)
    const request = {
      samples: a,
      contrasts: groups
        .filter((g) => g !== ref)
        .map((g) => ({ name: g + '_vs_' + ref, expression: 'G_' + g + ' - G_' + ref })),
      settings: { level: 'protein', values: 'peptide', normalization: 'vsn', method: { name: 'lm_impute' } }
    }
    await api(path + '/dea/invalid', 'PUT', { ...request, contrasts: [{ name: 'bad', expression: 'fn()' }] }, 422)
    const fit = async (name: string) => {
      await api(path + '/dea/' + name, 'PUT', request, 202)
      let job: Job
      do {
        await wait(500)
        const state: Workspace = await (await api(path)).json()
        job = state.jobs.find((j) => j.name === name)!
      } while (['running', 'queued'].includes(job.state))
      assert.equal(job.state, 'done', job.error)
      assert.ok(job.rows! > 0)
      console.log(example.label, name, job.rows, 'rows')
      const bytes = await (await api(path + '/dea/' + name + '/contrasts')).arrayBuffer()
      assert.equal(Buffer.from(bytes).subarray(0, 4).toString(), 'PAR1')
    }
    await fit('first')
    assert.deepEqual(await readFile(source), before)
    if (example.groups === 2) {
      await api(path + '/annotation', 'PUT', a.slice(1))
      assert.equal((await (await api(path + '/annotation/original')).json()).length, 6)
      request.samples = a.slice(1)
      request.settings.method.name = 'limma'
      await fit('second')
      const comparison = await (await api(path + '/comparison?dea=first,second')).json()
      assert.ok(comparison.coverage.length && comparison.conflicts.length && comparison.aligned.length)
      for (const field of ['annotation.tsv', 'settings.yaml', 'record.json', 'xlsx', 'h5ad']) {
        assert.ok((await (await api(path + '/dea/first/' + field)).arrayBuffer()).byteLength > 0)
      }
      const archive = await (await api(path + '/download')).arrayBuffer()
      const uploaded = await fetch(url + '/workspaces', { method: 'POST', body: archive })
      assert.equal(uploaded.status, 201)
      const restored: Workspace = await uploaded.json()
      assert.deepEqual(restored.jobs.map((j) => j.rows).sort(), [5823, 6361])
      const kept = await (await api('/workspaces/' + restored.id + '/dea/second/request')).json()
      assert.equal(kept.samples.length, 5)
      assert.equal(kept.contrasts[0].expression, 'G_B - G_A')
      await api(path + '/dea/first', 'DELETE')
      await api(path + '/dea/first/contrasts', 'GET', undefined, 404)
      const remaining = await (await api(path)).json()
      assert.deepEqual(
        remaining.jobs.map((j: Job) => j.name),
        ['second']
      )
      await api(path + '/dea/second/xlsx')
      const after = await (await api(path + '/download')).arrayBuffer()
      const restoredAfter = await fetch(url + '/workspaces', { method: 'POST', body: after })
      assert.deepEqual(
        (await restoredAfter.json()).jobs.map((j: Job) => j.name),
        ['second']
      )
    }
    await api(path, 'DELETE')
    await api(path, 'GET', undefined, 404)
  }
})
