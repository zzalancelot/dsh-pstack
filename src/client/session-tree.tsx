import { BASE, React, ReactDOM } from './host'
import { fetchBody } from './http'
import { isRecord, isSessionId } from '../shared/contracts.mjs'

interface SessionRow {
  id: string
  displayTitle: string
  origin?: string
  blank?: boolean
  running?: boolean
  retainedBy?: { mainView?: number }
}
interface Store<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}
export interface Catalog { list: Store<{ ids: string[]; byId: Record<string, SessionRow> }> }
export interface Workspaces { list: Store<{ archivedSessionIds: string[]; items: { sessionIds: string[] }[] }> }
type Link = { sessionId: string; parentSessionId: string }

const hideEmptyGroup = '[data-sidebar-list-area] div:has(> [data-row-key="workspace:"]) { display:none !important }'
const css = `
[data-row-key^="session:"][data-pstack-nested] { display:none !important }
[data-sidebar-list-area] div:has(> [data-row-key="workspace:"]):has(> [data-row-key^="session:"][data-pstack-nested]):not(:has(> [data-row-key^="session:"]:not([data-pstack-nested]), > [data-row-key^="overflow:"])) { display:none }
.pstack-branch, .pstack-child {
  background:none; border:0; color:inherit; cursor:pointer; font:inherit; padding:0;
  display:flex; align-items:center; border-radius:var(--dsw-radius-md, 6px);
}
[data-row-key^="session:"]:has(> .pstack-branch) > span:first-child:is(:empty, :has(> [data-slot="sidebar.session.row.leading"])):not(:has([data-slot-item]:not(:empty))) { width:0 }
.pstack-branch { order:-1; flex:none; justify-content:center; width:20px; height:24px; margin-inline-start:-4px }
.pstack-branch:hover, .pstack-child:hover { background:var(--dsw-alias-fill-tertiary, #8882) }
.pstack-branch[aria-expanded=true] svg { transform:rotate(90deg) }
.pstack-children { margin:0 6px 2px calc(var(--dsh-workspace-indent, 0px) + 34px); border-inline-start:1px solid var(--dsw-alias-border-l1, #8884); padding-inline-start:6px }
.pstack-child { width:100%; height:26px; font-size:13px; padding:0 8px; gap:7px; color:var(--dsw-alias-label-secondary, inherit) }
.pstack-child[aria-current=true] { background:var(--dsw-alias-fill-secondary, #8883); color:var(--dsw-alias-label-primary, inherit) }
.pstack-child span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.pstack-child i { flex:none; width:6px; height:6px; background:var(--dsw-alias-accent-primary, #548de5); border-radius:50% }
`

