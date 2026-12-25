import type { Result } from './types.ts'

export const base = '/prolfqua'
export const api = base + '/api'
export const workspaces = api + '/workspaces'

// Workspace URLs grant access to the data. Use the operation label for all diagnostics.
async function request(operation: string, url: string, method: string, body?: BodyInit) {
  const response = await fetch(url, { method, body }).catch(() => {
    throw Error(operation + ' failed. Cannot reach the prolfqua server. Check your connection and try again.')
  })
  return checked(response, operation, method)
}

async function checked(response: Response, operation: string, method: string) {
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

// Fetch has no upload progress events. Let the browser report bytes sent for large APB files.
export async function uploadAPB<T>(file: File, progress: (loaded: number, total: number) => void): Promise<T> {
  const result = await new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', workspaces)
    xhr.upload.onprogress = (event) => progress(event.loaded, event.total || file.size)
    xhr.upload.onload = () => progress(file.size, file.size)
    xhr.onerror = () => reject(Error('Upload APB failed. Check your connection and try again.'))
    xhr.onload = () => resolve(new Response(xhr.responseText || null, { status: xhr.status }))
    xhr.send(file)
  })
  const { response, context } = await checked(result, 'Upload APB', 'POST')
  return readJson(response, context)
}

type Download = { state: 'ready' | 'verifying' } | { state: 'downloading'; bytes: number; total: number }

export async function prepareExample(id: string, progress: (state: Download) => void) {
  const url = api + '/examples/' + id
  let state = await get<Download>('Download benchmark', url, 'POST')
  while (state.state !== 'ready') {
    progress(state)
    await new Promise((resolve) => setTimeout(resolve, 400))
    state = await get<Download>('Check benchmark download', url)
  }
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
