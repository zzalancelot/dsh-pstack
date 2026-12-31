import { fetchBody } from './http'
import { isRecord } from '../shared/contracts.mjs'
import { BASE, React } from './host'

type Input = { claim?: { token?: string }; draft?: string; text?: string }
type Subscriber<T> = <Result>(select: (state: T) => Result) => Result
export interface ComposerProps {
  sessionId: string
  input?: Input | string
  useInput?: Subscriber<Input>
  useSession?: Subscriber<unknown>
  useSessions?: Subscriber<{ byId?: Record<string, unknown> }>
  useSessionStatus?: Subscriber<{ get?(id: string): unknown }>
}
interface HostState {
  session: string
  lite: boolean
  liteWait?: { file: string; seconds: number } | undefined
  execution: { coordinator?: string; participants?: { id: string; label?: string; route?: string }[] } | null
  taskMode: boolean
  taskModeAvailable: boolean | undefined
  taskWorker?: boolean | undefined
  taskSwitchLocked: boolean
  taskSwitchLockedReason: string
}
interface GoalStatus {
  canStop: boolean
  active: number
  paused: number
  pending: number
  failed: number
  verified: number
}

function isExecution(value: unknown): value is NonNullable<HostState['execution']> {
  return (
    isRecord(value) &&
    (value.coordinator == null || typeof value.coordinator === 'string') &&
    Array.isArray(value.participants) &&
    value.participants.every(
      (row: unknown) =>
        isRecord(row) &&
        typeof row.id === 'string' &&
        (row.route == null || typeof row.route === 'string') &&
        (row.label == null || typeof row.label === 'string'),
    )
  )
}
function isGoalStatus(value: unknown): value is GoalStatus {
  return (
    isRecord(value) &&
    typeof value.canStop === 'boolean' &&
    ['active', 'paused', 'pending', 'failed', 'verified'].every(
      (key) => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0,
    )
  )
}

const MODE_COMMAND = 'pstack'
/** The exit. `/pstack-off` starts with `/pstack`, so order matters everywhere. */
const MODE_OFF_COMMAND = 'pstack-off'

/**
 * The composer's current draft, so typing /pstack shows the mark at once.
 *
 * The draft holds a reference's display text behind an object-replacement
 * marker (U+FFFC), so a slash command arrives as "￼pstack" rather than
 * "/pstack" - the marker is stripped before matching, and the leading slash
 * is optional because the marker already stands for it inside the draft.
 */
/** Which way the composer's draft points: 'on', 'off', or '' for neither. */
export function readTyped(props: ComposerProps) {
  try {
    // This build supplies InputZone snapshots to input.left, not useInput.
    const picked = props.useInput ? props.useInput((state) => state) : undefined
    const input = props.input ?? picked
    const raw = typeof input === 'string' ? input : input?.claim?.token || input?.draft || input?.text || ''
    const text = String(raw)
      .replace(/\uFFFC/g, '')
      .trim()
      .toLowerCase()
    return commandIn(text)
  } catch {
    return ''
  }
}

/**
 * Which command a piece of text carries. The exit is checked first: `/pstack`
 * is a prefix of `/pstack-off`, so the order is the whole correctness here.
 */
function commandIn(text: string) {
  // The composer keeps a picked command as a placeholder plus the bare name,
  // so both `/pstack` and `pstack ` have to read as the same door.
  const trimmed = String(text).trim().toLowerCase()
  const isOff =
    trimmed === MODE_OFF_COMMAND ||
    trimmed.startsWith(`/${MODE_OFF_COMMAND}`) ||
    trimmed.startsWith(`${MODE_OFF_COMMAND} `)
  if (isOff) return 'off'
  const isOn =
    trimmed === MODE_COMMAND || trimmed.startsWith(`/${MODE_COMMAND}`) || trimmed.startsWith(`${MODE_COMMAND} `)
  return isOn ? 'on' : ''
}

/** Which gate the human chose. Browser-local, like the declaration itself. */
const GATE_KEY = 'dsh-pstack:collaboration'

export function readGate() {
  try {
    const value = window.localStorage.getItem(GATE_KEY)
    return value === 'always' || value === 'per-task' ? value : 'gated'
  } catch {
    return 'gated'
  }
}

export function writeGate(value: string) {
  try {
    window.localStorage.setItem(GATE_KEY, value)
  } catch {
    /* private mode: the mark falls back to gated */
  }
}