// One subscription per sidebar, never one request per session row. Use
// catalog metadata only; opening a worker stays with native navigation.
export function sessionTree(catalog: Catalog, workspaces: Workspaces, open: (id: string) => void) {
  const listeners = new Set<() => void>()
  const expanded = new Set<string>()
  const style = document.createElement('style')
  let links: Link[] = []
  let rows = new Map<string, SessionRow[] | 'child'>()
  let members = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined
  function publish() {
    const { ids, byId } = catalog.list.getSnapshot()
    const { items, archivedSessionIds } = workspaces.list.getSnapshot()
    const archived = new Set(archivedSessionIds)
    const next = new Map<string, SessionRow[] | 'child'>()
    for (const { sessionId, parentSessionId } of links) {
      const row = byId[sessionId], parent = byId[parentSessionId]
      if (!row || row.blank || archived.has(sessionId)) continue
      // The native archive events arrive separately, and busy workers may finish later.
      if (archived.has(parentSessionId)) {
        next.set(sessionId, 'child')
        continue
      }
      if (!parent || parent.blank) continue
      const children = next.get(parentSessionId) ?? []
      if (children === 'child') continue
      children.push(row)
      next.set(parentSessionId, children)
      next.set(sessionId, 'child')
    }
    // A collapsed group has no mounted rows. Hide its header only if
    // every loose session is accounted for, including off-screen rows.
    const grouped = new Set(items.flatMap(item => item.sessionIds))
    const loose = ids.filter(id => {
      const row = byId[id]
      return row && !archived.has(id) && !grouped.has(id) && row.origin !== 'subagent' && row.origin !== 'side' &&
        (!row.blank || row.retainedBy?.mainView)
    })
    const hide = loose.length > 0 && loose.every(id => next.get(id) === 'child')
    const rules = hide ? css + hideEmptyGroup : css
    if (style.textContent !== rules) style.textContent = rules
    rows = next
    for (const notify of listeners) notify()
  }
  async function refresh() {
    request?.abort()
    const controller = request = new AbortController()
    try {
      const { data } = await fetchBody(BASE + '/session-links', { signal: controller.signal, cache: 'no-store' }, 10000)
      if (controller.signal.aborted || !data.ok || !Array.isArray(data.links)) return
      links = data.links.filter((link): link is Link =>
        isRecord(link) && isSessionId(link.sessionId) && isSessionId(link.parentSessionId) && link.sessionId !== link.parentSessionId)
      publish()
    } catch { /* Preserve native navigation when the host is unavailable. */ }
  }
  function update() {
    const { ids, byId } = catalog.list.getSnapshot()
    // The worker marker is saved before its first prompt. Observe the
    // blank-to-active transition as well as restored and new sessions.
    const idsNow = ids.filter(id => !byId[id]?.blank)
    if (idsNow.length !== members.size || idsNow.some(id => !members.has(id))) {
      members = new Set(idsNow)
      clearTimeout(timer)
      timer = setTimeout(refresh, 100)
    }
    publish()
  }
  function install() {
    style.textContent = css
    document.head.appendChild(style)
    const unsubscribe = catalog.list.subscribe(update)
    const stop = workspaces.list.subscribe(publish)
    update()
    return () => {
      clearTimeout(timer)
      request?.abort()
      unsubscribe()
      stop()
      style.remove()
    }
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  function SessionBranch({ sessionId }: { sessionId: string }) {
    const entry = React.useSyncExternalStore(subscribe, () => rows.get(sessionId))
    const marker = React.useRef<HTMLSpanElement>(null)
    const [row, setRow] = React.useState<HTMLElement | null>(null)
    const [group, setGroup] = React.useState<HTMLElement | null>(null)
    const [shown, setShown] = React.useState(() => expanded.has(sessionId))
    const parent = Array.isArray(entry)
    React.useLayoutEffect(() => {
      const element = marker.current?.closest<HTMLElement>('[data-row-key]')
      if (!element || element.dataset.rowKey !== 'session:' + sessionId) return
      if (entry === 'child') {
        element.dataset.pstackNested = ''
        return () => { delete element.dataset.pstackNested }
      }
      setRow(element)
      return () => setRow(null)
    }, [parent, entry === 'child', sessionId])
    // The native trailing slot disappears visually on hover. Portal the
    // toggle to the row and keep the list outside its click/drag target.
    React.useLayoutEffect(() => {
      if (!parent || !shown || !row?.parentElement) return
      const container = document.createElement('div')
      container.className = 'pstack-children'
      container.role = 'group'
      container.id = 'pstack-children-' + sessionId
      const place = () => {
        if (row.parentElement && row.nextSibling !== container) row.after(container)
      }
      place()
      const observer = new MutationObserver(place)
      observer.observe(row.parentElement, { childList: true })
      setGroup(container)
      return () => {
        observer.disconnect()
        container.remove()
        setGroup(null)
      }
    }, [parent, row, shown, sessionId])
    if (!entry || !ReactDOM?.createPortal) return null
    if (entry === 'child') return <span hidden ref={marker} />
    const label = (shown ? '收起' : '展开') + entry.length + ' 个子会话'
    return <>
      <span hidden ref={marker} />
      {row && ReactDOM.createPortal(
        <button type="button" className="pstack-branch" aria-expanded={shown} aria-label={label}
          aria-controls={group?.id} title={label} onClick={e => {
            e.stopPropagation()
            if (shown) expanded.delete(sessionId)
            else expanded.add(sessionId)
            setShown(!shown)
          }}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>, row)}
      {shown && group && ReactDOM.createPortal(entry.map(child =>
        <button key={child.id} type="button" className="pstack-child" title={child.displayTitle}
          aria-current={!!child.retainedBy?.mainView} onClick={e => { e.stopPropagation(); open(child.id) }}>
          {child.running && <i aria-label="执行中" />}<span>{child.displayTitle || child.id}</span>
        </button>), group)}
    </>
  }
  return { install, SessionBranch }
}
