import { fetchBody } from './http'
import type { ComposerProps } from './mode'
import { isRecord, isTaskModeResponse } from '../shared/contracts.mjs'
import { BASE, React, ReactDOM, h } from './host'
import { S } from './styles'
import { AVATAR_STILL, AVATAR, AVATAR_ORIGINAL } from './avatar'
import { readTyped, readGate, readRemembered, useBusy, useHostMode } from './mode'
import { ModelName, ModelLogo, MODEL_NAME_CSS } from './model'
import { TaskCenter, updateStop } from './tasks'

interface Menu {
  session: string
  viewportWidth: number
  anchor: number
  maxHeight: number
  top?: number
  bottom?: number
}
interface Save {
  pending: boolean
  lockedError?: boolean
  errorPollGeneration?: number
  visual?: boolean | undefined
  session?: string
}
interface MenuNodes {
  trigger: HTMLButtonElement | null
  popup: HTMLDivElement | null
  controller: AbortController | null
  rebound: number | null
}
interface Preview {
  session: string
  left: number
  top: number
  size: number
}

export function ModeMark(props: ComposerProps) {
  const typed = readTyped(props)
  const {
    mode: hostMode,
    lite,
    liteWait,
    execution,
    goalStatus,
    taskMode,
    taskWorker,
    taskModeAvailable,
    taskSwitchLocked,
    hostPollGeneration,
    blockIssuedPolls,
    setTaskMode,
  } = useHostMode(props, typed)
  const busy = useBusy(props)

  const gate = readGate()
  // Typing changes the mark immediately; polling confirms command completion.
  const newest = typed || hostMode || readRemembered(props)
  const active = newest === 'off' ? false : newest === 'on' ? true : gate === 'always'
  const pausedOnly = goalStatus?.canStop === false && goalStatus.paused > 0
  const showStop = active && taskMode && !taskWorker && (goalStatus?.canStop === true || pausedOnly)
  React.useEffect(() => {
    if (!props.sessionId || !showStop) return
    const id = props.sessionId
    updateStop(id, { visible: true, pausedOnly })
    return () => updateStop(id, { visible: false })
  }, [props.sessionId, showStop, pausedOnly])
  const working = busy || (!goalStatus && (execution?.participants?.length ?? 0) > 0)
  const showModels = working && !!(execution?.coordinator || execution?.participants?.length)
  const [modeNode, setModeNode] = React.useState<HTMLDivElement | null>(null)
  const [modeWidth, setModeWidth] = React.useState(0)
  const layoutEffect = React.useLayoutEffect ?? React.useEffect
  layoutEffect(() => {
    if (!modeNode) return
    const style = (node: Element) => window.getComputedStyle(node)
    const number = (value: string) => parseFloat(value) || 0
    const flexParent = (node?: Element | null) => {
      for (; node; node = node.parentElement)
        if (['flex', 'inline-flex'].includes(style(node).display)) return node
      return null
    }
    const group = flexParent(modeNode.parentElement),
      row = flexParent(group?.parentElement)
    const frame = row ?? group ?? modeNode.parentElement
    if (!frame) return
    const peers = row ? [...row.children].filter((node) => !node.contains(modeNode)) : []
    let alive = true
    const measure = () => {
      if (!alive || modeNode.isConnected === false) return
      const frameStyle = style(frame)
      const visiblePeers = peers.filter((node) => style(node).display !== 'none')
      // DOMRects use viewport pixels. Flex gaps, padding and the width we
      // assign use local CSS pixels, even when the host zooms its root.
      const bounds = frame.getBoundingClientRect()
      const scale = modeNode.currentCSSZoom ||
        ('offsetWidth' in frame && typeof frame.offsetWidth === 'number' && frame.offsetWidth ? bounds.width / frame.offsetWidth : 1)
      // Auto margins consume unused space and are not reserved controls.
      const reserved = visiblePeers.reduce((sum, node) => sum + node.getBoundingClientRect().width, 0)
      const spacing = number(frameStyle.columnGap) * visiblePeers.length +
        number(frameStyle.paddingRight) + number(frameStyle.borderRightWidth)
      const mark = modeNode.getBoundingClientRect()
      const trailing = row && group ? Math.max(0, group.getBoundingClientRect().right - mark.right) : 0
      const remaining = (bounds.right - mark.left - reserved - trailing) / scale - spacing
      setModeWidth(Math.max(0, Math.floor(remaining)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const node of new Set([frame, group, ...peers].filter((node) => node != null))) observer.observe(node)
    document.fonts?.ready.then(measure)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [modeNode])
  const [menu, setMenu] = React.useState<Menu | null>(null)
  const [save, setSave] = React.useState<Save>({ pending: false })
  const switchLocked = working || (taskModeAvailable !== false && (taskSwitchLocked || save.lockedError === true))
  const switchValue = save.session === props.sessionId && typeof save.visual === 'boolean' ? save.visual : taskMode
  React.useEffect(() => {
    setSave((previous) =>
      previous.lockedError && hostPollGeneration > (previous.errorPollGeneration ?? 0)
        ? { ...previous, lockedError: false }
        : previous,
    )
  }, [hostPollGeneration])
  const [menuNodes] = React.useState<MenuNodes>({ trigger: null, popup: null, controller: null, rebound: null })
  const menuOpen = !!(active && menu?.session === props.sessionId)
  React.useEffect(() => {
    setMenu(null)
    setSave({ pending: false })
    return () => {
      if (menuNodes.rebound !== null) clearTimeout(menuNodes.rebound)
      menuNodes.rebound = null
      menuNodes.controller?.abort()
      menuNodes.controller = null
    }
  }, [props.sessionId, active])
  React.useEffect(() => {
    if (!menuOpen) return
    menuNodes.popup?.querySelector?.<HTMLElement>('[role="switch"]')?.focus?.()
    const outside = (event: PointerEvent) => {
      if (
        !menuNodes.trigger?.contains(event.target as Node | null) &&
        !menuNodes.popup?.contains(event.target as Node | null)
      )
        setMenu(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(null)
        menuNodes.trigger?.focus?.()
      }
    }
    const close = () => setMenu(null)
    const scroll = (event: Event) => {
      if (event?.target && menuNodes.popup?.contains?.(event.target as Node | null)) return
      setMenu(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener?.('resize', close)
    window.addEventListener?.('scroll', scroll, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener?.('resize', close)
      window.removeEventListener?.('scroll', scroll, true)
    }
  }, [menuOpen])
  const toggleTaskMode = async () => {
    if (menuNodes.controller || save.pending || !props.sessionId || switchLocked) return
    const controller = new AbortController()
    menuNodes.controller = controller
    const started = Date.now(),
      target = !taskMode
    setSave({ pending: true, visual: target, session: props.sessionId })
    try {
      if (taskModeAvailable === false) throw new Error('Task mode unavailable')
      const { response, data } = await fetchBody(
        `${BASE}/task-mode`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session: props.sessionId, enabled: target }),
          signal: controller.signal,
        },
        8000,
      )
      if (!response.ok || !isTaskModeResponse(data) || data.session !== props.sessionId) {
        throw Object.assign(
          new Error(
            isRecord(data) ? String(data.reason ?? data.error ?? '保存失败，请重试') : '保存失败，请重试',
          ),
          { lockedError: response.status === 409 },
        )
      }
      if (!controller.signal.aborted) {
        setTaskMode(data.taskMode)
        setSave({ pending: false })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const lockedError = isRecord(error) && error.lockedError === true
        const failure = { lockedError, errorPollGeneration: lockedError ? blockIssuedPolls() : 0 }
        setSave((previous) => ({ ...previous, ...failure }))
        // Finish the opening transition before restoring the host's actual value.
        menuNodes.rebound = setTimeout(
          () => {
            menuNodes.rebound = null
            if (!controller.signal.aborted)
              setSave((previous) => ({ ...previous, pending: false, visual: undefined }))
            if (menuNodes.controller === controller) menuNodes.controller = null
          },
          Math.max(0, 200 - (Date.now() - started)),
        )
      }
    } finally {
      if (menuNodes.controller === controller && menuNodes.rebound === null) menuNodes.controller = null
    }
  }
  const [avatarPreview, setAvatarPreview] = React.useState<Preview | null>(null)
  const [avatarHover] = React.useState<{ node: HTMLElement | null; timer: number | null; inside: boolean }>({
    timer: null,
    node: null,
    inside: false,
  })
  const hideAvatar = () => {
    if (avatarHover.timer !== null) clearTimeout(avatarHover.timer)
    avatarHover.timer = null
    avatarHover.node = null
    avatarHover.inside = false
    setAvatarPreview(null)
  }
  React.useEffect(() => {
    hideAvatar()
    window.addEventListener?.('blur', hideAvatar)
    window.addEventListener?.('resize', hideAvatar)
    window.addEventListener?.('scroll', hideAvatar, true)
    return () => {
      if (avatarHover.timer !== null) clearTimeout(avatarHover.timer)
      avatarHover.timer = null
      avatarHover.inside = false
      avatarHover.node = null
      window.removeEventListener?.('blur', hideAvatar)
      window.removeEventListener?.('resize', hideAvatar)
      window.removeEventListener?.('scroll', hideAvatar, true)
    }
  }, [active, working, props.sessionId])
  const showAvatarLater = (event: React.MouseEvent<HTMLElement>) => {
    hideAvatar()
    if (!working || !active) return
    avatarHover.node = event.currentTarget
    avatarHover.inside = true
    avatarHover.timer = setTimeout(() => {
      avatarHover.timer = null
      const node = avatarHover.node
      if (!avatarHover.inside || !node || node.isConnected === false) return
      const rect = node.getBoundingClientRect()
      const width = window.innerWidth || 1024,
        height = window.innerHeight || 768
      const size = Math.max(0, Math.min(200, width - 16, height - 16))
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - size / 2, width - size - 8))
      const top =
        rect.top >= size + 10 ? rect.top - size - 10 : Math.max(8, Math.min(rect.bottom + 10, height - size - 8))
      setAvatarPreview({ session: props.sessionId, left, top, size })
    }, 5000)
  }
  if (!active) {
    // Only a confirmed session transition can show Lite. Keep all active-mode controls off.
    if (lite && !typed && liteWait) return (
      <span data-pstack-lite="" role="status" title={`等待 ${liteWait.file} 释放写锁，随后自动写入。停止当前操作可取消等待。`}
        style={{ ...S.muted, display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, whiteSpace: 'nowrap' }}>
        <span>Lite · 等待写锁</span>
        <span style={{ maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis' }}>{liteWait.file.split('/').pop()}</span>
        <span aria-live="off" style={{ fontVariantNumeric: 'tabular-nums' }}>{liteWait.seconds} 秒</span>
      </span>
    )
    return lite && !typed ? (
      <span data-pstack-lite="" title="已退出 pStack，按普通 DSH 会话运行" style={S.muted}>Lite</span>
    ) : null
  }
  const preview =
    working && avatarPreview?.session === props.sessionId ? (
      <div
        role="tooltip"
        aria-label="pstack 动画预览"
        style={{
          position: 'fixed',
          left: avatarPreview.left,
          top: avatarPreview.top,
          width: avatarPreview.size,
          height: avatarPreview.size,
          padding: 8,
          boxSizing: 'border-box',
          zIndex: 2147483647,
          pointerEvents: 'none',
          borderRadius: 14,
          background: 'var(--dsw-alias-background-primary, #202020)',
          border: '1px solid var(--dsw-alias-border-l1, #444)',
          boxShadow: '0 8px 32px rgba(0,0,0,.35)',
        }}
      >
        <img
          src={AVATAR_ORIGINAL}
          alt="pstack 原图动画预览"
          style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 0, display: 'block' }}
        />
      </div>
    ) : null
  const menuWidth = menuOpen ? Math.min(taskMode ? 430 : 260, Math.max(0, menu.viewportWidth - 16)) : 0
  const popup = menuOpen ? (
    <div
      role="dialog"
      aria-label="pstack 设置"
      data-pstack-mode-menu=""
      ref={(node) => {
        menuNodes.popup = node
      }}
      style={{
        position: 'fixed',
        left: Math.max(8, Math.min(menu.anchor, menu.viewportWidth - menuWidth - 8)),
        ...(menu.bottom !== undefined ? { bottom: menu.bottom } : { top: menu.top }),
        width: menuWidth,
        maxHeight: menu.maxHeight,
        overflowY: 'auto',
        boxSizing: 'border-box',
        padding: 6,
        borderRadius: 10,
        zIndex: 2147483646,
        fontSize: 13,
        color: 'var(--dsw-alias-label-primary, #eee)',
        background: 'var(--dsw-alias-bg-layer-2, #252525)',
        border: '1px solid var(--dsw-alias-border-l1, #414141)',
        boxShadow: '0 8px 28px rgba(0,0,0,.4)',
      }}
    >
      {taskWorker ? (
        <span style={S.muted}>当前为工作会话，由父会话调度</span>
      ) : (
        <button
          type="button"
          role="switch"
          aria-label="多会话任务模式"
          aria-checked={switchValue}
          aria-busy={save.pending}
          disabled={save.pending || !props.sessionId || switchLocked}
          onClick={toggleTaskMode}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            width: '100%',
            minHeight: 36,
            padding: '6px 8px',
            border: 0,
            borderRadius: 6,
            color: 'inherit',
            background: 'transparent',
            font: 'inherit',
            textAlign: 'left',
            cursor: save.pending ? 'wait' : switchLocked ? 'not-allowed' : 'pointer',
            opacity: save.pending || switchLocked ? 0.6 : 1,
          }}
        >
          <span>多会话任务模式</span>
          <span
            aria-hidden={true}
            style={{
              width: 30,
              height: 18,
              padding: 2,
              boxSizing: 'border-box',
              borderRadius: 10,
              flexShrink: 0,
              background: switchValue
                ? 'var(--dsw-alias-state-success-primary, #2f9e44)'
                : 'var(--dsw-alias-label-quaternary, #5a5a5a)',
            }}
          >
            <span
              style={{
                display: 'block',
                width: 14,
                height: 14,
                borderRadius: '50%',
                background: '#fff',
                transform: switchValue ? 'translateX(12px)' : 'translateX(0)',
                transition: 'transform 120ms ease',
              }}
            />
          </span>
        </button>
      )}
      {taskMode && !taskWorker && <TaskCenter key={props.sessionId} session={props.sessionId} />}
    </div>
  ) : null
  // Keep the avatar, chevron, gaps and padding accessible even when the
  // host needs to collapse its model picker to free up space.
  const markWidth = goalStatus ? Math.max(52, modeWidth) : modeWidth
  function goalSummary(width = Infinity) {
    if (!goalStatus) return ''
    const { active, paused, pending, failed, verified } = goalStatus
    const short = width < 200
    return [
      width >= 175 && (busy ? '执行中' : '可接单'),
      '后台 ' + active,
      paused && '已暂停 ' + paused,
      pending && (short ? '待批 ' : '待审批 ') + pending,
      failed && (short ? '失败 ' : '执行失败 ') + failed,
      (verified || width >= 270) && (short ? '通过 ' : '验收通过 ') + verified,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const status = goalStatus && goalSummary()
  return (
    <div
      title={status || '/pstack：多模型协作'}
      data-pstack-mode-mark=""
      ref={setModeNode}
      style={{
        display: 'flex',
        flex: '0 1 auto',
        width: showModels ? markWidth : 'auto',
        minWidth: 0,
        maxWidth: goalStatus ? markWidth : '100%',
        overflow: 'hidden',
        flexWrap: 'nowrap',
        whiteSpace: 'nowrap',
        alignItems: 'center',
        fontSize: 12,
        color: 'var(--dsw-alias-label-secondary)',
      }}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-label={`${status || (working ? '执行中' : '空闲中')} · pstack 设置`}
        data-pstack-mode-trigger=""
        className="pstack-mode-trigger"
        ref={(node) => {
          menuNodes.trigger = node
        }}
        style={{
          display: 'flex',
          flex: showModels ? '1 1 auto' : '0 1 auto',
          minWidth: 0,
          width: showModels ? '100%' : 'auto',
          boxSizing: 'border-box',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textAlign: 'left',
          alignItems: 'center',
          gap: 6,
          font: 'inherit',
          border: 0,
          borderRadius: 6,
          padding: '2px 4px',
          cursor: 'pointer',
        }}
        onClick={(event) => {
          if (menuOpen) {
            setMenu(null)
            return
          }
          const rect = event.currentTarget.getBoundingClientRect()
          const width = window.innerWidth || 1024,
            height = window.innerHeight || 768
          setMenu({
            session: props.sessionId,
            viewportWidth: width,
            anchor: rect.left,
            ...(rect.top >= 88
              ? { bottom: height - rect.top + 6, maxHeight: Math.max(0, rect.top - 14) }
              : { top: rect.bottom + 6, maxHeight: Math.max(0, height - rect.bottom - 14) }),
          })
        }}
      >
        <span
          title=""
          onMouseEnter={showAvatarLater}
          onMouseLeave={hideAvatar}
          style={{ display: 'inline-flex', width: 18, height: 18, flexShrink: 0 }}
        >
          <img
            key="face"
            src={working ? AVATAR : AVATAR_STILL}
            alt={working ? 'pstack 任务执行中' : 'pstack 已开启'}
            style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
          />
        </span>
        {goalStatus ? (
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {goalSummary(markWidth)}
          </span>
        ) : working ? (
          '执行中'
        ) : (
          '空闲中'
        )}
        <svg
          width={14}
          height={14}
          viewBox="1 1 14 14"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`pstack-mode-chevron${menuOpen ? ' pstack-mode-chevron-open' : ''}`}
          data-pstack-mode-chevron=""
          style={{ flexShrink: 0 }}
        >
          <path d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6" />
        </svg>
        {showModels ? (
          <ModelName
            label={[
              execution?.coordinator ?? '',
              ...(execution?.participants ?? []).map((agent) => `${agent.id}:${agent.label}:${agent.route}`),
            ].join('|')}
            route={[
              execution?.coordinator ? `协调 · ${execution.coordinator}` : '',
              ...(execution?.participants ?? []).map(
                (agent) => `${agent.label} · ${agent.route || '等待模型信息'}`,
              ),
            ]
              .filter(Boolean)
              .join('；')}
            content={h(
              'span',
              {
                'data-pstack-execution-line': '',
                style: { display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' },
              },
              execution?.coordinator ? (
                <span
                  title={execution.coordinator}
                  style={{ flexShrink: 0 }}
                >{`协调 · ${execution.coordinator.split('/').slice(1).join('/')}`}</span>
              ) : null,
              ...(execution?.participants ?? []).map((agent) => (
                <span
                  key={agent.id}
                  title={agent.route || '等待实际模型信息'}
                  style={{ display: 'inline-flex', flexShrink: 0, alignItems: 'center', gap: 4 }}
                >
                  <ModelLogo route={agent.route} />
                  {`${agent.label} · ${agent.route ? agent.route.replace(/^[^/]+\//, '') : '等待模型信息'}`}
                </span>
              )),
            )}
          />
        ) : null}
      </button>
      {preview && ReactDOM?.createPortal && document.body
        ? ReactDOM.createPortal(preview, document.body)
        : preview}
      {popup && ReactDOM?.createPortal && document.body ? ReactDOM.createPortal(popup, document.body) : popup}
      <style>{MODEL_NAME_CSS}</style>
    </div>
  )
}