/** Keep confirmed state separate from older notes written by draft previews. */
function declaredKey(props: ComposerProps) {
  return typeof props.sessionId === 'string' && props.sessionId.trim() !== ''
    ? `dsh-pstack:confirmed:${props.sessionId}`
    : null
}

/**
 * Browser fallback for a host-confirmed skill load or exit, scoped by session.
 */
export function readRemembered(props: ComposerProps) {
  try {
    const key = declaredKey(props)
    if (key === null) return ''
    const value = window.localStorage.getItem(key)
    return value === 'off' ? 'off' : value === 'on' ? 'on' : ''
  } catch {
    return ''
  }
}

export function remember(props: ComposerProps, signal: string) {
  try {
    const key = declaredKey(props)
    if (key !== null) window.localStorage.setItem(key, signal === 'off' ? 'off' : 'on')
  } catch {
    /* private mode, quota, no storage: the in-turn signal still works */
  }
}

const BUSY = /^(running|waiting|streaming|thinking|busy|working)$/i

/** Subscribe in a stable order, including while the mark is hidden. */
export function useBusy(props: ComposerProps) {
  const session = props.useSession?.((state) => state)
  const row = props.useSessions?.((state) => state?.byId?.[props.sessionId])
  const status = props.useSessionStatus?.((state) =>
    typeof state?.get === 'function' ? state.get(props.sessionId) : state,
  )
  const busy = (value: unknown) => {
    if (typeof value !== 'string' && !isRecord(value)) return false
    if (typeof value !== 'string' && value.running === true) return true
    const phase =
      typeof value === 'string'
        ? value
        : (value?.status ?? value?.state ?? value?.activity ?? value?.phase ?? value?.statusKind)
    if (phase === true) return true
    if (typeof phase === 'string') return BUSY.test(phase)
    if (!isRecord(phase)) return false
    const inner = phase?.status ?? phase?.phase ?? phase?.state ?? phase?.kind
    return typeof inner === 'string' && BUSY.test(inner)
  }
  return [session, row, status].some(busy)
}

/** The host's own answer, cached briefly. Undefined means "not asked yet". */
export const HOST_MODE: HostState & { value: string | undefined; at: number } = {
  value: undefined,
  lite: false,
  execution: null,
  taskMode: false,
  taskModeAvailable: undefined,
  taskSwitchLocked: false,
  taskSwitchLockedReason: '',
  at: 0,
  session: '',
}

function readHostMode(props: ComposerProps) {
  const session = props.sessionId ?? ''
  if (!session) return undefined
  if (HOST_MODE.session === session && Date.now() - HOST_MODE.at < 4000) return HOST_MODE.value
  return undefined
}

