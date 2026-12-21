import { sessionTree, type Catalog, type Workspaces } from './session-tree'
import type { Pending } from './approval'
import { SettingsCard } from './settings'
import { RunLedger } from './ledger'
import { StopAll, resultNoticeNode, setWorkspace } from './tasks'
import { PstackApproval } from './approval'
import { ModeMark } from './composer'
import {
  CollaborationTool,
  CollaborationNode,
  AuditTool,
  collaborationNode,
  COLLAB_NODE,
  setStandalone,
} from './collaboration'
import { ConversationUsagePill, TurnUsagePill } from './usage'
import { TodoPlanDock } from './todo'
import { ProjectActionsDock } from './actions'

interface Slot {
  name: string
  key?: string
  priority?: number
  order?: number
  id?: string
  inject?(): object
  select?(input: { pendingInteraction?: Pending }): unknown
}
interface Context {
  get?(key: 'sessions'): Catalog | undefined
  get?(key: 'workspaces'): Workspaces | undefined
  get?(key: 'uiWorkspace'): { openSession(id: string): void } | undefined
  get?(key: 'uiConversation'): { events?: { register(node: typeof collaborationNode | typeof resultNoticeNode): () => void } } | undefined
  slots: {
    inject(slot: string, apply: () => void): void
    register<Props>(spec: Slot, component: (props: Props) => React.ReactNode): void
  }
  effect(setup: () => void | (() => void)): void
  inject?(keys: string[], setup: (scope: Context) => void): void
}

// DSH renders built-in per-turn usage outside slots, inside the footer endInfo span.
// Hide it only when data-pstack-usage-wrap="turn" shares the same [data-turn-tail];
// non-pstack turns and turns without usage data keep the built-in pill.
const TURN_USAGE_MERGE_CSS =
  '[data-turn-tail]:has([data-pstack-usage-wrap="turn"]) [data-clock="end"] > span:last-child > span:has(> button[aria-haspopup="dialog"]:not([data-pstack-usage-trigger])) { display: none !important; }'

export const inject = ['slots']

export function apply(ctx: Context) {
  setWorkspace(ctx.get?.('uiWorkspace'))
  const installUsageMerge = () => {
    if (
      typeof document === 'undefined' ||
      !document.head ||
      typeof document.createElement !== 'function' ||
      typeof document.head.appendChild !== 'function'
    )
      return undefined
    const head = document.head
    const style = document.createElement('style')
    style.id = 'dsh-pstack-usage-merge'
    style.textContent = TURN_USAGE_MERGE_CSS
    head.appendChild(style)
    return () => {
      if (style.parentNode === head && typeof head.removeChild === 'function') head.removeChild(style)
    }
  }
  if (typeof ctx.effect === 'function') ctx.effect(installUsageMerge)
  else installUsageMerge()

  // No locale is registered, so none is claimed: a registration naming an
  // unregistered namespace is a lie the slot system may reject. And a seat
  // that throws must not take the others with it.
  const seat = <Props>(slot: string, spec: Slot, component: (props: Props) => React.ReactNode, owner = ctx) => {
    try {
      owner.slots.inject(slot, () => owner.slots.register(spec, component))
      console.info('[dsh-pstack] seated ' + slot)
      return true
    } catch (error) {
      console.error('[dsh-pstack] failed to seat ' + slot, error)
      return false
    }
  }

  ctx.inject?.(['sessions', 'workspaces', 'uiWorkspace'], scope => {
    const sessions = scope.get?.('sessions'), workspaces = scope.get?.('workspaces'), workspace = scope.get?.('uiWorkspace')
    if (!sessions?.list || !workspaces?.list || !workspace) return
    const tree = sessionTree(sessions, workspaces, id => workspace.openSession(id))
    const slot = 'sidebar.session.row.trailing'
    if (seat(slot, { name: slot, id: 'pstack-session-tree', order: 5 }, tree.SessionBranch, scope)) scope.effect(tree.install)
  })

  // The host addresses configuration by the installed package name.
  // Keep the prior keys as aliases for existing unscoped profile rows.
  for (const bundle of ['ds-harness-pstack', '@zzalancelot/dsh-pstack', 'dsh-pstack']) {
    seat(
      'plugins.row.config',
      { name: 'plugins.row.config', key: `${bundle}#skill-pstack`, inject: () => ({}) },
      SettingsCard,
    )
    seat('plugins.bundle.config', { name: 'plugins.bundle.config', key: bundle, inject: () => ({}) }, SettingsCard)
  }
  // Route only our own typed permission requests to DSH's approval UI.
  seat(
    'conversation.composer',
    {
      name: 'conversation.composer',
      priority: -1,
      select: ({ pendingInteraction: pending }) => {
        if (pending?.kind !== 'question' || pending.questions?.length !== 1) return null
        const item = pending.questions[0]
        return item?.intent?.kind === 'approval' && item.id.startsWith('pstack-approval-')
          ? { pending, item }
          : null
      },
    },
    PstackApproval,
  )
  seat(
    'conversation.session.header.actions',
    { name: 'conversation.session.header.actions', id: 'pstack-run-ledger', order: -9 },
    RunLedger,
  )
  // First cell of the composer tool row: the round mark sits at the very
  // left of the input, where the eye already is while typing.
  seat(
    'conversation.input.left',
    { name: 'conversation.input.left', id: 'dsh-pstack-mode-mark', order: 0 },
    ModeMark,
  )
  seat(
    'conversation.input.right',
    { name: 'conversation.input.right', id: 'dsh-pstack-stop-all', order: 1000 },
    StopAll,
  )
  seat(
    'conversation.input.dock',
    { name: 'conversation.input.dock', id: 'todo', order: 0, priority: -1 },
    TodoPlanDock,
  )
  seat(
    'conversation.input.dock',
    { name: 'conversation.input.dock', id: 'project-actions', order: 1 },
    ProjectActionsDock,
  )
  seat(
    'conversation.composer.dock',
    { name: 'conversation.composer.dock', id: 'usage', order: 1, priority: -1 },
    ConversationUsagePill,
  )
  seat(
    'conversation.chat.assistant-actions',
    { name: 'conversation.chat.assistant-actions', id: 'pstack-usage', order: 30 },
    TurnUsagePill,
  )
  seat('tool.call.toolview', { name: 'tool.call.toolview', key: 'pstack_collaboration' }, CollaborationTool)
  const registerChatNodes = (scope: Context) => {
    const events = scope.get?.('uiConversation')?.events
    if (typeof events?.register !== 'function') return
    try {
      events.register(resultNoticeNode)
    } catch (error) {
      console.error('[dsh-pstack] result notice filter unavailable', error)
    }
    try {
      const dispose = events.register(collaborationNode)
      if (
        !seat(
          'conversation.chat.node',
          { name: 'conversation.chat.node', key: COLLAB_NODE },
          CollaborationNode,
          scope,
        )
      ) {
        dispose()
        return
      }
      scope.effect(() => {
        setStandalone(true)
        return () => {
          setStandalone(false)
        }
      })
    } catch (error) {
      console.error('[dsh-pstack] standalone discussion unavailable', error)
    }
  }
  if (typeof ctx.inject === 'function') ctx.inject(['uiConversation'], registerChatNodes)
  for (const name of ['pstack_preflight', 'pstack_verify', 'pstack_closeout']) {
    seat('tool.call.toolview', { name: 'tool.call.toolview', key: name }, AuditTool)
  }
  console.info('[dsh-pstack] client half applied')
}
