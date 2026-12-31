import {verificationFingerprint,missingNodeEvidence} from './task-verification.mjs'
import { checkKey, latestChecks } from './check-identity.mjs'
import {checkTimeout,CheckInterrupted,type CheckOutcome,type ShellLimits} from './check-timeout.mjs'
import { networkPolicy, trialReads, withSeatbelt, type SeatbeltProvider } from './check-seatbelt.mjs'
import { isRecord } from '../shared/contracts.mjs'
import type { Agent, Stage, Task, Goal } from './workspace-domain.mjs'
interface Execution {
  agent: Agent
  signal: AbortSignal
  callId: string
  name: string
  arguments?: { command?: unknown }
}
export interface CheckJobs {
  kill(id:string,owner:string,reason:string):unknown
  wait(id:string,ms:number,owner:string):Promise<{status:string}>
}
interface Terminal {
  jobId?:string
  stopped?:unknown
  kind?:string
  timeoutMs?:number
  signal?:string|null
  sandbox?:{denied?:boolean}
  exitCode?: number
  stdout?: {text?: string}
  stderr?: {text?: string, truncated?: boolean}
  aborted?: boolean
  timedOut?: boolean
}
interface Registry {
  execute(request: {
    agent: Agent
    signal: AbortSignal
    calls: {type: 'tool-call', name: 'bash', id: string, arguments: string}[]
  }): Promise<{results: {result?: {value?: Terminal, error?: {message?: string}, isError?: boolean}}[]}>
}
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

// Only nested native calls from this runner may use the shell. Retain the
// host's approvals and timeout. Custom scripts are one quoted sandbox argument.
const calls = new AsyncLocalStorage<{agent: Agent, command: string}>()
export function isCheck(exec: Execution) {
  const call = calls.getStore()
  return call && call.agent === exec.agent && exec.name === 'bash' && exec.arguments?.command === call.command
}
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
const suites: Record<string, string> = {
  node: 'node --test', npm: 'npm test', check: 'npm run check', integration: 'npm run test:integration',
  e2e: 'npm run test:e2e', pytest: 'python3 -m pytest', cargo: 'cargo test', go: 'go test ./...',
}
export const customSuites = ['inspect', 'artifact', 'build', 'runtime', 'custom']
export const suiteNames = [...Object.keys(suites), ...customSuites]

// This is an identity check only. Network and device writes remain outside
// pstack_check, even after a successful comparison.
export function artifactScript(path: unknown, target: unknown) {
  if (typeof path !== 'string' || !/^[\w./+ -]+\.tar\.gz$/.test(path) ||
      path.startsWith('/') || path.split('/').includes('..') ||
      typeof target !== 'string' || !/^[\w.:-]{1,128}$/.test(target))
    throw new Error('[PSTACK_ARTIFACT_INPUT] Supply a relative .tar.gz path and target')
  return [
    'pkg=' + quote('./' + path),
    'target=' + quote(target),
    'root=$(pwd -P)',
    'dir=$(cd "$(dirname "$pkg")" && pwd -P)',
    'case "$dir/" in "$root/"*) ;; *) exit 2;; esac',
    '[[ -f "$pkg" && ! -L "$pkg" ]] || exit 2',
    'head=$(git rev-parse --verify HEAD)',
    'member=$(tar -tzf "$pkg" | awk \'/(^|\\/)manifest[.]txt$/ {print}\')',
    '[[ -n "$member" && "$member" != *$\'\\n\'* && "$member" != -* ]] || { echo "Missing or ambiguous manifest"; exit 3; }',
    'tar -xOzf "$pkg" -- "$member" > "$PSTACK_TASK_TMP/manifest"',
    'commit=$(awk \'/^commit:[[:space:]]/ {print $2}\' "$PSTACK_TASK_TMP/manifest")',
    'echo "target=$target HEAD=$head commit=$commit"',
    '[[ "$commit" == "$head" ]] || { echo "Unverified artifact revision"; exit 4; }',
    'if grep -Eq "^dirty:[[:space:]]*(1|true)" "$PSTACK_TASK_TMP/manifest"; then echo "Dirty build"; exit 5; fi',
    'if command -v sha256sum >/dev/null; then sha256sum "$pkg"; else shasum -a 256 "$pkg"; fi',
  ].join('\n')
}