export function useHostMode(props: ComposerProps, typed: string) {
  // Poll after dispatch too: the input snapshot can clear before the command
  // finishes, and command completion need not change any slot props.
  const [hostAnswer, setHostAnswer] = React.useState<
    HostState & { mode: string | undefined; pollGeneration: number; goalStatus?: GoalStatus | undefined }
  >({
    session: props.sessionId,
    mode: readHostMode(props),
    lite: HOST_MODE.session === props.sessionId && HOST_MODE.lite,
    pollGeneration: 0,
    execution: HOST_MODE.session === props.sessionId ? HOST_MODE.execution : null,
    taskWorker: HOST_MODE.session === props.sessionId && HOST_MODE.taskWorker,
    taskMode: HOST_MODE.session === props.sessionId && HOST_MODE.taskMode === true,
    taskModeAvailable: HOST_MODE.session === props.sessionId ? HOST_MODE.taskModeAvailable : undefined,
    taskSwitchLocked: HOST_MODE.session === props.sessionId && HOST_MODE.taskSwitchLocked === true,
    taskSwitchLockedReason: HOST_MODE.session === props.sessionId ? HOST_MODE.taskSwitchLockedReason : '',
  })
  const [updates] = React.useState({ revision: 0, pollIssued: 0, pollAccepted: 0, pollBlockedThrough: 0 })
  const hostMode = hostAnswer.session === props.sessionId ? hostAnswer.mode : ''
  React.useEffect(() => {
    let alive = true
    let timer: number | undefined
    const session = props.sessionId ?? ''
    if (!session) return
    const controller = new AbortController()
    const poll = () => {
      const revision = updates.revision
      const issued = ++updates.pollIssued
      return fetchBody(
        `${BASE}/mode?session=${encodeURIComponent(session)}`,
        {
          credentials: 'same-origin',
          signal: controller.signal,
        },
        4000,
      )
        .then(({ response, data }) => {
          if (response.ok === false) return
          if (!alive || issued <= updates.pollBlockedThrough || issued <= updates.pollAccepted) return
          if (data.ok === false || (data.execution != null && !isExecution(data.execution))) return
          const goalStatus = isGoalStatus(data.goalStatus) ? data.goalStatus : undefined
          const execution = data.execution ?? null
          const taskMode = revision === updates.revision ? data.taskMode === true : undefined
          updates.pollAccepted = issued
          HOST_MODE.value = data?.mode === 'on' || data?.mode === 'off' ? data.mode : ''
          HOST_MODE.lite = HOST_MODE.value === 'off' && data.sessionMode === 'lite'
          const wait = data.liteWait
          HOST_MODE.liteWait = HOST_MODE.lite && isRecord(wait) && typeof wait.file === 'string' &&
            typeof wait.seconds === 'number' && Number.isSafeInteger(wait.seconds) && wait.seconds >= 0
            ? { file: wait.file, seconds: wait.seconds } : undefined
          HOST_MODE.at = Date.now()
          HOST_MODE.session = session
          HOST_MODE.execution = execution
          HOST_MODE.taskWorker = data?.taskWorker === true
          HOST_MODE.taskModeAvailable =
            typeof data?.taskModeAvailable === 'boolean' ? data.taskModeAvailable : undefined
          HOST_MODE.taskSwitchLocked = data?.taskSwitchLocked === true
          HOST_MODE.taskSwitchLockedReason =
            typeof data?.taskSwitchLockedReason === 'string' ? data.taskSwitchLockedReason : ''
          // A poll started before a successful save must not undo that save.
          if (taskMode !== undefined) HOST_MODE.taskMode = taskMode
          const snapshot = { ...HOST_MODE }
          setHostAnswer((previous) => ({
            session: props.sessionId,
            mode: snapshot.value,
            lite: snapshot.lite,
            liteWait: snapshot.liteWait,
            execution,
            pollGeneration: issued,
            goalStatus,
            taskModeAvailable: snapshot.taskModeAvailable,
            taskWorker: snapshot.taskWorker,
            taskSwitchLocked: snapshot.taskSwitchLocked,
            taskSwitchLockedReason: snapshot.taskSwitchLockedReason,
            taskMode: taskMode ?? previous.taskMode,
          }))
          if (HOST_MODE.value) remember(props, HOST_MODE.value)
        })
        .catch(() => {})
        .finally(() => {
          if (alive) timer = setTimeout(poll, 1000)
        })
    }
    poll()
    return () => {
      alive = false
      controller.abort()
      clearTimeout(timer)
    }
  }, [props.sessionId, typed])

  return {
    mode: hostMode,
    lite: hostMode === 'off' && hostAnswer.lite,
    liteWait: hostAnswer.session === props.sessionId ? hostAnswer.liteWait : undefined,
    execution: hostAnswer.session === props.sessionId ? hostAnswer.execution : null,
    hostPollGeneration: hostAnswer.session === props.sessionId ? hostAnswer.pollGeneration : 0,
    blockIssuedPolls: () => {
      updates.pollBlockedThrough = updates.pollIssued
      return updates.pollIssued
    },
    taskWorker: hostAnswer.session === props.sessionId && hostAnswer.taskWorker,
    taskMode: hostAnswer.session === props.sessionId && hostAnswer.taskMode === true,
    goalStatus: hostAnswer.session === props.sessionId ? hostAnswer.goalStatus : null,
    taskModeAvailable: hostAnswer.session === props.sessionId ? hostAnswer.taskModeAvailable : undefined,
    taskSwitchLocked: hostAnswer.session === props.sessionId && hostAnswer.taskSwitchLocked === true,
    taskSwitchLockedReason: hostAnswer.session === props.sessionId ? hostAnswer.taskSwitchLockedReason : '',
    setTaskMode: (enabled: boolean) => {
      updates.revision++
      if (HOST_MODE.session === props.sessionId) HOST_MODE.taskMode = enabled
      setHostAnswer((previous) => ({ ...previous, session: props.sessionId, taskMode: enabled }))
    },
  }
}
