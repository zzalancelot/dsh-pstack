import { channel } from 'node:diagnostics_channel'
import type { WorkspaceSettings } from './workspace-services.mjs'

const events = channel('pstack.capacity')
type Resource = 'models' | 'checks'
type Limits = Record<Resource | 'writers' | 'workers', number>
type Wait = { id:string, accept:()=>void, cancel:()=>void }

// One plugin instance. The parent never enters the worker queues.
export function createBudget(settings: WorkspaceSettings, signal: AbortSignal, wake: () => void) {
  if (!settings.teamGovernance && !settings.teamElastic) return
  const ceiling: Limits = {workers:settings.teamMaxWorkers ?? 8, models:settings.teamModels ?? 4,
    writers:settings.teamWriters ?? 3, checks:settings.teamChecks ?? 2}
  const limits = {...ceiling}
  const queue: Record<Resource, Wait[]> = { models:[], checks:[] }
  const busy = {models:new Set<string>(),checks:new Set<string>()}
  let cooldown = 0, delay = 0, timer: NodeJS.Timeout | undefined
  function emit(action:string, resource?:Resource, id?:string) {
    if (events.hasSubscribers) events.publish({at:Date.now(), action, resource, id, limits:{...limits},
      models:busy.models.size, checks:busy.checks.size, waiting:queue.models.length, cooldown})
  }
  function drain(key: Resource) {
    if (signal.aborted || (key === 'models' && cooldown > Date.now())) return
    while (busy[key].size < limits[key] && queue[key].length) queue[key].shift()!.accept()
  }
  function release(key:Resource, id:string) {
    if (busy[key].delete(id)) { emit('release',key,id); drain(key) }
  }
  function acquire(key:Resource, id:string, stop?:AbortSignal) {
    signal.throwIfAborted()
    stop?.throwIfAborted()
    if (busy[key].has(id) || queue[key].some(w => w.id === id)) throw new Error('Duplicate resource request')
    return new Promise<void>((resolve,reject) => {
      const cleanup = () => stop?.removeEventListener('abort', wait.cancel)
      const wait = {id, accept() {
        cleanup()
        busy[key].add(id)
        emit('acquire',key,id)
        resolve()
      }, cancel() {
        cleanup()
        const i = queue[key].indexOf(wait)
        if (i >= 0) queue[key].splice(i,1)
        emit('cancel',key,id)
        reject(new Error('Resource wait cancelled'))
      }}
      stop?.addEventListener('abort',wait.cancel,{once:true})
      queue[key].push(wait)
      emit('queue',key,id)
      drain(key)
    })
  }
  function throttle() {
    if (signal.aborted || cooldown > Date.now()) return
    delay = Math.min(30000, delay ? delay * 2 : 1000)
    cooldown = Date.now() + delay
    emit('backoff')
    clearTimeout(timer)
    timer = setTimeout(() => { cooldown = 0; emit('resume'); drain('models'); wake() },delay)
    timer.unref()
  }
  // Only an in-process operator can reduce or restore the configured ceiling.
  function resize(input: unknown) {
    if (!input || typeof input !== 'object') return
    for (const key of Object.keys(limits) as (keyof Limits)[]) {
      const n = (input as Partial<Limits>)[key]
      if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= ceiling[key]) limits[key] = n
    }
    emit('resize')
    drain('models')
    drain('checks')
    wake()
  }
  const control = channel('pstack.capacity.resize')
  control.subscribe(resize)
  signal.addEventListener('abort',() => {
    control.unsubscribe(resize)
    clearTimeout(timer)
    for (const w of [...queue.models,...queue.checks]) w.cancel()
  },{once:true})
  return { limits, acquire, release, throttle, resize,
    saturated: () => cooldown > Date.now() || busy.models.size >= limits.models || queue.models.length > 0,
    end(id:string,success=false) {
      queue.models.find(w=>w.id===id)?.cancel()
      if (success && busy.models.has(id) && !cooldown) delay = 0
      const full = busy.models.size >= limits.models
      release('models',id)
      if (full && busy.models.size < limits.models) wake()
    } }
}
