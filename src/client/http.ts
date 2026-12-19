import { isRecord } from '../shared/contracts.mjs'

type Body = Record<string, unknown> & { reason?: string }

// Browser JSON has no static type. Expose a checked envelope and narrow
// endpoint-specific fields at the point where a response is consumed.
export async function responseBody(response: Response): Promise<Body> {
  const value: unknown = await response.json().catch(() => null)
  if (!isRecord(value)) return { ok: false }
  const { reason, ...fields } = value
  return typeof reason === 'string' ? { ...fields, reason } : fields
}

export function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((part) => typeof part === 'string')
}

export function optionalStrings(value: Record<string, unknown>, names: string[]) {
  return names.every((name) => value[name] === undefined || typeof value[name] === 'string')
}

// Keep cancellation active through JSON parsing, including in WebViews without
// AbortSignal.any. Stop the deadline immediately on unmount or completion.
export async function fetchBody(url: string, options: RequestInit, timeout: number) {
  const controller = new AbortController()
  const parent = options.signal
  const timer = setTimeout(() => {
    controller.abort(Object.assign(new Error('请求超时'), { name: 'TimeoutError' }))
  }, timeout)
  const cancel = () => {
    clearTimeout(timer)
    controller.abort(parent?.reason)
  }
  if (parent?.aborted) cancel()
  else parent?.addEventListener('abort', cancel, { once: true })
  try {
    const response = await fetch(url, { ...options, signal: controller.signal })
    const data = await responseBody(response)
    if (controller.signal.aborted) throw controller.signal.reason
    return { response, data }
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', cancel)
  }
}
