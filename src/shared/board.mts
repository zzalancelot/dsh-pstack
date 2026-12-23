export const postKinds = ['question','contract','finding','handoff','verification'] as const
export interface BoardPost {
  seq: number
  revision: number
  at: number
  from: string
  to: string[]
  kind: typeof postKinds[number]
  message: string
  key: string
  replyTo?: number
  checkId?: string
}
