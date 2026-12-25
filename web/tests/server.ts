import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

export async function startServer(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'apb-'))
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const address = socket.address()
  assert.ok(address && typeof address !== 'string')
  socket.close()
  await once(socket, 'close')
  const url = 'http://127.0.0.1:' + address.port + '/prolfqua'
  const server = spawn('Rscript', ['--vanilla', 'server.R', dir], {
    env: { ...process.env, PORT: String(address.port) },
    stdio: 'inherit'
  })
  t.after(async () => {
    if (server.kill()) await once(server, 'exit')
    await rm(dir, { recursive: true, force: true })
  })
  const deadline = Date.now() + 30_000
  while (!(await fetch(url + '/api/examples').catch(() => null))) {
    if (server.exitCode !== null || Date.now() > deadline) assert.fail('plumber2 failed to start')
    await wait(100)
  }
  return url
}
