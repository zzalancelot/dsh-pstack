import type { ComposerProps } from './mode'
import { React } from './host'
import { useBusy } from './mode'

/** A todo is a plan item, never evidence that a child agent is running. */
export function TodoPlanDock(
  props: ComposerProps & { useProjection?(key: 'todos'): { status: string; content: string }[] },
) {
  const todos = props.useProjection?.('todos') ?? []
  const busy = useBusy(props)
  const [collapsed, setCollapsed] = React.useState(true)
  React.useEffect(() => {
    if (!todos.length) setCollapsed(true)
  }, [todos.length])
  if (!todos.length) return null
  const done = todos.filter((item) => item.status === 'completed').length
  const active = busy ? todos.filter((item) => item.status === 'in_progress').length : 0
  const unfinished = todos.length - done
  const pending = unfinished - active
  const progress = busy
    ? [done && `${done} 已完成`, active && `${active} 进行中`, pending && `${pending} 待处理`]
        .filter(Boolean)
        .join(' · ')
    : unfinished
      ? `本轮已结束 · ${unfinished} 项计划未完成`
      : `${done} 已完成`
  return (
    <section
      data-testid="todo-panel"
      data-pstack-todo-plan=""
      aria-label="待办计划"
      style={{
        boxSizing: 'border-box',
        flex: 'none',
        overflow: 'hidden',
        margin: '0 auto',
        width:
          'calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
        maxWidth:
          'calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset))',
        border: 0,
        '--dsw-elevation-stroke-color': 'var(--dsw-alias-border-l1)',
        borderRadius: 'var(--dsw-radius-lg)',
        background: 'var(--dsw-specific-menu)',
        backdropFilter: 'var(--dsw-menu-backdrop-filter)',
        boxShadow: 'var(--dsw-elevation-panel)',
        '--dsh-scrollbar-thumb': 'var(--dsw-alias-scrollbar-bg-l2)',
        '--dsh-scrollbar-thumb-hover': 'var(--dsw-alias-scrollbar-hover-l2)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '6px 12px' }}>
        <button
          type="button"
          data-pstack-todo-header=""
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            width: '100%',
            padding: 0,
            border: 'none',
            background: 'transparent',
            textAlign: 'left',
            cursor: 'pointer',
          }}
        >
          <span
            aria-hidden={true}
            style={{
              width: 16,
              height: 16,
              display: 'grid',
              flex: 'none',
              placeItems: 'center',
              color: 'var(--dsw-alias-label-tertiary)',
            }}
          >
            <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor">
              <path d="M2 3h2v2H2zM2 7h2v2H2zM2 11h2v2H2zM6 3h8v2H6zM6 7h8v2H6zM6 11h8v2H6z" />
            </svg>
          </span>
          <span
            style={{
              flex: 'none',
              fontSize: 13,
              lineHeight: '24px',
              fontWeight: 500,
              color: 'var(--dsw-alias-label-primary)',
            }}
          >
            待办计划
          </span>
          <span
            role="status"
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              overflow: 'hidden',
              fontSize: 13,
              lineHeight: '20px',
              fontWeight: 400,
              color: 'var(--dsw-alias-label-tertiary)',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {progress}
          </span>
          <span
            aria-hidden={true}
            style={{
              width: 16,
              height: 16,
              display: 'grid',
              flex: 'none',
              placeItems: 'center',
              color: 'var(--dsw-alias-label-tertiary)',
            }}
          >
            <svg
              data-pstack-todo-chevron=""
              width={16}
              height={16}
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path d={collapsed ? 'M4 10L8 6L12 10' : 'M4 6L8 10L12 6'} />
            </svg>
          </span>
        </button>
        {!collapsed && (
          <ul
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              margin: 0,
              padding: 0,
              listStyle: 'none',
              maxHeight: 180,
              overflowY: 'auto',
            }}
          >
            {todos.map((item, index) => {
              const status = !busy && item.status === 'in_progress' ? 'paused' : item.status
              const label =
                status === 'completed'
                  ? '已完成'
                  : status === 'in_progress'
                    ? '进行中'
                    : status === 'paused'
                      ? '已暂停'
                      : '待处理'
              const ongoing = status === 'in_progress'
              return (
                <li
                  key={index}
                  data-status={status}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    minWidth: 0,
                    fontSize: 13,
                    lineHeight: '20px',
                    color: 'var(--dsw-alias-label-secondary)',
                  }}
                >
                  <span
                    role="img"
                    aria-label={label}
                    style={{ display: 'grid', flex: 'none', placeItems: 'center', width: 16, height: 16 }}
                  >
                    {status === 'paused' ? (
                      <span style={{ display: 'flex', gap: 2 }}>
                        <span style={{ width: 2, height: 6, background: 'var(--dsw-alias-label-tertiary)' }} />
                        <span style={{ width: 2, height: 6, background: 'var(--dsw-alias-label-tertiary)' }} />
                      </span>
                    ) : status === 'completed' ? (
                      <span
                        style={{
                          boxSizing: 'border-box',
                          display: 'grid',
                          placeItems: 'center',
                          width: 14,
                          height: 14,
                          borderRadius: '50%',
                          border: '1.5px solid var(--dsw-alias-state-success-primary)',
                          background: 'var(--dsw-alias-state-success-primary)',
                        }}
                      >
                        <svg
                          width={9}
                          height={9}
                          viewBox="0 0 16 16"
                          fill="none"
                          stroke="#fff"
                          strokeWidth={2}
                          aria-hidden={true}
                        >
                          <path d="M3 8L6.5 11.5L13 5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    ) : (
                      <span
                        style={{
                          boxSizing: 'border-box',
                          width: ongoing ? 14 : 6,
                          height: ongoing ? 14 : 6,
                          borderRadius: '50%',
                          border: ongoing ? '1.5px solid var(--dsw-alias-label-tertiary)' : 0,
                          background: ongoing
                            ? 'transparent'
                            : 'var(--dsw-alias-state-idle-primary, var(--dsw-alias-label-tertiary))',
                        }}
                      />
                    )}
                  </span>
                  <span
                    title={item.content}
                    style={{
                      flex: '1 1 auto',
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.content}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}
