import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { openPromise } from 'yauzl'
import { analysisName } from './validation.ts'

export const limit = 2_000_000_000
const segment = /^[^/\\:\x00-\x1f]+$/
function valid(s: string) {
  return segment.test(s) && s !== '.' && s !== '..'
}

// The R catalog follows table file names from the manifest. Only allow local path components.
export function checkManifest(manifest: Record<string, unknown>) {
  if (manifest.format !== 'apb2-parsed-levels-parquet' || !manifest.levels)
    throw Error('Expected an APB Parquet result.')
  function check(item: unknown) {
    if (!item || typeof item !== 'object') return
    for (const [key, value] of Object.entries(item)) {
      if ((key === 'file' || key === 'directory') && (typeof value !== 'string' || !valid(value))) {
        throw Error('Invalid path in APB manifest.')
      }
      check(value)
    }
  }
  if (!Object.keys(manifest.levels).every(valid)) throw Error('Invalid APB level.')
  check(manifest)
}

export async function unpack(root: string) {
  const zip = await openPromise(join(root, 'upload.zip'), { strictFileNames: true })
  let total = 0
  let folder: string | undefined
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith('/') || entry.fileName.startsWith('__MACOSX/')) continue
      const parts = entry.fileName.split('/')
      if (!parts.every(valid) || entry.externalFileAttributes >>> 28 === 10) throw Error('Invalid ZIP path.')
      if (parts.at(-1) === '.DS_Store') continue
      if (parts.at(-1) === 'manifest.json') {
        if (folder !== undefined) throw Error('Upload one APB result per ZIP.')
        folder = parts.slice(0, -1).join('/')
      }
      const rerun =
        parts.at(-3) === 'prolfquapb' &&
        analysisName.test(parts.at(-2) ?? '') &&
        ['annotation.tsv', 'settings.yaml', 'record.json'].includes(parts.at(-1)!)
      if (!rerun && !entry.fileName.endsWith('.parquet') && parts.at(-1) !== 'manifest.json') continue
      total += entry.uncompressedSize
      if (total > limit) throw Error('The extracted APB result exceeds 2 GB.')
      const file = join(root, 'unpacked', ...parts)
      await mkdir(dirname(file), { recursive: true })
      await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(file, { flags: 'wx' }))
    }
  } finally {
    zip.close()
  }
  if (folder === undefined) throw Error('Missing APB manifest.json in the ZIP.')
  const from = join(root, 'unpacked', folder)
  checkManifest(JSON.parse(await readFile(join(from, 'manifest.json'), 'utf8')))
  await rename(from, join(root, 'result.parquet'))
}