// Bash 3 materializes heredocs on disk. Only a single literal stdin program
// has a safe pipe equivalent. Keep expansions and compound scripts untouched.
function literalStdin(script: string) {
  const lines = script.split('\n')
  const header = /^(node(?: --input-type=(?:module|commonjs))?(?: -)?|python3?(?: -)?)[ \t]*<<[ \t]*(['"])([A-Za-z_]\w*)\2[ \t]*$/.exec(lines[0] ?? '')
  if (!header) return script
  const end = lines.indexOf(header[3]!, 1)
  if (end < 1 || lines.slice(end + 1).some(line => line.trim())) return script
  return "printf '%s' " + quote(lines.slice(1, end).map(line => line + '\n').join('')) + ' | ' + header[1]
}

export function checkScript(suite: string, script?: unknown) {
  if (!suiteNames.includes(suite)) throw new Error('Unknown suite')
  if (!customSuites.includes(suite)) {
    if (script !== undefined) throw new Error('Named suites do not accept scripts. Omit script, e.g. {"suite":"node"} for node --test. For a separate local command use {"suite":"custom","script":"..."}.')
    const command = suites[suite]
    if (!command) throw new Error('Unknown suite')
    return command
  }
  if (typeof script !== 'string' || !script.trim() || script.length > 8192 || script.includes('\0'))
    throw new Error('Provide a nonempty isolated script up to 8192 characters')
  // Refuse deploy invocations before the shell starts. Reading a script is
  // safe. This diagnostic supplements, never replaces, OS isolation.
  if (/(?:^|[;&|(\n]\s*|\b(?:bash|sh|exec|source|sudo|env|timeout\s+\d+\w*)\s+)\s*["']?(?:[^\s;"']*\/)?(?:[\w.-]*[-_])?deploy(?:[-_][\w.-]+)?\.sh\b/im.test(script) ||
      /(?:^|[;&|(\n]\s*|\b(?:exec|sudo|timeout\s+\d+\w*)\s+)\s*(?:scp|ssh|rsync|adb\s+(?:install|push|shell))\s/m.test(script))
    throw new Error('[PSTACK_DEPLOY_DENIED] No deployment in checks. Verify artifact with packagePath + target first. Use a separately authorized device channel.')
  // Preserve the first actual command failure even after set +e and a
  // successful logging tail. Use explicit if/else for expected failures.
  const guard = [
    '__pstack_status=0',
    // Bash 3 (macOS) misses ERR after a failed parenthesized command.
    // When errexit is off, capture its status before the next command.
    ...(script.includes('(') ? [
      'if (( BASH_VERSINFO[0] == 3 )); then',
      "  trap '__pstack_rc=$?; if [[ $- != *e* ]] && (( __pstack_rc && ! __pstack_status )); then __pstack_status=$__pstack_rc; fi' DEBUG",
      'fi',
    ] : []),
    "trap '__pstack_rc=$?; if (( __pstack_status == 0 )); then __pstack_status=$__pstack_rc; fi' ERR",
    "trap '__pstack_rc=$?; if (( __pstack_rc == 0 && __pstack_status != 0 )); then exit $__pstack_status; fi' EXIT",
  ].join('\n')
  return '/bin/bash -eu -o pipefail -c ' + quote(guard + '\n' + literalStdin(script))
}

export function validatePartial(task: Task, stages: Stage[] | undefined, fingerprint: string) {
  if (!Array.isArray(stages) || stages.length < 2 || stages.length > 24 ||
      !stages.some(s => s?.verdict === 'BLOCKED') || !stages.some(s => s?.verdict === 'PASS'))
    throw new Error('PARTIAL requires both PASS and BLOCKED stages')
  validateStages(task, stages, fingerprint)
}

export function validateStages(task: Task, stages: Stage[], fingerprint: string) {
  const names = new Set<string>()
  const checks = task.checks ?? []
  const missing: string[] = []
  for (const stage of stages) {
    if (!stage?.name?.trim() || names.has(stage.name.trim()) || !stage.evidence?.trim() ||
        !['PASS','BLOCKED','ISSUES'].includes(stage.verdict)) throw new Error('Invalid or duplicate stage')
    names.add(stage.name.trim())
    if (stage.verdict === 'BLOCKED' && !stage.checkId) continue
    // Check every supplied ID before treating omissions as a correctable report.
    if (stage.verdict === 'PASS' && !stage.checkId) {
      missing.push(stage.name)
      continue
    }
    let check = checks.find(c => c.id === stage.checkId)
    // A shortened UUID is never proof. For an unambiguous prefix, validate
    // the underlying check before inviting a bounded report correction.
    const prefix = stage.checkId
    if (!check && typeof prefix === 'string' && /^[a-f0-9]{8}$/.test(prefix)) {
      const matches = checks.filter(c => c.id.startsWith(prefix + '-'))
      if (matches.length === 1 && matches[0]) {
        check = matches[0]
        missing.push(stage.name + ' (use full checkId ' + check.id + ')')
      }
    }
    if (!check?.terminal || check.fingerprint !== fingerprint || !check.output?.trim() ||
        (stage.verdict === 'PASS' && !check.passed) ||
        checks.slice(checks.indexOf(check) + 1).some(c => checkKey(c) === checkKey(check) &&
          (check.criterionId || (!c.passed && (!c.commandHash || c.commandHash === check.commandHash)))))
      throw new Error('Missing, failed or stale stage check: ' + stage.name)
  }
  if (missing.length) throw Object.assign(new Error('Missing stage checkId: ' + missing.join(', ')),
    { code: 'PSTACK_MISSING_STAGE_CHECK' })
}

export function hasReportEvidence(task: Task, fingerprint: string) {
  const latest = latestChecks(task.checks)
  return latest.size > 0 && [...latest.values()].every(check =>
    check.terminal && check.fingerprint === fingerprint && check.output?.trim())
}

export async function projectScripts(cwd: string): Promise<Record<string, unknown>> {
  let manifest: unknown
  try { manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) }
  catch (error) { if (isRecord(error) && error.code === 'ENOENT') return {}; throw error }
  return isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {}
}

export async function requiredSuites(cwd: string) {
  const scripts = await projectScripts(cwd)
  return ['integration', 'e2e'].filter(name => scripts['test:' + name])
}

// Build inside a disposable source copy. Never mount the project or user
// caches writable. Seed only distribution/dependency data, not init scripts.
function buildCommand(body: string) {
  const setup = [
    'dest="$PSTACK_TASK_BUILD/source"',
    'mkdir -p "$dest" "$GRADLE_USER_HOME/wrapper"',
    'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
    '  git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d "" file; do',
    '    case "$file" in .pstack/*|.agents/*) continue;; esac',
    '    if [[ -f "$file" || -L "$file" ]]; then printf "%s\\0" "$file"; fi',
    '  done | tar -cf - --null -T - | tar -xf - -C "$dest"',
    'else',
    '  tar --exclude=.git --exclude=.pstack --exclude=.agents -cf - . | tar -xf - -C "$dest"',
    'fi',
    'if [[ -d "$HOME/.gradle/wrapper/dists" ]] && [[ -f "$dest/gradlew" || -f "$dest/AndroidApp/gradlew" ]]; then',
    '  cp ' + (process.platform === 'darwin' ? '-cR' : '-R --reflink=auto') + ' "$HOME/.gradle/wrapper/dists" "$GRADLE_USER_HOME/wrapper/"',
    '  export GRADLE_RO_DEP_CACHE="$HOME/.gradle/caches"',
    'fi',
    'export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Djava.io.tmpdir=$TMPDIR -Duser.home=$PSTACK_TASK_TMP"',
    'echo kotlin.compiler.execution.strategy=in-process > "$GRADLE_USER_HOME/gradle.properties"',
    'cd "$dest"',
    'exec ' + body,
  ]
  return '/bin/bash -eu -o pipefail -c ' + quote(setup.join('\n'))
}

// Probe via the actual DSH execution host, under the same read-only wrapper.
// No model-supplied arguments, scratch directory, unconfined fallback or escalation.
const probes = new WeakMap<Task, {key: string, result: Promise<boolean>, until: number}>()
export function probeSandbox(tools: Registry, exec: Execution, task: Task, provider?: SeatbeltProvider) {
  const policy = exec.agent.session.snapshotEvents?.().findLast(e => e.type === 'sandbox/mode' || e.type === 'permission/preset')
  const key = JSON.stringify([policy?.seq, policy?.data?.mode, task.revision])
  const prior = probes.get(task)
  if (prior?.key === key && prior.until > Date.now()) return prior.result
  const result = (async () => {
    const command = process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')
      ? '/usr/bin/sandbox-exec -p ' + quote('(version 1)(allow default)(deny network*)(deny file-write*)') + ' /usr/bin/true'
      : process.platform === 'linux' && existsSync('/usr/bin/bwrap')
        ? '/usr/bin/bwrap --die-with-parent --unshare-net --ro-bind / / --dev /dev --proc /proc /usr/bin/true' : null
    if (!command || !tools?.execute) return false
    try {
      const batch = await withSeatbelt(provider, { command, inner: '/usr/bin/true', loopback: false }, () => calls.run({ agent: exec.agent, command }, () => tools.execute({ agent: exec.agent, signal: exec.signal,
        calls: [{ type: 'tool-call', name: 'bash', id: exec.callId + '-sandbox-probe',
          arguments: JSON.stringify({ command, description: 'Check isolated shell availability', timeoutMs: 5000 }) }] })))
      return batch.results[0]?.result?.value?.exitCode === 0
    } catch (error) {
      if (exec.signal?.aborted) throw error
      return false
    }
  })()
  probes.set(task, { key, result, until: Date.now() + 30000 })
  return result
}

// Keep native receipts and stored evidence intact. Hashes are for the
// verifier. The model needs the check id, result and actual command output.
// The worker's next step and the final PASS gate must agree. Order by
// launch, as checks in a batch can finish out of order.
export function checkStatus<T extends { suite: string, criterionId?: string, terminal?:boolean, passed: boolean, fingerprint?: string }>(checks: readonly T[] | undefined, hash: string, boundCriteria: readonly string[] = []) {
  const latest = latestChecks(checks)
  const missing = [...latest].filter(([, c]) => !c.passed || c.fingerprint !== hash).map(([key]) => key)
  // Re-registering scopes invalidates receipts, not the promises made for
  // this assignment. A different criterion or an unlabelled probe cannot fill them.
  for(const id of boundCriteria)if(!latest.has('custom:'+id))missing.push('custom:'+id)
  return { latest, missing }
}

// Report and settlement use the same requirements, each against a fresh tree.
export function passEvidence(task: Task, goal: Goal, hash: string) {
  const status = checkStatus(task.checks, hash, task.boundCriteria)
  const {latest, missing} = status
  if (missingNodeEvidence(task,goal) && !missing.includes('node')) missing.push('node')
  if (task.recheckFiles && ![...latest.values()].some(c=>c.terminal && c.passed && c.suite!=='inventory' && c.fingerprint===hash))
    missing.push('fresh executable recheck')
  return status
}

export function checkNotice(value: unknown) {
  if (!isRecord(value) || typeof value.passed !== 'boolean' || value.terminal !== true || !value.id || !value.outputHash) return value
  const { fingerprint, commandHash, outputHash, at, ...receipt } = value
  // Keep names, diagnostics and overall duration. The stored proof and
  // outputHash still refer to the original Node test runner output.
  if (receipt.suite === 'node' && receipt.passed && typeof receipt.output === 'string') {
    receipt.output = receipt.output.replace(/^([ \t]*✔ .+) \(\d+(?:\.\d+)?ms\)$/gm, '$1')
  }
  return receipt
}

// Only an exact URL supplied by the user, using a fixed GET command. No
// curl config, proxy, redirects, shell expansions or arbitrary script.
export function localRead(request:string,suite:string,script?:string){
  if(suite!=='runtime'||!script)return
  const match=/^curl -fsS (['"]?)(https?:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})(?:\/[A-Za-z0-9._~%/?=&-]*)?)\1$/.exec(script)
  if(!match||!match[2]||Number(match[3])>65535)return
  const urls=request.match(/https?:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}(?:\/[A-Za-z0-9._~%/?=&-]*)?(?=$|[\s'")，。])/g)
  if(!urls?.includes(match[2]))return
  return {port:Number(match[3]),command:'/usr/bin/curl -q --noproxy '+quote('*')+' -fsS -- '+quote(match[2])}
}
// The launcher runs inside the existing sandbox. Emit a prefix before any
// project code can print a lookalike launch diagnostic. Forward argv verbatim.
const startedPrefix='[pstack:runner-started]'
const launcher='/bin/sh -c '+quote(
  'if command -v "$1" >/dev/null; then printf "%s\\n" "'+startedPrefix+'" >&2 || exit 1; fi; exec /usr/bin/env "$@"'
)+' pstack-check '
function launchUnavailable(value:Terminal, runner:string) {
  if(value.stdout?.text || value.stderr?.truncated)return false
  const stderr=value.stderr?.text?.trimEnd()
  if(value.exitCode===71 && process.platform==='darwin')
    return stderr==='sandbox-exec: sandbox_apply: Operation not permitted'
  return value.exitCode===127 && (stderr==='/usr/bin/env: '+runner+': No such file or directory' ||
    stderr==='env: '+runner+': No such file or directory' || stderr==='/usr/bin/env: ‘'+runner+'’: No such file or directory')
}

export async function runCheck(tools: Registry, exec: Execution, cwd: string, task: Task, suite: string, script?: string, provider?: SeatbeltProvider, pinnedFile?:string,request='',shell?:ShellLimits,root=cwd,jobs?:CheckJobs,testFiles?:string[]) {
  const timeoutMs=await checkTimeout(root,suite,suiteNames,request,shell)
  const cancelled=()=>new CheckInterrupted('cancelled','Check cancelled.',timeoutMs)
  if(exec.signal?.aborted)throw cancelled()
  if(pinnedFile!==undefined&&(suite!=='node'||!/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:test|case)\.[cm]?js$/.test(pinnedFile)))throw Error('Unsafe check file')
  if(testFiles && (suite!=='node'||pinnedFile||script!==undefined||!testFiles.length||
    testFiles.some(path=>!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][\w.-]*\.(test|spec)\.[cm]?js$/.test(path))))
    throw Error('Invalid scoped check')
  const source = testFiles?'node --test '+testFiles.map(file=>'./'+file).join(' '):pinnedFile?'node --test --test-reporter=tap ./'+pinnedFile:checkScript(suite, script)
  const http=localRead(request,suite,script)
  const body = http?.command ?? (suite === 'build' ? buildCommand(source) : source)
  // A shell is not a device or port lease. Even a named suite may execute
  // arbitrary project code. Dedicated resource tools enforce unit identity.
  const loopback = http?.port??false
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pstack-check-')))
  try {
    let sandbox
    const reads=trialReads(cwd)
    if (process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
      const profile = '(version 1)(allow default)(deny iokit-open)(deny signal (target others))' + networkPolicy(loopback) + '(deny file-write*)(allow file-write* (literal "/dev/null") (subpath ' + JSON.stringify(dir) + '))'
      sandbox = '/usr/bin/sandbox-exec -p ' + quote(profile+reads)
    } else if (process.platform === 'linux' && existsSync('/usr/bin/bwrap')) {
      if(loopback)throw new CheckInterrupted('unavailable','No supported port-scoped loopback sandbox. Report BLOCKED.',timeoutMs)
      sandbox = '/usr/bin/bwrap --die-with-parent --unshare-pid --unshare-ipc --unshare-net --ro-bind / / --dev /dev --proc /proc --bind ' + quote(dir) + ' ' + quote(dir)
    } else throw new CheckInterrupted('unavailable','No supported read-only test sandbox. Report BLOCKED.',timeoutMs)
    const scratch = ['TMPDIR', 'npm_config_cache', 'GOCACHE', 'CARGO_TARGET_DIR', 'PSTACK_TASK_TMP'].map(key => key + '=' + quote(dir))
    for (const name of ['build', 'logs', 'artifacts', 'evidence']) {
      const path = join(dir, name)
      await mkdir(path, { mode: 0o700 })
      scratch.push('PSTACK_TASK_' + name.toUpperCase() + '=' + quote(path))
    }
    if (suite === 'build') scratch.push('GRADLE_USER_HOME=' + quote(join(dir, 'gradle')))
    const inner = '/usr/bin/env GIT_OPTIONAL_LOCKS=0 PYTHONDONTWRITEBYTECODE=1 ' + scratch.join(' ') + ' ' + launcher + body
    const command = sandbox + ' ' + inner
    const before = await verificationFingerprint(cwd,task)
    const started = Date.now()
    // Arm cancellation before DSH can promote an expired foreground job.
    // Await the native stop/settlement before removing scratch or restoring policy.
    const clock=new AbortController()
    const signal=exec.signal?AbortSignal.any([exec.signal,clock.signal]):clock.signal
    const timer=setTimeout(()=>clock.abort(),timeoutMs)
    const expired=()=>new CheckInterrupted('timeout','Check timed out.',timeoutMs)
    let batch
    try {
      if(signal.aborted)throw cancelled()
      batch=await withSeatbelt(provider,{command,inner,scratch:dir,loopback,reads},()=>calls.run({agent:exec.agent,command},()=>tools.execute({
        agent:exec.agent,signal,calls:[{type:'tool-call',name:'bash',id:exec.callId+'-test',
          arguments:JSON.stringify({command,description:'Run isolated project '+suite+' tests',timeoutMs})}]
      })))
    } catch(error) {
      if(exec.signal?.aborted)throw cancelled()
      if(clock.signal.aborted)throw expired()
      throw new CheckInterrupted('unavailable',error instanceof Error?error.message:'Shell unavailable',timeoutMs)
    } finally {clearTimeout(timer)}
    const result=batch.results[0]?.result
    const value=result?.value
    if(value?.kind==='promoted'||value?.kind==='background'){
      const owner='id' in exec.agent?exec.agent.id:undefined
      if(!jobs||!value.jobId||typeof owner!=='string'||!owner)
        throw new CheckInterrupted('incomplete','Cannot confirm background job termination. Verify before retry.',timeoutMs)
      jobs.kill(value.jobId,owner,'pstack_check deadline')
      const view=await jobs.wait(value.jobId,5000,owner)
      if(['running','stopping'].includes(view.status))
        throw new CheckInterrupted('incomplete','Host stop unconfirmed. Verify before retry.',timeoutMs)
      if(exec.signal?.aborted)throw cancelled()
      throw expired()
    }
    if(exec.signal?.aborted)throw cancelled()
    if(clock.signal.aborted||value?.timedOut||Date.now()-started>=timeoutMs)throw expired()
    if(value?.aborted||value?.stopped)throw cancelled()
    if(value?.sandbox?.denied||result?.error&&!value)
      throw new CheckInterrupted('unavailable',result?.error?.message||'Sandbox unavailable',timeoutMs)
    if(!result||!value||value.signal||value.kind&&value.kind!=='foreground'||typeof value.exitCode!=='number'||!Number.isInteger(value.exitCode))
      throw new CheckInterrupted('incomplete','No terminal test result. Report BLOCKED.',timeoutMs)
    const after=await verificationFingerprint(cwd,task)
    if(exec.signal?.aborted)throw cancelled()
    const unavailable=launchUnavailable(value,body.split(' ',1)[0]!)
    const stderr=value.stderr?.text??''
    const diagnostic=stderr.startsWith(startedPrefix+'\n')?stderr.slice(startedPrefix.length+1):stderr===startedPrefix?'':stderr
    const full = [value.stdout?.text, diagnostic].filter(Boolean).join('\n')
    // A logging tail can exit successfully after a failed inner command.
    // Keep both exit codes and the same host output used for the digest.
    const failures = script ? [...full.matchAll(/(?:^|\s)((?:[\w.-]+[_-])?(?:exit(?:[ _-]?code)?|rc))\s*[:=]\s*(-?\d+)\b/gim)]
      .filter(m => Number(m[2]) !== 0).slice(0, 32).map(m => ({ name: m[1], exitCode: Number(m[2]) })) : []
    const innerCode = failures[0]?.exitCode
    const exitCode = value.exitCode || innerCode || 0
    // "0 tests" / "tests 0" normally proves an empty suite. Cargo prints
    // "running 0 tests" for its empty doc-test target after a passing unit-test
    // run, so only reject it when the run shows no actual passing test line.
    const empty = /\b(?:tests 0|0 tests)\b/i.test(full)
    const cargoPassed = suite === 'cargo' && /^test\s+.+?\.\.\.\s+ok$/im.test(full)
    const digest = (text: string) => createHash('sha256').update(text).digest('hex')
    // Node can report the file itself as a passing subtest when it contains
    // no assertions. Require a named case in addition to complete TAP counts.
    const namedCase=!pinnedFile||full.split('\n').some(line=>{
      const name=line.match(/^(?:not )?ok \d+ - (.+)$/)?.[1]?.trim()
      return name&&!name.endsWith(pinnedFile)
    })
    const terminal=!unavailable && namedCase && before===after && (!result.isError||value.exitCode!==0)
    const passed=terminal && (!script||!!full.trim()) && !result.isError && exitCode===0 && !(empty&&!cargoPassed)
    const outcome:CheckOutcome=unavailable?'unavailable':!terminal?'incomplete':passed?'passed':'failed'
    return {suite,...(testFiles?{testFiles}:{}),terminal,timeoutMs,outcome,at:Date.now(),durationMs:Date.now()-started,commandHash:digest(body),
      outputHash:digest(full),output:full,failures,exitCode,shellExitCode:value.exitCode,fingerprint:before,passed}
  } finally { await rm(dir, { recursive: true, force: true }) }
}
