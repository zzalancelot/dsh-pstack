import { sleepIdle, chooseOwner, orderTasks } from './persistent-team.mjs'
import { holdsSlot } from './parallel-work.mjs'
import { errorMessage } from '../shared/contracts.mjs'
import type { Lock, Save, Session, Task, Tree, Warn } from './workspace-domain.mjs'
import type { createTaskLifecycle } from './workspace-lifecycle.mjs'
interface SchedulerOptions {
  concurrency: number
  lifecycle: Pick<ReturnType<typeof createTaskLifecycle>, 'launch' | 'abortRequested' | 'observeAll'>
  save: Save
  locked: Lock
  trees: Map<string, Tree>
  // Existing assignments keep their lifetime when the parent leaves Full.
  canRun(session: Session): boolean
  visible?(agent: { session: Session }): boolean
  signal: AbortSignal
  warn: Warn
  advance?(tree: Tree): Promise<void>
  withCwdLock?: Lock
}
type Scope = Pick<Task, 'goalId' | 'writeScopes' | 'readFiles' | 'routing'>
import { LIVE, TERMINAL, unfinished } from './workspace-state.mjs'

// Unscoped writers take the whole directory. Use path boundaries, so a and ab can run together.
export function overlaps(a: string[] = [], b: string[] = []) {
  const paths = (list: string[]) => list.map(path => path.normalize('NFC').toLowerCase() + '/')
  return !a.length || !b.length || paths(a).some(x => paths(b).some(y => x.startsWith(y) || y.startsWith(x)))
}
// Symmetric write/read conflict shared by the scheduler and blockedBy. A Full
// (goal) task is read-only until granted, and only its own write scopes count.
// A legacy task without write scopes owns the whole directory, so its effective
// scopes are the empty list (which `overlaps` treats as everything) rather than
// "no scopes", keeping the check symmetric in either argument order.
export function scopedConflict(a: Scope, b: Scope) {
  // A native shell has no declared file set. Its first write or command
  // reserves the whole workspace. Chat and discovery need no grant.
  if (a.routing === 'native' || b.routing === 'native') return true
  const writes = (task: Scope) => !task.goalId || !!task.writeScopes?.length
  const scopes = (task: Scope) => task.goalId ? (task.writeScopes ?? []) : (task.writeScopes?.length ? task.writeScopes : [])
  return !!(
    (writes(a) && writes(b) && overlaps(scopes(a), scopes(b))) ||
    (a.readFiles?.length && writes(b) && overlaps(a.readFiles, scopes(b))) ||
    (writes(a) && b.readFiles?.length && overlaps(scopes(a), b.readFiles))
  )
}
// A foreground shell reserves the whole workspace with an empty scope list.
export function foregroundConflict(tree: Tree, task: Scope & { granted?: boolean }) {
  // Queued Lite edits stop *new* grants. An owner already granted the
  // file must still be able to start, finish its work and release it.
  return !!tree.foreground?.size && [...tree.foreground].some(write =>
    !(task.granted && write.waiting) && scopedConflict(task, write))
}
// A Full worker parked purely on scope contention (with all explicit
// dependencies already satisfied) raises a writer barrier so younger
// overlapping tasks cannot repeatedly cut ahead and starve it.
export function hasScopeBarrier(task: Task) {
  return Boolean(
    task?.goalId && task.role !== 'acceptance' && unfinished(task) &&
    !task.granted && !task.paused && !task.approvalId && !task.replan && task.plan &&
    ((task.status === 'parked' && task.phase === 'resources') || task.park === 'resources') &&
    Number.isFinite(task.waitingSince) &&
    (task.writeScopes?.length > 0 || !!task.readFiles?.length),
  )
}
// Two tasks may overlap only when every overlapping scope pair is the exact
// same preemptive file on both tasks. Directories, prefixes, unscoped tasks and
// shared exact files not marked preemptive by both stay serialized.
function conflicts(a: Task, b: Task) {
  if (a.space && b.space && a.space.id !== b.space.id) return false
  // Ungranted Full tasks are read-only and cannot conflict yet.
  if ((a.goalId && !a.granted) || (b.goalId && !b.granted)) return false
  // A granted Full task serializes symmetrically by write/read scopes, so a
  // legacy retry can never overlap a live granted worker.
  if (a.goalId || b.goalId) return scopedConflict(a, b)
  // Legacy tasks keep the preemptive-file rules.
  if (!overlaps(a.writeScopes, b.writeScopes)) return false
  const aFiles = new Set(a.preemptiveFiles ?? [])
  const bFiles = new Set(b.preemptiveFiles ?? [])
  const aScopes = a.writeScopes ?? []
  const bScopes = b.writeScopes ?? []
  if (!aScopes.length || !bScopes.length) return true
  for (const sa of aScopes) for (const sb of bScopes) {
    if (!overlaps([sa], [sb])) continue
    if (sa !== sb || !aFiles.has(sa) || !bFiles.has(sb)) return true
  }
  return false
}

