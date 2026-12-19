import { isRecord } from '../shared/contracts.mjs'
import type { ProjectContext, Session, RemotePackage } from './action-contracts.mjs'
import { MAX_REMOTE_NAME_BYTES, randomId8, ProjectActionError } from './action-schema.mjs'
import { clipOutput, outputText, executeShell, publicAction } from './action-execution.mjs'

/** Replace `{key}` placeholders; leave unknown placeholders untouched. */
function renderTemplate(template: string, vars: Record<string, string>) {
  return String(template).replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (whole: string, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : whole)
}

/** Quote a value for POSIX shells; bare safe tokens pass through unchanged. */
function shellQuote(value: string) {
  const text = String(value)
  if (text !== '' && !/[^\w@%+=:,./-]/.test(text)) return text
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/** A remote filename must be a single path-free name of at most 220 bytes. */
function assertRemoteFileName(name: string, id: string) {
  if (typeof name !== 'string' || name === '') {
    throw new ProjectActionError(`动作 ${id} 渲染后的远程文件名是空的。`, 503, 'BUNDLE_NAME_INVALID')
  }
  if (/[\\/:]/.test(name) || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ProjectActionError(`动作 ${id} 渲染后的远程文件名包含斜杠、冒号或控制字符。`, 503, 'BUNDLE_NAME_INVALID')
  }
  if (Buffer.byteLength(name, 'utf8') > MAX_REMOTE_NAME_BYTES) {
    throw new ProjectActionError(`动作 ${id} 渲染后的远程文件名超过 ${MAX_REMOTE_NAME_BYTES} 字节。`, 503, 'BUNDLE_NAME_INVALID')
  }
  return name
}

/** `/mnt/f/foo/bar.bundle` becomes `F:\foo\bar.bundle`; anything else is returned as-is. */
function convertWindowsPath(path: string) {
  const text = String(path)
  const match = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(text)
  if (!match?.[1] || match[2] === undefined) return text
  return `${match[1].toUpperCase()}:\\${match[2].replace(/\//g, '\\')}`
}

/** Collect the concatenated text blocks of every assistant message in a read result. */
type Records = { json?: unknown }[] | undefined
function assistantMessages(records: Records) {
  const messages = []
  for (const record of records ?? []) {
    let parsed: unknown
    if (typeof record?.json === 'string') {
      try { parsed = JSON.parse(record.json) } catch { continue }
    } else if (record?.json && typeof record.json === 'object') {
      parsed = record.json
    } else {
      continue
    }
    const event = isRecord(parsed) && parsed.event
    if (!isRecord(event) || event.type !== 'assistant/message' || typeof event.seq !== 'number') continue
    const message = isRecord(event.data) && event.data.message
    if (!isRecord(message) || !Array.isArray(message.content)) continue
    const text = message.content.map((block: unknown) =>
      isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : '').join('')
    messages.push({ seq: event.seq, text })
  }
  return messages
}

/** Highest assistant-message sequence number in a read result (0 when none). */
function maxAssistantSeq(records: Records) {
  let max = 0
  for (const message of assistantMessages(records)) {
    if (typeof message.seq === 'number' && Number.isFinite(message.seq) && message.seq > max) max = message.seq
  }
  return max
}

/** Newest assistant message whose sequence is strictly newer than `minSeq`. */
function newestAssistantMessage(records: Records, minSeq: number) {
  let newest = null
  for (const message of assistantMessages(records)) {
    if (typeof message.seq !== 'number' || !Number.isFinite(message.seq) || message.seq <= minSeq) continue
    if (newest === null || message.seq > newest.seq) newest = message
  }
  return newest
}

/** Parse a final `OK ...`/`FAIL ...` message into a tagged shape. */
function parseFinalMessage(text: string) {
  const trimmed = String(text ?? '').trim()
  const ok = /^OK\s+(\S+)\s+(.+?)\s+([0-9a-fA-F]{64})\s*$/.exec(trimmed)
  if (ok?.[1] && ok[2] && ok[3]) return { status: 'ok' as const, commit: ok[1], archivePath: ok[2], sha256: ok[3].toLowerCase() }
  const fail = /^FAIL\s*(.*)$/.exec(trimmed)
  if (fail) return { status: 'fail' as const, reason: fail[1]?.trim() || '远程构建失败。' }
  return { status: 'unrecognized' as const, text: trimmed }
}

/**
 * Run a `remote-package` action end to end on the host: bundle locally, upload
 * to the remote, ask it to build, wait for and read its result, download the
 * archive, then deploy. The visible local conversation receives no message.
 */
export async function runRemotePackageAction(ctx: ProjectContext, session: Session, cwd: string, action: RemotePackage, startedAt: number) {
  const remote = ctx.get('dsHarnessRemoteClient')
  if (!remote || typeof remote.runSessionTool !== 'function') {
    throw new ProjectActionError('当前 DSH 没有可用的远程执行服务，无法直接运行打包流程。', 503, 'REMOTE_UNAVAILABLE')
  }
  const runTool = (operation: string, args: Record<string, unknown>, signal: AbortSignal) => remote.runSessionTool(operation, args, signal)

  // 1. Bundle locally and read the last nonempty stdout line as JSON.
  const bundleExecution = await executeShell(ctx, session, { command: action.bundleCommand, workdir: cwd, timeoutMs: action.timeoutMs })
  const bundleLines = outputText(bundleExecution?.stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  let bundle: unknown
  try {
    bundle = JSON.parse(bundleLines[bundleLines.length - 1] ?? '')
  } catch {
    throw new ProjectActionError('打包命令没有在最后一行输出合法的 JSON 结果。', 503, 'BUNDLE_PARSE_FAILED')
  }
  if (!isRecord(bundle) || bundle.ok !== true
    || typeof bundle.sha !== 'string' || bundle.sha === ''
    || typeof bundle.sha8 !== 'string' || bundle.sha8 === ''
    || typeof bundle.bundle !== 'string' || bundle.bundle === ''
    || typeof bundle.sha256 !== 'string' || bundle.sha256 === '') {
    throw new ProjectActionError('打包结果缺少 ok/sha/sha8/bundle/sha256 字段。', 503, 'BUNDLE_RESULT_INVALID')
  }
  if (bundle.sha8 !== bundle.sha.slice(0, 8)) {
    throw new ProjectActionError('打包结果的 sha8 与 sha 不一致。', 503, 'BUNDLE_RESULT_INVALID')
  }

  const vars = { sha: bundle.sha, sha8: bundle.sha8, bundle: bundle.bundle, sha256: bundle.sha256 }
  const bundleName = assertRemoteFileName(renderTemplate(action.bundleName, vars), action.id)
  const buildMessage = renderTemplate(action.buildMessage, { ...vars, bundleName })
  const remoteTarget = action.remote

  const steps = []

  // 2. Upload the local bundle to the remote workspace.
  const uploadOperationId = `pstack-${action.id}-${bundle.sha8}-${randomId8()}-upload`
  const upload = await runTool('remote_upload_file', {
    ...remoteTarget,
    operationId: uploadOperationId,
    localPath: bundle.bundle,
    name: bundleName,
  }, AbortSignal.timeout(action.timeoutMs))
  if (upload?.status !== 'accepted') {
    throw new ProjectActionError('远程上传没有被接受。', 503, 'REMOTE_UPLOAD_REJECTED')
  }
  steps.push(`upload: accepted (${bundleName})`)

  // 3. Capture the assistant-message baseline before the build message so a
  //    stale receipt from a previous build cannot be mistaken for this one.
  const baselineRead = await runTool('remote_read_session', { ...remoteTarget, maxMessages: 50 }, AbortSignal.timeout(action.timeoutMs))
  const baselineSeq = maxAssistantSeq(baselineRead?.records)

  // 4. Ask the remote session to build.
  const sendOperationId = `pstack-${action.id}-${bundle.sha8}-${randomId8()}-build`
  const sent = await runTool('remote_send_message', {
    ...remoteTarget,
    operationId: sendOperationId,
    message: buildMessage,
  }, AbortSignal.timeout(action.timeoutMs))
  if (sent?.status !== 'accepted') {
    throw new ProjectActionError('远程构建消息没有被接受。', 503, 'REMOTE_SEND_REJECTED')
  }
  steps.push('build: message sent')

  // 5. Wait for the remote session to leave the running state, then read its
  //    tail. An individual wait timing out only means the build is still
  //    running; keep polling until the overall deadline.
  const deadline = Date.now() + action.waitMs
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now()
    const pollTimeout = Math.min(60000, Math.max(1, remaining))
    const wait = await runTool('remote_wait_sessions', { targets: [remoteTarget], timeoutMs: pollTimeout }, AbortSignal.timeout(pollTimeout + 5000))
    const status = wait?.sessions?.[0]?.status
    if (typeof status === 'string' && status !== 'running') break
    // Pace the next poll so a fast-polling remote cannot busy-spin the host.
    await new Promise(resolve => setTimeout(resolve, 100))
  }

  const read = await runTool('remote_read_session', { ...remoteTarget, maxMessages: 50 }, AbortSignal.timeout(action.timeoutMs))
  const last = newestAssistantMessage(read?.records, baselineSeq)
  if (!last) {
    if (Date.now() >= deadline) {
      throw new ProjectActionError('等待远程构建超时，且没有读取到新的结果消息。', 503, 'REMOTE_WAIT_TIMEOUT')
    }
    throw new ProjectActionError('远程会话没有返回新的结果消息。', 503, 'REMOTE_NO_RESULT')
  }
  const final = parseFinalMessage(last.text)
  if (final.status === 'fail') {
    throw new ProjectActionError(`远程构建失败：${final.reason}`, 503, 'REMOTE_BUILD_FAILED')
  }
  if (final.status !== 'ok') {
    throw new ProjectActionError('远程会话的最后一条消息不是预期的 OK/FAIL 格式。', 503, 'REMOTE_RESULT_UNRECOGNIZED')
  }
  if (final.commit !== bundle.sha) {
    throw new ProjectActionError(`远程构建清单提交 ${final.commit} 与本地打包 SHA ${bundle.sha} 不一致。`, 503, 'REMOTE_COMMIT_MISMATCH')
  }
  if (final.sha256 !== bundle.sha256.toLowerCase()) {
    throw new ProjectActionError('远程构建归档的 sha256 与本地打包结果不一致。', 503, 'REMOTE_CHECKSUM_MISMATCH')
  }
  steps.push(`build: OK ${final.commit} ${final.archivePath} ${final.sha256}`)

  // 6. Download the archive to a local path.
  const download = await runTool('remote_download_file', { ...remoteTarget, path: convertWindowsPath(final.archivePath) }, AbortSignal.timeout(action.timeoutMs))
  const localPath = download?.localPath
  if (download?.status !== 'downloaded' || typeof localPath !== 'string' || localPath === '') {
    throw new ProjectActionError('远程下载失败或没有返回本地路径。', 503, 'REMOTE_DOWNLOAD_FAILED')
  }
  steps.push(`download: ${localPath}`)

  // 7. Deploy with the downloaded path shell-quoted into the template.
  const deployCommand = renderTemplate(action.deployCommand, { ...vars, bundleName, localPath: shellQuote(localPath) })
  const deployExecution = await executeShell(ctx, session, { command: deployCommand, workdir: cwd, timeoutMs: action.timeoutMs })
  const deployExitCode = typeof deployExecution?.exitCode === 'number' ? deployExecution.exitCode : null
  const stderr = clipOutput(outputText(deployExecution?.stderr))
  steps.push(`deploy: exit ${deployExitCode ?? '?'}`)

  return {
    action: publicAction(action),
    durationMs: Date.now() - startedAt,
    exitCode: deployExitCode,
    signal: typeof deployExecution?.signal === 'string' ? deployExecution.signal : null,
    timedOut: false,
    aborted: false,
    stdout: steps.join('\n'),
    stderr: stderr.text,
    stdoutTruncated: false,
    stderrTruncated: stderr.truncated,
    ...(deployExecution?.sandbox && typeof deployExecution.sandbox === 'object' ? { sandbox: deployExecution.sandbox } : {}),
  }
}
