import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { projectFingerprint } from './project-checks.mjs'

// Only nested native calls from this runner may use the shell. Retain the
// host's approvals and timeout. Custom scripts are one quoted sandbox argument.
const calls = new AsyncLocalStorage()
export function isCheck(exec) {
  const call = calls.getStore()
  return call && call.agent === exec.agent && exec.name === 'bash' && exec.arguments?.command === call.command
}
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
const suites = {
  node: 'node --test', npm: 'npm test', check: 'npm run check', integration: 'npm run test:integration',
  e2e: 'npm run test:e2e', pytest: 'python3 -m pytest', cargo: 'cargo test', go: 'go test ./...',
}
export const customSuites = ['inspect', 'artifact', 'build', 'runtime', 'custom']
export const suiteNames = [...Object.keys(suites), ...customSuites]

export function checkScript(suite, script) {
  if (!suiteNames.includes(suite)) throw new Error('Unknown suite')
  if (!customSuites.includes(suite)) {
    if (script !== undefined) throw new Error('Named suites do not accept scripts')
    return suites[suite]
  }
  if (typeof script !== 'string' || !script.trim() || script.length > 8192 || script.includes('\0'))
    throw new Error('Provide a nonempty isolated script up to 8192 characters')
  return '/bin/sh -eu -c ' + quote(script)
}

export async function requiredSuites(cwd) {
  let manifest
  try { manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
  return ['integration', 'e2e'].filter(name => manifest?.scripts?.['test:' + name])
}

export async function runCheck(tools, exec, cwd, task, suite, script) {
  const body = checkScript(suite, script)
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pstack-check-')))
  try {
    let sandbox
    if (process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
      const profile = '(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (literal "/dev/null") (subpath ' + JSON.stringify(dir) + '))'
      sandbox = '/usr/bin/sandbox-exec -p ' + quote(profile)
    } else if (process.platform === 'linux') {
      sandbox = '/usr/bin/bwrap --die-with-parent --unshare-net --ro-bind / / --dev /dev --proc /proc --bind ' + quote(dir) + ' ' + quote(dir)
    } else throw new Error('No supported read-only test sandbox. Report BLOCKED.')
    const scratch = ['TMPDIR', 'npm_config_cache', 'GOCACHE', 'CARGO_TARGET_DIR', 'PSTACK_TASK_TMP'].map(key => key + '=' + quote(dir))
    for (const name of ['build', 'logs', 'artifacts', 'evidence']) {
      const path = join(dir, name)
      await mkdir(path, { mode: 0o700 })
      scratch.push('PSTACK_TASK_' + name.toUpperCase() + '=' + quote(path))
    }
    const command = sandbox + ' /usr/bin/env GIT_OPTIONAL_LOCKS=0 PYTHONDONTWRITEBYTECODE=1 ' + scratch.join(' ') + ' ' + body
    const before = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
    const started = Date.now()
    const batch = await calls.run({ agent: exec.agent, command }, () => tools.execute({ agent: exec.agent, signal: exec.signal,
      calls: [{ type: 'tool-call', name: 'bash', id: exec.callId + '-test', arguments: JSON.stringify({
        command, description: 'Run isolated project ' + suite + ' tests', timeoutMs: 120000,
      }) }] }))
    const result = batch.results[0]?.result
    const value = result?.value
    if (!Number.isInteger(value?.exitCode)) throw new Error(result?.error?.message || 'No terminal test result. Report BLOCKED.')
    const after = await projectFingerprint(cwd, task.auditLog, task.writeScopes)
    const full = [value.stdout?.text, value.stderr?.text].filter(Boolean).join('\n')
    const output = full.slice(-2400)
    // "0 tests" / "tests 0" normally proves an empty suite. Cargo prints
    // "running 0 tests" for its empty doc-test target after a passing unit-test
    // run, so only reject it when the run shows no actual passing test line.
    // Classify on the full combined output so a long run cannot hide either
    // marker behind the storage truncation.
    const empty = /\b(?:tests 0|0 tests)\b/i.test(full)
    const cargoPassed = suite === 'cargo' && /^test\s+.+?\.\.\.\s+ok$/im.test(full)
    const digest = text => createHash('sha256').update(text).digest('hex')
    return { suite, at: Date.now(), durationMs: Date.now() - started, commandHash: digest(body),
      outputHash: digest(full), output, exitCode: value.exitCode, fingerprint: before,
      passed: (!script || !!full.trim()) && before === after && !result.isError && value.exitCode === 0 && !value.timedOut && !value.aborted && !(empty && !cargoPassed) }
  } finally { await rm(dir, { recursive: true, force: true }) }
}
