import { AsyncLocalStorage } from 'node:async_hooks'

export interface SeatbeltProvider {
  confine(argv: string[], policy: unknown, signal?: AbortSignal): Promise<{ argv: string[] }>
}

interface CheckScope {
  command: string
  inner: string
  scratch?: string
  reads?:string
  loopback: false | number
}
// A user-specified HTTP read does not authorize binding or scanning ports.
export function networkPolicy(port:false|number){
  if(port!==false && (!Number.isInteger(port)||port<1||port>65535))throw Error('Invalid loopback port')
  return '(deny network*)'+(port?'(allow network-outbound (remote ip "localhost:'+port+'"))':'')
}
const active = new AsyncLocalStorage<CheckScope>()
const bindings = new WeakMap<SeatbeltProvider, { count: number, restore(): void }>()

// macOS refuses a second sandbox_init. Keep the DSH file policy and narrow
// it in the same invocation. Unknown providers retain the nested wrapper.
export function composeSeatbelt(argv: string[], scope: CheckScope) {
  const [binary, flag, profile, separator, shell, option, command] = argv
  if (argv.length !== 7 || (binary !== 'sandbox-exec' && binary !== '/usr/bin/sandbox-exec') ||
      flag !== '-p' || !profile || separator !== '--' || shell !== 'bash' || option !== '-c' ||
      command !== scope.command) return argv
  // Match only the file-only Seatbelt grammar emitted by DSH local.
  const shape = profile.replace(/"(?:[^"\\]|\\.)*"/g, '""')
  if (!/^\(version 1\) \(allow default\) \(deny file-write\*\) \(allow file-write\* \(literal ""\)\)(?: \(allow file-write\*(?: \(subpath ""\))+\))?$/.test(shape))
    return argv
  const exceptions = '(literal "/dev/null")' + (scope.scratch ? ' (subpath ' + JSON.stringify(scope.scratch) + ')' : '')
  // Never grant scratch access when the host is read-only.
  const writes = '(deny file-write* (require-not (require-any ' + exceptions + ')))'
  const local = networkPolicy(scope.loopback)
  return [binary, flag, profile + ' ' + writes + (scope.reads??'') + local, separator, shell, option, scope.inner]
}

// Optional experiment boundary. Deny reads from sibling runs, the evaluator,
// other task worktrees and private control state in both Seatbelt paths.
export function trialReads(cwd:string,parent=process.env.PSTACK_TRIAL_PARENT){
  if(!parent)return ''
  if(!parent.startsWith('/')||!cwd.startsWith(parent+'/'))throw Error('Unrecognized trial directory')
  const path=(p:string)=>'(subpath '+JSON.stringify(p)+')'
  return '(deny file-read-data (require-all '+path(parent)+' (require-not '+path(cwd)+')) '+
    path(cwd+'/.pstack')+' '+path(cwd+'/.git')+')'
}

// Scope the adapter to the native tool call. Concurrent checks share a
// binding but never a command. Non-check calls keep the host's exact result.
export async function withSeatbelt<T>(provider: SeatbeltProvider | undefined, scope: CheckScope, run: () => Promise<T>) {
  if (!provider?.confine || process.platform !== 'darwin') return run()
  let binding = bindings.get(provider)
  if (!binding) {
    const original = provider.confine
    const own = Object.getOwnPropertyDescriptor(provider, 'confine')
    const confine: SeatbeltProvider['confine'] = async function(this: SeatbeltProvider, ...args) {
      const prepared = await original.apply(this, args)
      const current = active.getStore()
      if (!current) return prepared
      const argv = composeSeatbelt(prepared.argv, current)
      return argv === prepared.argv ? prepared : { ...prepared, argv }
    }
    if (!Reflect.set(provider, 'confine', confine)) return run()
    binding = { count: 0, restore() {
      if (provider.confine !== confine) return
      if (own) Object.defineProperty(provider, 'confine', own)
      else Reflect.deleteProperty(provider, 'confine')
    } }
    bindings.set(provider, binding)
  }
  binding.count++
  try { return await active.run(scope, run) }
  finally {
    if (--binding.count === 0) {
      bindings.delete(provider)
      binding.restore()
    }
  }
}
