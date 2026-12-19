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
