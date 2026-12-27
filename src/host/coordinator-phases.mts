import { teamOn } from './persistent-team.mjs'
import { intakePhase, coordinatorPhases, type Phase } from './coordinator-intake.mjs'
import { summaryPrefix } from './coordinator-messages.mjs'
import type { Session, SessionEvent } from './workspace-domain.mjs'
import { current } from './workspace-policy.mjs'
import type { FullOptions } from './workspace-services.mjs'
import { unfinished } from './workspace-state.mjs'

type PhaseOptions = Pick<FullOptions, 'ctx' | 'settings' | 'pool' | 'runtime' | 'assignment' | 'visible' | 'signal' | 'trees' | 'wake'>

export function createCoordinatorPhases({ ctx, settings, pool, runtime, assignment, visible, signal, trees, wake }: PhaseOptions) {
  const requests = new Map<string, string>()
  const phases = new WeakMap<Session, Phase>()
  const commands = new Set(['pstack', ...(settings.aliases ?? [])].map(name => '/' + name))
  const phaseMasks = new Map<Session, { dispose: () => void, apply?: (phase: Phase) => () => void }>()
  const inspections = new WeakMap<Session, Set<string>>()
  function inspectOnce(session: Session, key: string) {
    const seen = inspections.get(session) ?? new Set<string>()
    if (seen.has(key)) throw new Error('Status already provided for this turn. Do not poll. Use the snapshot or finish.')
    seen.add(key)
    inspections.set(session, seen)
  }
  const preview = new WeakSet<Session>()
  function resetPhase(session: Session) {
    phaseMasks.get(session)?.dispose()
    phaseMasks.delete(session)
    preview.delete(session)
    inspections.delete(session)
    phases.delete(session)
    requests.delete(session.id)
  }
  signal.addEventListener('abort', () => { for (const session of phaseMasks.keys()) resetPhase(session) }, { once: true })
  function phaseAllows(session: Session, suffix: string) {
    const phase = phases.get(session)
    if (phase === 'live' && suffix === 'create' && teamOn(settings.persistentTeam)) return false
    return phase === undefined ? suffix !== 'parallel' : coordinatorPhases[phase].tools.includes('pstack_task_' + suffix)
  }
  function setPhase(session: Session, phase: Phase) {
    const previous = phases.get(session)
    phases.set(session, phase)
    const mask = phaseMasks.get(session)
    if (mask?.apply && (!previous || coordinatorPhases[previous].tools !== coordinatorPhases[phase].tools)) {
      mask.dispose()
      mask.dispose = mask.apply(phase)
    }
  }
  // The inbox claim precedes ToolStep.capture, unlike agent/pre-step.
  ctx.on?.('agent/inbox/claimed', ({ agent, message }) => {
    const session = agent.session
    if (message?.source?.kind === 'user') {
      resetPhase(session)
      if (assignment(session)) return
      const original = message.content?.filter(p => p.type === 'text').map(p => p.text).join('\n') ?? ''
      if (/^\s*\/pstack-off(?:\s|$)/.test(original)) return
      intakeMode(session, original)
    } else {
      const source = message?.source
      if (source?.kind !== 'skill-invocation' || source.form !== 'instructions') return
      if (source.name === 'pstack-off') return resetPhase(session)
      if (!source.name || !commands.has('/' + source.name) || phaseMasks.has(session) || assignment(session)) return
      // The host may activate a skill without a preceding slash message.
      // Never interpret the skill body as a user request.
      if (!phases.has(session)) intakeMode(session, '/' + source.name)
    }
    const phase = phases.get(session)
    if (!phase || session.header?.origin === 'subagent') return
    const full = visible(agent, true, preview.has(session))
    if (!full && ((phase !== 'summary' && phase !== 'dispatch') || !runtime.standard?.(agent))) return
    const scoped = agent.ctx !== ctx ? agent.ctx?.get?.('tools') : undefined
    if (scoped?.restrict) {
      if (full) {
        const apply = (mode: Phase) => pool.mask(agent, new Set(coordinatorPhases[mode].tools), false, true)
        phaseMasks.set(session, { dispose: apply(phase), apply })
      } else {
        const allow = ['pstack_delegate','pstack_subagent','pstack_implement','pstack_collaboration','pstack_closeout','pstack_verify',
          'list_agents','wait_agent','send_message','read','todo_write','pstack_recall','ask_user_question']
        phaseMasks.set(session, { dispose: scoped.restrict({ allow }) })
      }
    }
  })

  function intakeMode(session: Session, original = '') {
    const command = original.trimStart().match(/^\/\S+/)?.[0]
    const entry = command && commands.has(command)
    // Preview schemas before the skill is committed. guard() still requires
    // a live mode and an enabled workspace for every task operation.
    if (entry && visible({ session }, true, true)) preview.add(session)
    if (original && !original.startsWith(summaryPrefix)) requests.set(session.id, original)
    const text = entry ? original.trimStart().slice(command.length) : original
    const phase = original.startsWith(summaryPrefix) ? 'summary' : intakePhase(text)
    const tree = trees.get(session.id)
    const latest = tree?.data.goals?.at(-1)
    const related = latest?.parallel && /继续|接着|再次|本轮|上轮|前一轮|复用|重算|重新|验收|复核|重派|重试|补位|排队|并行|并发|任务池|工作者|上一轮|交接|旁路任务|\b(?:retry|resume|queue|workers?)\b/i.test(text)
    const live = teamOn(settings.persistentTeam) || related || tree?.data.goals?.some(g => current(tree, g).some(t => unfinished(t) && (g.parallel || t.checkpoint)))
    setPhase(session, live && ['intake','dispatch','parallel','control'].includes(phase) ? 'live' : phase)
  }
  function observeIntake(session: Session, event: SessionEvent) {
    if (event.type === 'user/message' && event.data?.source?.kind === 'user' && visible({ session })) {
      const text = event.data.content?.filter(p => p.type === 'text').map(p => p.text).join('\n')
      intakeMode(session, text)
    }
    if (event.type === 'turn/end') {
      // The final coordinator turn lands after the workers have stopped.
      if (phases.get(session) === 'summary' && trees.has(session.id)) wake(session.id)
      resetPhase(session)
    }
  }

  return {
    resetPhase, phaseAllows, inspectOnce, observeIntake, intakeMode,
    phaseOf: (session: Session) => phases.get(session),
    requestFor: (id: string) => requests.get(id),
    isPreview: (session: Session) => preview.has(session),
    isCommand: (command: string) => commands.has(command),
  }
}