// The caller owns the coordinator lock for schedule and refresh. The wakeup
// timer acquires it independently, and never holds it while waiting for a host launch.
// Scheduling also serializes per cwd through withCwdLock so a legacy writer can
// never be reserved against an already granted overlapping Full worker in a peer
// coordinator sharing the same directory.
export function createTaskScheduler({ concurrency, lifecycle, save, locked, trees, signal, warn, advance,
  // Legacy JS replay harnesses supply only the original predicate.
  visible, canRun = session => visible?.({ session }) === true,
  withCwdLock = async (_cwd, action) => action() }: SchedulerOptions) {
  const { abortRequested, observeAll } = lifecycle
  // Native signals target an assignment, never every agent in a workspace.
  // Keep invalidations separate from the watchdog so a burst cannot starve
  // recovery of another session. An empty set means graph work only.
  const dirty=new Map<string,Set<string>>()
  const scheduled=new Set<string>()
  const graph=new Set<string>()
  const nativeUntil=new WeakMap<Task,number>()
  function invalidate(id:string,task?:Task,transport=true){
    if(signal.aborted)return
    if(task){
      if(transport)nativeUntil.set(task,Date.now()+30000)
      else nativeUntil.delete(task)
    }else graph.add(id)
    if(!dirty.has(id))dirty.set(id,new Set())
    if(task)dirty.get(id)!.add(task.id)
    enqueue(id)
  }
  function enqueue(id:string){
    if(signal.aborted)return
    if(scheduled.has(id))return
    scheduled.add(id)
    setTimeout(()=>{
      void locked(id,async()=>{
        const tree=trees.get(id),batch=dirty.get(id)
        dirty.delete(id)
        const advanceGraph=graph.delete(id)
        if(signal.aborted||!batch||!tree||!canRun(tree.session))return
        // Native notifications only ask the owning pStack units to reconcile.
        // Their post-commit changes, not the raw Agent signal, drive Full.
        if(batch.size){
          await observeAll(tree,batch)
          if(tree.data.tasks.some(t=>batch.has(t.id)&&!t.goalId&&TERMINAL.has(t.status)))await schedule(tree)
        }
        if(advanceGraph)await refresh(tree,new Set())
        protect(tree)
      }).catch(error=>{warn(errorMessage(error));wake(id,5000)}).finally(()=>{
        scheduled.delete(id)
        if(dirty.has(id))enqueue(id)
      })
    },0).unref?.()
  }
  function protect(tree:Tree){
    const live=tree.data.tasks.filter(t=>LIVE.has(t.status))
    if(!live.length&&!tree.waiters?.size)return
    const legacy=tree.data.tasks.some(t=>t.status==='queued'||t.park||t.checkpoint||t.report&&LIVE.has(t.status))?750:5000
    const now=Date.now()
    const delay=Math.min(tree.waiters?.size?5000:Infinity,...live.map(t=>{
      const deadline=nativeUntil.get(t)
      return deadline?Math.max(10,deadline-now):legacy
    }))
    wake(tree.session.id,delay)
  }
  // Live tasks owned by other coordinators in the same workspace directory.
  // They compete for the same files, so scheduling must treat them as peers.
  const peers = (tree: Tree) => {
    const list: Task[] = []
    for (const other of trees.values()) {
      if (other !== tree && other.cwd === tree.cwd) list.push(...other.data.tasks)
    }
    return list
  }
  // Reserve all eligible slots in one durable commit. No host startup call
  // is awaited by the lock holder, including on a queued replacement.
  async function schedule(tree: Tree, data = tree.data) {
    return withCwdLock(tree.cwd, async () => {
      const reserved: Task[] = []
      const slept = sleepIdle(data)
      const team = data.team
      const elastic = team?.elastic
      const initialSize = team?.members.length ?? 0
      let grew = false
      const claims = new Map<Task,string>()
      if (data.enabled && !abortRequested(tree) && canRun(tree.session)) {
        const live = data.tasks.filter(task => LIVE.has(task.status) || holdsSlot(task))
        // Peers conflict exactly like a local live task: a granted Full worker
        // blocks overlapping legacy work, and a live legacy peer blocks it too.
        const peerList = peers(tree)
        const holders = data.tasks.filter(task => task.paused && task.granted && unfinished(task))
        const crossTree = peerList.filter(task => unfinished(task) && (task.goalId ? task.granted : LIVE.has(task.status)))
        const barriers = [...data.tasks, ...peerList].filter(hasScopeBarrier)
        for (const task of orderTasks(data)) {
          if (live.length >= concurrency) break
          if (task.status !== 'queued' || task.paused) continue
          if (task.requiredMode === 'standard' && task.mode !== 'standard') continue
          if ((!task.goalId || task.granted) && foregroundConflict(tree, task)) continue
          if (holders.some(peer => conflicts(peer, task)) || live.some(peer => conflicts(peer, task)) || crossTree.some(peer => conflicts(peer, task))) continue
          if (!task.goalId && barriers.some(waiter => scopedConflict(waiter, task))) continue
          if (task.goalId && !data.goals?.some(g => g.id === task.goalId && g.revision === task.revision && g.status !== 'cancelled')) continue
          if (task.goalId && task.role !== 'acceptance' && tree.budget &&
              live.filter(t => t.goalId && t.role !== 'acceptance').length >= tree.budget.limits.workers) continue
          if (task.memberId) {
            if (elastic && live.filter(t => t.memberId).length >= elastic.max) continue
            const owner = chooseOwner(data, task, reserved)
            if (!owner) continue
            if (team) {
              const member = team.members.find(m => m.id === owner)
              if (elastic && (!member?.sessionId || member.sleeping)) {
                if (grew || tree.budget?.saturated()) continue
                grew = true
              }
              if (!member) team.members.push({ id: owner, generation: 0 })
            }
            if (task.pool && !task.pool.claimedAt) {
              claims.set(task, task.memberId)
              task.memberId = owner
              task.pool.claimedAt = Date.now()
            }
          }
          reserved.push(task)
          live.push(task)
        }
      }
      if (elastic && team) {
        const idle = team.members.filter(m => m.idleSince && !m.sleeping && !m.current)
        if (idle.length > elastic.min) wake(tree.session.id, Math.max(10, Math.min(...idle.map(m => m.idleSince! + elastic.idleMs - Date.now()))))
      }
      if (!slept && !reserved.length && data === tree.data) return
      for (const task of reserved) task.status = 'starting'
      try { await save({ ...tree, data }) }
      catch (error) {
        for (const task of reserved) task.status = 'queued'
        team?.members.splice(initialSize)
        for (const [task, preferred] of claims) {
          task.memberId = preferred
          delete task.pool!.claimedAt
        }
        throw error
      }
      tree.data = data
      if (grew && data.tasks.some(t => t.status === 'queued')) wake(tree.session.id, 50)
      for (const task of reserved) {
        if (abortRequested(tree)) break
        lifecycle.launch(tree, task, schedule)
      }
    })
  }
  function dueUnits(tree:Tree){
    const now=Date.now()
    return new Set(tree.data.tasks.filter(t=>LIVE.has(t.status)&&(nativeUntil.get(t)??0)<=now).map(t=>t.id))
  }
  async function refresh(tree: Tree,selected:ReadonlySet<string>=dueUnits(tree)) {
    const terminal = new Set(tree.data.tasks.filter(task => TERMINAL.has(task.status)).map(task => task.id))
    await observeAll(tree,selected)
    await advance?.(tree)
    await schedule(tree)
    // A completed/failed/cancelled task can no longer block a peer coordinator
    // parked on the same cwd, so wake it to re-run advanceGoals/grant.
    if (tree.data.tasks.some(task => TERMINAL.has(task.status) && !terminal.has(task.id))) wakePeers(tree.cwd, tree)
  }
  // Wake every other coordinator sharing this cwd. Used after a grant is
  // released so a parked peer resumes without manual polling. `except` may be a
  // single tree (the coordinator that just transitioned) or, from the coalesced
  // save wake, a Set of every tree that saved a terminal transition in the same
  // tick. A lone saver has nothing new to observe in a peer and its own refresh
  // already advanced it, so it is skipped; with two or more savers each must
  // observe the others, so none is excluded.
  function wakePeers(cwd: string, except?: Tree | Set<Tree>) {
    const excluded = except instanceof Set ? except : except ? new Set([except]) : new Set()
    const skipSelf = excluded.size === 1
    for (const other of trees.values()) {
      if (skipSelf && excluded.has(other)) continue
      if (other.cwd === cwd) invalidate(other.session.id)
    }
  }
  // A worker can finish while the coordinator is doing something else.
  // Defer until the controller publishes idle. Never dispatch during a UI read.
  const wakeups = new Map<string, {due: number, timer: NodeJS.Timeout}>()
  function wake(id: string, delay = 750) {
    if (signal.aborted) return
    const due=Date.now()+delay
    const pending = wakeups.get(id)
    if (pending) {
      if (due >= pending.due) return
      clearTimeout(pending.timer)
    }
    const timer = setTimeout(async () => {
      wakeups.delete(id)
      const tree = trees.get(id)
      if (!tree || !canRun(tree.session)) return
      try {
        await locked(id, async()=>{
          if(signal.aborted)return
          const selected=new Set<string>()
          for(const t of tree.data.tasks){
            if(!LIVE.has(t.status))continue
            const deadline=nativeUntil.get(t)
            if(deadline&&deadline>Date.now())continue
            if(deadline)nativeUntil.set(t,Date.now()+30000)
            selected.add(t.id)
          }
          await refresh(tree,selected)
        })
        protect(tree)
      } catch (error) { warn(errorMessage(error)); wake(id,5000) }
    }, delay)
    timer.unref?.()
    wakeups.set(id, { timer, due })
  }
  signal.addEventListener('abort', () => {
    for (const { timer } of wakeups.values()) clearTimeout(timer)
    wakeups.clear()
    dirty.clear()
    graph.clear()
  }, { once: true })
  return { schedule, refresh, wake, wakePeers, invalidate, protect, dueUnits }
}
