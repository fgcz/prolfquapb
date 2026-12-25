import type { Result } from './types.ts'

export const base = '/prolfqua'
export const api = base + '/api'
export const workspaces = api + '/workspaces'
export async function get<T>(url: string, method = 'GET', data?: unknown): Promise<T> {
  const body = data instanceof File ? data : JSON.stringify(data)
  const response = await fetch(url, { method, body }).catch(() => {
    throw Error('Cannot reach the prolfqua server. Check your connection and try again.')
  })
  const value = await response.json()
  if (!response.ok) throw Error(value.error)
  return value
}

export async function readTable(url: string) {
  const [{ parquetReadObjects }, { compressors }, response] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
    fetch(url)
  ])
  if (!response.ok) throw Error((await response.json()).error)
  return (await parquetReadObjects({ file: await response.arrayBuffer(), compressors })) as unknown as Result[]
}
