import { readFile, stat } from 'node:fs/promises'
import { isRecord } from '../shared/contracts.mjs'
import { validCliModel, type CliModelUsage } from '../shared/models.mjs'
import { reviewerConfigurationPath } from './reviewer-adapter.mjs'

// A host-local hint only. Never expose complete config files or treat defaults as response metadata.
export async function configuredCliModel(cli: string): Promise<string> {
  const path = reviewerConfigurationPath(cli)
  if (!path) return ''
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > 1024 * 1024) return ''
    const text = await readFile(path, 'utf8')
    let model: unknown
    if (cli === 'cursor') {
      const data: unknown = JSON.parse(text)
      if (isRecord(data)) model = isRecord(data.model) ? data.model.modelId : data.model
    } else {
      // Accept only an unambiguous root-level TOML string, never a profile or project override.
      for (const line of text.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) break
        if (/^\s*#/.test(line)) continue
        if (line.includes('"""') || line.includes("'''")) break
        const match = /^\s*model\s*=\s*(["'])([^"']+)\1\s*(?:#.*)?$/.exec(line)
        if (match) { model = match[2]; break }
      }
    }
    return validCliModel(model) ? model : ''
  } catch { return '' }
}

export function cliModelArgs(model: string) {
  if (!model) return []
  if (!validCliModel(model)) throw new Error('CLI 模型 ID 无效。')
  return ['--model', model]
}

export async function cliUsage(cli: string, requested: string): Promise<CliModelUsage> {
  return { cli, requested, configured: await configuredCliModel(cli), reported: '' }
}

// Read only transport fields, never text produced by the model.
export function reportedModel(event: unknown): string {
  if (!isRecord(event)) return ''
  const model = event.model ?? event.model_id ?? event.modelId
  return validCliModel(model) ? model : ''
}

export function cursorReportedModel(stdout?: string) {
  if (!stdout) return ''
  try {
    const event: unknown = JSON.parse(stdout)
    return isRecord(event) && event.type === 'result' && event.subtype === 'success' && event.is_error === false
      ? reportedModel(event) : ''
  } catch { return '' }
}
