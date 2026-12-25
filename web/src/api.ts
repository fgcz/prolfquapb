import type { Result } from './types.ts'

export const base = '/prolfqua'
export const api = base + '/api'
export const workspaces = api + '/workspaces'

// Workspace URLs grant access to the data. Use the operation label for all diagnostics.
async function request(operation: string, url: string, method: string, body?: BodyInit) {
  const response = await fetch(url, { method, body }).catch(() => {
    throw Error(operation + ' failed. Cannot reach the prolfqua server. Check your connection and try again.')
  })
  const context = operation + ' (' + method + ' HTTP ' + response.status + ')'
  if (!response.ok) {
    const error = await readJson(response, context)
    throw Error(context + ' — ' + (typeof error?.error === 'string' ? error.error : 'request failed.'))
  }
  return { response, context }
}

async function readJson(response: Response, context: string) {
  const text = await response.text().catch(() => {
    throw Error(context + ' — interrupted response.')
  })
  if (!text.trim()) throw Error(context + ' — empty response.')
  try {
    return JSON.parse(text)
  } catch {
    throw Error(context + ' — invalid JSON response.')
  }
}

export async function get<T>(operation: string, url: string, method = 'GET', data?: unknown): Promise<T> {
  const body = data instanceof File ? data : JSON.stringify(data)
  const { response, context } = await request(operation, url, method, body)
  return readJson(response, context)
}

export async function readTable(url: string) {
  const [{ parquetReadObjects }, { compressors }, { response, context }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
    request('Read contrasts', url, 'GET')
  ])
  const buffer = await response.arrayBuffer()
  if (!buffer.byteLength) throw Error(context + ' — empty response.')
  return (await parquetReadObjects({ file: buffer, compressors })) as unknown as Result[]
}
