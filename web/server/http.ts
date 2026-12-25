import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, createWriteStream } from 'node:fs'
import { cp, mkdir, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { limit, unpack } from './archive.ts'
import { Store, execute, json, message, save, token, worker } from './store.ts'
import { analysisName, samples, validate } from './validation.ts'
import type { Example, Sample } from '../src/types.ts'

const base = '/prolfqua'
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.parquet': 'application/vnd.apache.parquet',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}
function reply(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}
async function send(res: ServerResponse, file: string, name?: string) {
  const size = (await stat(file)).size
  if (name) res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"')
  res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Content-Length': size })
  await pipeline(createReadStream(file), res)
}
async function body(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 4_000_000) throw Error('Request exceeds 4 MB.')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString())
}

async function upload(req: IncomingMessage, path: string, max: number) {
  const size = Number(req.headers['content-length'])
  if (!size || size > max) throw Error('Invalid upload size.')
  await pipeline(req, createWriteStream(path, { flags: 'wx' }))
}

async function create(store: Store, req: IncomingMessage, res: ServerResponse, url: URL) {
  const id = token()
  const temp = join(store.base, '.' + id)
  await mkdir(temp, { mode: 0o700 })
  try {
    await mkdir(join(temp, 'jobs'))
    const example = url.searchParams.get('example')
    if (example) {
      const index = await json<Example[]>('examples/index.json')
      if (!index.some((e) => e.id === example)) throw Error('Unknown example')
      await cp(join('examples', example), temp, { recursive: true })
    } else {
      const zip = join(temp, 'upload.zip')
      await upload(req, zip, limit)
      await unpack(temp)
      await rm(zip)
      await rm(join(temp, 'unpacked'), { recursive: true, force: true })
      await worker('inspect', temp, 'Uploaded result')
    }
    const rows = await store.annotation(temp)
    await save(join(temp, 'original.json'), rows)
    const result = await store.describe(temp, id)
    await rename(temp, join(store.base, id))
    reply(res, 201, result)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function route(store: Store, req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname
  const method = req.method
  const unknown = () => reply(res, 404, { error: 'Workspace or file not found.' })
  if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
    return reply(res, 403, { error: 'Use the application on the same host.' })
  }
  if (method === 'GET') {
    if (path === base || path === base + '/') return send(res, 'dist/index.html')
    if (/^\/prolfqua\/assets\/[a-zA-Z0-9_.-]+$/.test(path)) return send(res, join('dist/assets', basename(path)))
    if (path === base + '/api/examples') return send(res, 'examples/index.json')
    if (path === base + '/api/methods') return reply(res, 200, store.methods)
  }
  const prefix = base + '/api/workspaces'
  if (method === 'POST' && path === prefix) {
    if (Number(req.headers['content-length']) > limit) return reply(res, 413, { error: 'Upload limit is 2 GB.' })
    return create(store, req, res, url)
  }
  if (!path.startsWith(prefix + '/')) return unknown()
  const [id, action, name, field, ...extra] = path.slice(prefix.length + 1).split('/')
  const root = await store.open(id)
  if (!root || extra.length) return unknown()
  const result = join(root, 'result.parquet')
  if (!action) {
    if (method === 'GET') return reply(res, 200, await store.describe(root, id))
    if (method === 'DELETE' && !store.busy(root)) {
      await rm(root, { recursive: true })
      return reply(res, 200, { deleted: true })
    }
  }
  if (action === 'plots' && method === 'GET' && name === 'qc') return send(res, join(root, 'plots.json'))
  if (action === 'annotation') {
    const file = join(root, 'annotation.json')
    if (method === 'GET') return send(res, name === 'original' ? join(root, 'original.json') : file)
    if (method === 'PUT') {
      const original = await json<Sample[]>(join(root, 'original.json'))
      const rows = await body(req)
      samples(
        rows.filter((r: Sample) => r.file),
        original.map((r) => r.file)
      )
      await save(file, rows)
      return reply(res, 200, rows)
    }
    if (method === 'POST' && ['tsv', 'csv', 'xlsx'].includes(name)) {
      const source = join(root, token() + '.' + name)
      try {
        await upload(req, source, 4_000_000)
        await worker('annotation', root, source, source + '.json')
        return await send(res, source + '.json')
      } finally {
        await Promise.all([source, source + '.json'].map((file) => rm(file, { force: true })))
      }
    }
  }
  if (action === 'dea' && analysisName.test(name ?? '')) {
    const folder = join(root, 'jobs', name)
    if (method === 'DELETE' && !field) {
      await store.remove(root, name)
      return reply(res, 200, { deleted: true })
    }
    if (method === 'PUT' && !field) {
      const original = await json<Sample[]>(join(root, 'original.json'))
      const data = validate(
        await body(req),
        original.map((r) => r.file),
        store.methods
      )
      return reply(res, 202, await store.submit(root, name, data))
    }
    if (method === 'GET') {
      if (field === 'contrasts') return send(res, join(folder, 'contrasts.parquet'))
      if (field === 'request') return send(res, join(folder, 'request.json'))
      if (['settings.yaml', 'annotation.tsv', 'record.json'].includes(field)) {
        return send(res, join(result, 'prolfquapb', name, field), name + '-' + field)
      }
      if (field === 'xlsx' || field === 'h5ad') {
        const output = join(root, token() + '.' + field)
        try {
          await worker('export', root, name, output)
          return await send(res, output, name + '.' + field)
        } finally {
          await rm(output, { force: true })
        }
      }
    }
  }
  if (action === 'comparison' && method === 'GET') {
    const names = (url.searchParams.get('dea') ?? '').split(',')
    if (names.length < 2 || !names.every((n) => analysisName.test(n))) throw Error('Select analyses to compare.')
    const book = name === 'xlsx'
    const out = join(root, token() + (book ? '.xlsx' : '.json'))
    try {
      await worker('compare', root, out, ...names)
      return await send(res, out, book ? 'comparison.xlsx' : undefined)
    } finally {
      await rm(out, { force: true })
    }
  }
  if (action === 'download' && method === 'GET' && !store.busy(root)) {
    const target = join(root, token() + '.zip')
    try {
      await execute('zip', ['-q', '-r', target, 'result.parquet'], { cwd: root })
      return await send(res, target, 'result.parquet.zip')
    } finally {
      await rm(target, { force: true })
    }
  }
  if (store.busy(root)) return reply(res, 409, { error: 'Wait for the analysis to finish.' })
  unknown()
}

export async function app(directory: string) {
  const store = new Store(directory)
  await store.init()
  const timer = setInterval(() => void store.sweep(), 3600_000).unref()
  return createServer((req, res) => {
    route(store, req, res).catch((error) => {
      if (res.headersSent) return res.destroy()
      const missing = error.code === 'ENOENT'
      const exists = error.code === 'EEXIST'
      const detail = missing
        ? 'Workspace or file not found.'
        : exists
          ? 'Analysis name already used.'
          : message(error)
      reply(res, missing ? 404 : exists ? 409 : 422, { error: detail })
    })
  }).on('close', () => clearInterval(timer))
}
