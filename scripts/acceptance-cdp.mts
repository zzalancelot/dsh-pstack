import type { Fixture } from './fixtures.mjs'

export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
export async function until<T>(fn: () => T | Promise<T>, timeout = 25000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await pause(150)
  }
  throw new Error('Acceptance wait timed out')
}

interface Pending {
  resolve: (result: Fixture) => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}
export async function connect(url: string) {
  const ws = new WebSocket(url), pending = new Map<number, Pending>()
  let id = 0
  const listeners = new Map<string, (params: Fixture) => void>()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const waiter = pending.get(message.id)
      if (!waiter) return
      pending.delete(message.id)
      clearTimeout(waiter.timeout)
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)))
      else waiter.resolve(message.result)
    } else listeners.get(message.method)?.(message.params)
  })
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  return {
    on: (name: string, fn: (params: Fixture) => void) => listeners.set(name, fn),
    close: () => ws.close(),
    call(method: string, params: Record<string, unknown> = {}) {
      return new Promise<Fixture>((resolve, reject) => {
        const key = ++id, timeout = setTimeout(() => {
          pending.delete(key)
          reject(new Error(`CDP timeout: ${method}`))
        }, 30000)
        pending.set(key, { resolve, reject, timeout })
        ws.send(JSON.stringify({ id: key, method, params }))
      })
    }
  }
}
