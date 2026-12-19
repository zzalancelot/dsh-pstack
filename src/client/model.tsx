import { React } from './host'

export const MODEL_NAME_CSS = `
  @keyframes pstack-model-name-scroll {
    0%, 15% { transform: translateX(0); }
    85%, 100% { transform: translateX(var(--pstack-name-offset)); }
  }
  .pstack-model-name-scroll { animation: pstack-model-name-scroll var(--pstack-name-duration) linear infinite alternate; }
  .pstack-model-name:hover .pstack-model-name-scroll { animation-play-state: paused; }
  @media (prefers-reduced-motion: reduce) { .pstack-model-name-scroll { animation: none; } }
  .pstack-mode-trigger { background: transparent; color: inherit; }
  /* DSH groups the right slot with the model picker before Send. Let
     their children participate in the same flex row as Send. */
  div:not([hidden]):has(.pstack-stop-all):has(~ button[aria-busy]) { display: contents; }
  .pstack-stop-all {
    display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; order: 1;
    height: 28px; padding: 0 9px; border-radius: 14px; white-space: nowrap;
    border: 1px solid #e2606040; background: #e2606014; cursor: pointer;
    color: var(--dsw-alias-state-danger-primary, #df5e5e); font: 600 12px/1 system-ui;
  }
  .pstack-stop-all:enabled:hover { background: #e2606029; border-color: #e2606080; }
  .pstack-stop-all:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  .pstack-stop-all:disabled { color: inherit; background: transparent; border-color: #8885; opacity: .55; cursor: default; }
  .pstack-mode-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption, currentColor); transition: transform 120ms ease; }
  .pstack-mode-chevron-open { transform: rotate(180deg); }
  @media (prefers-reduced-motion: reduce) { .pstack-mode-chevron { transition: none; } }
  @media (hover: hover) {
    .pstack-mode-trigger:hover {
      background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.18));
      color: var(--dsw-alias-label-secondary, inherit);
    }
  }
  .pstack-mode-trigger:focus-visible,
  .pstack-mode-trigger[aria-expanded="true"] {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.18));
    color: var(--dsw-alias-label-secondary, inherit);
  }
  .pstack-mode-trigger:focus-visible {
    outline: 2px solid var(--dsw-alias-brand-primary, #7daaff);
    outline-offset: -2px;
  }
`

export function ModelName({ label, route, content }: { label: string; route: string; content?: React.ReactNode }) {
  const [node, setNode] = React.useState<HTMLSpanElement | null>(null)
  const [distance, setDistance] = React.useState(0)
  React.useEffect(() => {
    if (!node?.firstElementChild) return
    const child = node.firstElementChild
    let alive = true
    const measure = () => {
      if (alive) setDistance(Math.max(0, child.scrollWidth - node.clientWidth))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    observer.observe(node.firstElementChild)
    document.fonts?.ready.then(measure)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [node, label])
  return (
    <span
      ref={setNode}
      className="pstack-model-name"
      title={route}
      style={{ flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap' }}
    >
      <span
        className={distance > 0 ? 'pstack-model-name-scroll' : undefined}
        style={{
          display: 'inline-block',
          '--pstack-name-offset': `-${distance}px`,
          '--pstack-name-duration': `${Math.max(4, distance / 24)}s`,
        }}
      >
        {content ?? label}
      </span>
    </span>
  )
}

// A local model-family mark; unknown routes keep a neutral fallback. Never
// infer execution from the configured role or load third-party logo URLs.
export function ModelLogo({ route }: { route?: string | undefined }) {
  const mark = !route
    ? '…'
    : /^cli:/.test(route)
      ? 'CLI'
      : /(?:^|\/)(?:gpt|o\d)/i.test(route)
        ? 'GPT'
        : /deepseek/i.test(route)
          ? 'DS'
          : /claude/i.test(route)
            ? 'CL'
            : /gemini/i.test(route)
              ? 'GE'
              : 'AI'
  return (
    <span
      role="img"
      aria-label={route ? `${route} 模型标识` : '等待实际模型信息'}
      title={route || '等待实际模型信息'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
        flexShrink: 0,
        borderRadius: 6,
        fontSize: mark.length > 2 ? 8 : 10,
        fontWeight: 700,
        background: 'var(--dsw-alias-background-secondary, #333)',
        color: 'var(--dsw-alias-label-primary)',
      }}
    >
      {mark}
    </span>
  )
}
