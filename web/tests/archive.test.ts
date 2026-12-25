import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { unpack } from '../server/archive.ts'
import { execute } from '../server/store.ts'

test('an APB ZIP retains rerun files in the analysis folder only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'apbzip-'))
  t.after(() => rm(root, { recursive: true }))
  const dir = join(root, 'x.parquet', 'prolfquapb', 'one')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(root, 'x.parquet', 'manifest.json'),
    JSON.stringify({
      format: 'apb2-parsed-levels-parquet',
      levels: { protein: { directory: 'protein' } }
    })
  )
  const files = ['annotation.tsv', 'settings.yaml', 'record.json']
  for (const file of files) await writeFile(join(dir, file), file)
  await execute('zip', ['-qr', 'upload.zip', 'x.parquet'], { cwd: root })
  await unpack(root)
  for (const file of files)
    assert.equal(await readFile(join(root, 'result.parquet', 'prolfquapb', 'one', file), 'utf8'), file)
})
