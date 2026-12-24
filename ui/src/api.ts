let line: Promise<unknown> = Promise.resolve()

/** The server rewrites the whole list on every change, so changes go one at a time or they'd overwrite each other. */
export function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (method === 'GET') return call<T>(path, method)
  const p = line.then(() => call<T>(path, method, body))
  line = p.catch(() => {})
  return p
}

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`)
  return j
}
