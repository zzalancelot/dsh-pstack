import { spawn } from 'node:child_process'
import { createReviewDiagnostics } from './review-diagnostics.mjs'
import type { LauncherOptions, Run } from './review-contracts.mjs'

export function runReviewer(path: string, args: string[], prompt: string, cwd: string, signal: AbortSignal,
  timeoutMs = 180000, options: LauncherOptions = {}): Promise<Run> {
  return new Promise(resolveRun => {
    signal.throwIfAborted()
    const diagnostics = createReviewDiagnostics(timeoutMs, options.clock)
    diagnostics.phase('spawnedAt')
    const child = (options.spawn ?? spawn)(path, args, { cwd, env: options.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
    let timedOut = false, cancelled = false, forceTimer: NodeJS.Timeout | undefined, terminating = false
    const capturedStdout: Buffer[] = []
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === 'win32') child.kill(signal)
        else if (child.pid !== undefined) process.kill(-child.pid, signal)
      } catch { /* already exited */ }
    }
    const terminate = () => {
      if (terminating) return
      terminating = true
      kill('SIGTERM')
      forceTimer = setTimeout(() => {
        kill('SIGKILL')
      }, 1500)
    }
    const abort = () => { cancelled = true; terminate() }
    const timeout = setTimeout(() => { timedOut = true; terminate() }, timeoutMs)
    signal.addEventListener('abort', abort, { once: true })
    const cleanup = () => { clearTimeout(timeout); clearTimeout(forceTimer); signal.removeEventListener('abort', abort) }
    let spawnError: string | null = null
    child.stdout.on('data', (chunk: Buffer) => { if (options.captureStdout) capturedStdout.push(chunk); diagnostics.output('stdout', chunk) })
    child.stderr.on('data', (chunk: Buffer) => diagnostics.output('stderr', chunk))
    child.on('error', (error: NodeJS.ErrnoException) => {
      spawnError = error.code && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'UNKNOWN'
    })
    child.on('close', (code, exitSignal) => {
      cleanup()
      diagnostics.phase('exitAt')
      resolveRun({ code, cancelled, timedOut,
        ...(options.captureStdout ? { stdout: Buffer.concat(capturedStdout).toString('utf8') } : {}),
        diagnostics: diagnostics.finish({ exitCode: code, signal: exitSignal, spawnError }) })
    })
    child.stdin.on('error', () => {})
    if (options.promptOverStdin === false) child.stdin.end()
    else child.stdin.end(prompt)
  })
}
