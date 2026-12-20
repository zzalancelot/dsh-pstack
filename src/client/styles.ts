export const S = {
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
    columnGap: 12,
    rowGap: 10,
    alignItems: 'center',
    maxWidth: 960,
    width: '100%',
    color: 'var(--dsw-alias-label-primary)',
    fontSize: 13,
    boxSizing: 'border-box',
  },
  intro: { gridColumn: '1 / -1', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, marginBottom: 2 },
  divider: { gridColumn: '1 / -1', height: 1, background: 'var(--dsw-alias-border-l1)', margin: '16px 0 8px' },
  sectionTitle: {
    gridColumn: '1 / -1',
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: 0,
    color: 'var(--dsw-alias-label-primary)',
  },
  name: { gridColumn: '1 / span 3', lineHeight: 1.25 },
  muted: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
  field: {
    boxSizing: 'border-box',
    width: '100%',
    height: 32,
    padding: '0 10px',
    fontSize: 13,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-label-primary)',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: 6,
    minWidth: 0,
    font: 'inherit',
  },
  provider: { gridColumn: '4 / span 3' },
  model: { gridColumn: '7 / span 4' },
  effort: { gridColumn: '11 / span 2' },
  cliName: { gridColumn: '1 / span 3', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
  cliPath: { gridColumn: '4 / span 7' },
  cliAction: { gridColumn: '11 / span 2', display: 'flex', justifyContent: 'flex-end' },
  addName: { gridColumn: '1 / span 3' },
  addPath: { gridColumn: '4 / span 7' },
  wide: { gridColumn: '4 / -1' },
  actions: {
    gridColumn: '1 / -1',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: 16,
  },
  dot: (ok: boolean) => ({
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
    background: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-idle-primary)',
  }),
  badge: {
    fontSize: 11,
    lineHeight: '16px',
    color: 'var(--dsw-alias-label-secondary)',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: 4,
    padding: '0 4px',
    flexShrink: 0,
  },
  primary: {
    background: 'var(--dsw-alias-brand-primary)',
    color: 'var(--dsw-alias-bg-base)',
    border: 0,
    borderRadius: 8,
    height: 32,
    padding: '0 18px',
    font: 'inherit',
    fontWeight: 500,
    cursor: 'pointer',
  },
  ghost: {
    whiteSpace: 'nowrap',
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: 8,
    height: 32,
    padding: '0 12px',
    font: 'inherit',
    cursor: 'pointer',
  },
} as const

export const SETTINGS_CSS = `
  .pstack-settings { container: pstack-settings / inline-size; width: 100%; }
  .pstack-settings button:disabled,.pstack-settings select:disabled { opacity: .55; cursor: default; }
  .pstack-settings button:hover:not(:disabled) { filter: brightness(.94); }
  .pstack-settings :is(button,input,select,summary):focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 3px; }
  .pstack-settings input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
  .pstack-settings summary { cursor: pointer; font-weight: 500; padding: 10px 0; }
  .pstack-settings details[open] > summary { margin-bottom: 8px; }
  .pstack-capability-field { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; min-width: 0; }
  .pstack-replace-row { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0,4fr) minmax(0,3fr) minmax(0,4fr) auto; gap: 8px 12px; align-items: center; }
  .pstack-role-row { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(12,minmax(0,1fr)); gap: 12px; align-items: center; }
  .pstack-pools { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 20px; }
  .pstack-pool { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  @container pstack-settings (max-width: 600px) {
    .pstack-settings :is(button,select,input:not([type=checkbox])) { min-height: 36px; }
    .pstack-replace-row { grid-template-columns: minmax(0,1fr) minmax(0,1fr) auto; gap: 8px; }
    .pstack-replace-row > div { grid-column: 1 / -1; }
    .pstack-role-row { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; padding: 8px 0; }
    .pstack-role-row > :first-child { grid-column: 1 / -1 !important; }
    .pstack-role-row > select { grid-column: auto !important; }
    .pstack-role-row > select:last-child { grid-column: 1 / -1 !important; }
    .pstack-pools { grid-template-columns: 1fr; gap: 20px; }
    .pstack-role-head { display: none !important; }
    .pstack-capability-field { grid-column: 1 / -1 !important; }
    .pstack-settings-grid > input { grid-column: 1 / -1 !important; }
    .pstack-settings-grid > select { grid-column: 1 / -1 !important; }
    .pstack-settings-grid > .pstack-setting-label { grid-column: 1 / -1 !important; }
  }
`

// Inlined: the shell serves this bundle from dsh-app://app, where a
// relative fetch or img src to the Host 404s. 14KB of base64 buys a
// face that cannot fail to load.
