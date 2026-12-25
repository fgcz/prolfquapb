import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Job, Method, RequestData, Sample, Workspace } from '../src/types.ts'

export const execute = promisify(execFile)
export const token = () => randomBytes(24).toString('hex')
export const idPattern = /^[a-f0-9]{48}$/
export const lifetime = 30 * 86400_000
export async function json<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8'))
}
export async function save(file: string, value: unknown) {
  const part = file + '.' + token()
  await writeFile(part, JSON.stringify(value))
  await rename(part, file)
}
export function worker(...args: string[]) {
  return execute('Rscript', ['--vanilla', 'worker.R', ...args], { maxBuffer: 8_000_000 })
}
export function message(error: unknown) {
  if (!(error instanceof Error)) return 'Operation failed'
  if ('stderr' in error) {
    const lines = String(error.stderr).split('\n')
    return lines.find((line) => line.startsWith('Error')) ?? 'The R process failed.'
  }
  return error.message
}

export class Store {
  base: string
  methods: Method[] = []
  private working = new Set<string>()
  private queue = Promise.resolve()

  constructor(directory: string) {
    this.base = resolve(directory)
  }

  async init() {
    await mkdir(this.base, { recursive: true, mode: 0o700 })
    const file = join(this.base, 'methods.json')
    await worker('methods', file)
    this.methods = await json(file)
    await this.sweep()
    for (const id of await this.ids()) {
      const root = join(this.base, id)
      for (const job of await this.jobs(root)) {
        if (job.state === 'running' || job.state === 'queued') {
          await save(join(root, 'jobs', job.name, 'state.json'), {
            ...job,
            state: 'failed',
            error: 'The server stopped during the analysis.'
          })
        }
      }
    }
  }
  async ids() {
    return (await readdir(this.base)).filter((id) => idPattern.test(id))
  }
  async expired(root: string) {
    return !this.working.has(root) && Date.now() - (await stat(root)).mtimeMs >= lifetime
  }
  async sweep() {
    for (const id of await this.ids()) {
      const root = join(this.base, id)
      if (await this.expired(root)) await rm(root, { recursive: true, force: true })
    }
  }
  async open(id: string) {
    if (!idPattern.test(id)) return
    const root = join(this.base, id)
    if (await this.expired(root)) return
    const now = new Date()
    await utimes(root, now, now)
    return root
  }
  async jobs(root: string) {
    const dir = join(root, 'jobs')
    const jobs = await Promise.all((await readdir(dir)).map((name) => json<Job>(join(dir, name, 'state.json'))))
    return jobs
  }
  async describe(root: string, id: string): Promise<Workspace> {
    return { ...(await json<Workspace>(join(root, 'info.json'))), id, jobs: await this.jobs(root) }
  }
  async annotation(root: string) {
    return json<Sample[]>(join(root, 'annotation.json'))
  }
  busy(root: string) {
    return this.working.has(root)
  }
  async remove(root: string, name: string) {
    if (this.busy(root)) throw Error('Wait for the current analysis to finish.')
    this.working.add(root)
    const folder = join(root, 'jobs', name)
    try {
      await stat(join(folder, 'state.json'))
      await worker('remove', root, name)
      await rm(folder, { recursive: true })
    } finally {
      this.working.delete(root)
    }
  }
  async submit(root: string, name: string, request: RequestData) {
    if (this.busy(root)) throw Error('Wait for the current analysis to finish.')
    this.working.add(root)
    const folder = join(root, 'jobs', name)
    const state = join(folder, 'state.json')
    const job: Job = { name, settings: request.settings, state: 'queued' }
    try {
      await mkdir(folder)
      await save(join(folder, 'request.json'), request)
      await save(state, job)
    } catch (error) {
      this.working.delete(root)
      throw error
    }
    this.queue = this.queue.then(async () => {
      try {
        await save(state, { ...job, state: 'running' })
        await worker('fit', root, name)
        const counts = await json<object>(join(folder, 'summary.json'))
        await save(state, { ...job, state: 'done', ...counts })
      } catch (error) {
        await save(state, { ...job, state: 'failed', error: message(error) })
      } finally {
        this.working.delete(root)
      }
    })
    return job
  }
}
