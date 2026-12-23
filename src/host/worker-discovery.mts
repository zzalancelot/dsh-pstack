import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Goal, Session, Task } from './workspace-domain.mjs'
import type { TaskExecution, WorkspaceServices } from './workspace-services.mjs'

type Tools = WorkspaceServices['tools']

export function capabilities(cwd: string, registry: Tools, agent: {session: Session}) {
  const binary = process.platform === 'darwin' ? '/usr/bin/sandbox-exec' : process.platform === 'linux' ? '/usr/bin/bwrap' : undefined
  let remoteInventory = false
  // Some registries require a fully mounted agent during tool lookup.
  try { remoteInventory = !!registry?.get?.('remote_list_hosts', agent) } catch { /* unavailable */ }
  return {
    isolatedShell: !!(binary && existsSync(binary) && registry?.execute),
    sandboxProbedAt: null,
    remoteInventory,
    manifests: ['package.json','Cargo.toml','go.mod','gradlew','ci/linux.sh','Linux/build.sh'].filter(file => existsSync(resolve(cwd, file))),
  }
}
// Host discovery enables the other remote tools for this worker session.
// Never start a session/build or inspect an arbitrary host's workspaces.
export async function discoverArtifacts(registry: Tools, exec: TaskExecution, task: Task, goal: Goal) {
  const scope = [task.title, task.prompt, ...(goal.constraints ?? [])].join('\n')
  if (task.role === 'acceptance' || !task.capabilities?.remoteInventory ||
      !/打包机|远程产物|remote_list_hosts|remote (?:build|artifact)|hostId|测试.*(?:包|产物)|package test/i.test(scope) ||
      /离线|仅本地|只在本地|(?:不要|禁止|不得|不允许).{0,12}(?:远程|访问打包机|联网|remote)|(?<!-)\boffline\b|local.only|no remote/i.test(scope))
    return
  const call = async (name: string, args: object) => {
    const batch = await registry.execute({ agent: exec.agent, signal: exec.signal, calls: [{
      type: 'tool-call', name, id: exec.callId + '-' + name, arguments: JSON.stringify(args),
    }] })
    const result = batch.results[0]?.result
    if (!result?.value || result.isError) throw new Error('Unavailable')
    return result.value
  }
  const remote: NonNullable<Task['remoteDiscovery']> = { status: 'unavailable' }
  try {
    const { hosts } = await call('remote_list_hosts', {})
    if (!Array.isArray(hosts)) return remote
    const names = new Set(scope.split(/[^\w.-]+/))
    const matches = hosts.filter(h => h.hostId && (names.has(h.hostId) || (h.name && names.has(h.name))))
    remote.hostIds = (matches.length ? matches : hosts).slice(0, 8).map(h => h.hostId)
    remote.status = hosts.length ? 'discovered' : 'no-online-host'
    if (matches.length === 1 && matches[0] && !exec.signal?.aborted) {
      remote.status = 'workspace-lookup-failed'
      const { workspaces } = await call('remote_list_workspaces', { hostId: matches[0].hostId })
      if (!Array.isArray(workspaces)) return remote
      remote.workspaceIds = workspaces.slice(0, 8).map(w => w.workspaceId)
      remote.status = 'workspaces'
    }
  } catch { /* Keep the failed stage visible. Local checks can still proceed. */ }
  return remote
}

export function requireAvailable(task: Pick<Task, 'id' | 'requiredCapabilities' | 'capabilities'>) {
  for (const name of task.requiredCapabilities ?? []) if (!task.capabilities || (name !== 'isolatedShell' && name !== 'remoteInventory') || task.capabilities[name] !== true)
    throw new Error('[PSTACK_CAPABILITY_MISSING] ' + name + ' unavailable for ' + task.id + '. Resolve or use an explicit fallback.')
}
