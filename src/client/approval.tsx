import { React, Modal, Button } from './host'

interface Question {
  id: string
  question: string
  detail?: string
  intent: { kind: string; approve: string; reject: string }
}
export interface Pending {
  key: string
  kind: string
  questions: Question[]
  snapshot(): { channel: string; closed: boolean }
  answer(choice: { answers: { id: string; selected: string[] }[] }): unknown
}
interface ApprovalProps {
  matched: { pending: Pending; item: Question }
  renderFactorySlot(
    id: 'conversation.approval.card',
    spec: {
      requestKey: string
      title: string
      description: string | undefined
      allowLabel: string
      canAnswer(): boolean
      onAllow(): unknown
      onReject(): unknown
    },
  ): React.ReactNode
}

function PauseAllDialog({
  item,
  canAnswer,
  answer,
}: {
  item: Question
  canAnswer(): boolean
  answer(label: string): unknown
}) {
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState('')
  async function choose(label: string) {
    if (submitting || !canAnswer()) return
    setSubmitting(true)
    setError('')
    try {
      await answer(label)
    } catch {
      setError('未能提交选择，请检查连接后重试。')
    } finally {
      setSubmitting(false)
    }
  }
  const cancel = () => choose(item.intent.reject)
  return (
    <Modal
      open={true}
      tone="warning"
      title={item.question}
      description={item.detail}
      closeLabel="关闭"
      onClose={cancel}
      children={error ? <div role="alert">{error}</div> : undefined}
      footer={
        <React.Fragment>
          <Button variant="outline" autoFocus={true} disabled={submitting} onClick={cancel}>
            {item.intent.reject}
          </Button>
          <Button
            variant="primary"
            disabled={submitting}
            style={{ backgroundColor: '#c53030', color: '#fff' }}
            onClick={() => choose(item.intent.approve)}
          >
            {item.intent.approve}
          </Button>
        </React.Fragment>
      }
    />
  )
}

export function PstackApproval({ matched: { pending, item }, renderFactorySlot }: ApprovalProps) {
  const answer = (label: string) => pending.answer({ answers: [{ id: item.id, selected: [label] }] })
  const canAnswer = () => pending.snapshot().channel !== 'none' && !pending.snapshot().closed
  if (item.id.startsWith('pstack-approval-pause-all-')) {
    return <PauseAllDialog key={pending.key} item={item} canAnswer={canAnswer} answer={answer} />
  }
  return renderFactorySlot('conversation.approval.card', {
    requestKey: pending.key,
    title: item.question,
    description: item.detail,
    allowLabel: item.intent.approve,
    canAnswer,
    onAllow: () => answer(item.intent.approve),
    onReject: () => answer(item.intent.reject),
  })
}
