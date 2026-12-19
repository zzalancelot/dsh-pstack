import type * as API from '../../../lib/collaboration.mjs'

export function registerCollaboration(ctx: object, options?: {
  aliases?: string[]
  collaboration?: string
  runtime?: object
  humanConfirmation?: boolean
  discussionAgents?: number
}): ReturnType<typeof API.registerCollaboration>
