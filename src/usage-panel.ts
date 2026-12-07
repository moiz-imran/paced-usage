// Codex, Claude, and Antigravity usage with pace markers, styled in Orca's native sidebar design language.
import { left, paceLeft, pool, resetIn, WINDOWS, type Row, type Snapshot, type Usage, type Window } from './usage-math'

declare const orca: {
  storage: { get(k: string): Promise<unknown>; onDidChange(h: (e: { key: string }) => void): unknown }
  plugin: { request(name: string, input?: unknown, opts?: { timeoutMs?: number }): Promise<unknown> }
}

const REFRESH_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`
const RESET_ICON = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>`

document.head.insertAdjacentHTML(
  'beforeend',
  `<style>
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    --usage-warn: #d97706;
    --usage-ok: color-mix(in srgb, var(--orca-foreground) 78%, transparent);
    --usage-track: color-mix(in srgb, var(--orca-foreground) 10%, transparent);
    --usage-hairline: color-mix(in srgb, var(--orca-border) 75%, transparent);
  }
  html.dark {
    --usage-warn: #f59e0b;
    --usage-ok: color-mix(in srgb, var(--orca-foreground) 82%, transparent);
    --usage-track: color-mix(in srgb, var(--orca-foreground) 11%, transparent);
  }
  body {
    margin: 0;
    padding: 12px 14px 16px;
    font: 12.5px/1.45 var(--orca-font-sans);
    color: var(--orca-foreground);
    background: var(--orca-background);
    -webkit-font-smoothing: antialiased;
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  .status {
    color: var(--orca-muted-foreground);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--orca-muted-foreground);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--orca-radius);
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .icon-btn:hover:not(:disabled) {
    color: var(--orca-foreground);
    background: var(--orca-accent);
  }
  .icon-btn:focus-visible {
    outline: 2px solid var(--orca-ring);
    outline-offset: 1px;
  }
  .icon-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .icon-btn.spinning svg {
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
  .section {
    padding-top: 12px;
    border-top: 1px solid var(--usage-hairline);
  }
  .section + .section {
    margin-top: 14px;
  }
  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }
  .section-title {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--orca-muted-foreground);
  }
  .pool {
    margin: -4px 0 10px;
    font-size: 11.5px;
    color: var(--orca-muted-foreground);
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
  }
  .pool b {
    color: var(--orca-foreground);
    font-weight: 500;
  }
  .item + .item {
    margin-top: 12px;
    padding-top: 11px;
    border-top: 1px solid color-mix(in srgb, var(--orca-border) 45%, transparent);
  }
  .item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .item-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--orca-foreground);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1;
    padding: 3px 6px;
    border-radius: 999px;
    color: var(--orca-muted-foreground);
    background: var(--orca-muted);
  }
  .badge.warn {
    color: var(--usage-warn);
    background: color-mix(in srgb, var(--usage-warn) 14%, transparent);
  }
  .badge.danger {
    color: var(--orca-destructive);
    background: color-mix(in srgb, var(--orca-destructive) 14%, transparent);
  }
  .meter-row + .meter-row {
    margin-top: 8px;
  }
  .meter-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 5px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .meter-left {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
  }
  .meter-label {
    color: var(--orca-muted-foreground);
  }
  .meter-pct {
    font-weight: 600;
    color: var(--orca-foreground);
  }
  .meter-pct.warn { color: var(--usage-warn); }
  .meter-pct.danger { color: var(--orca-destructive); }
  .meter-pace {
    color: var(--orca-muted-foreground);
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meter-reset {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    font-size: 11px;
    color: var(--orca-muted-foreground);
  }
  .track {
    position: relative;
    height: 6px;
    border-radius: 999px;
    background: var(--usage-track);
  }
  .fill {
    height: 100%;
    border-radius: 999px;
    background: var(--usage-ok);
    transition: width 180ms ease;
  }
  .fill.warn { background: var(--usage-warn); }
  .fill.danger { background: var(--orca-destructive); }
  .pace-tick {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 1.5px;
    border-radius: 1px;
    background: var(--orca-foreground);
    box-shadow: 0 0 0 1px var(--orca-background);
    pointer-events: none;
  }
  .footnote {
    margin: 16px 0 0;
    padding-top: 10px;
    border-top: 1px solid var(--usage-hairline);
    color: var(--orca-muted-foreground);
    font-size: 11px;
    line-height: 1.45;
  }
  .empty {
    margin: 0;
    color: var(--orca-muted-foreground);
    font-size: 12px;
  }
</style>`
)

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const root = document.body.appendChild(document.createElement('main'))
let snapshot: Snapshot | null = null
let refreshing = false

function toneClass(pct: number | null): '' | 'warn' | 'danger' {
  if (pct === null) return ''
  if (pct <= 5) return 'danger'
  if (pct <= 20) return 'warn'
  return ''
}

function windowRow(title: string, w: Window | undefined, ms: number) {
  const l = left(w)
  const pace = paceLeft(w, ms)
  const ahead = l !== null && pace !== null ? l - pace : null
  const paceText = ahead === null ? '' : ahead >= 0 ? `${ahead}% under pace` : `${-ahead}% over pace`
  const tone = toneClass(l)
  const fillWidth = l ?? 0
  return `<div class="meter-row" title="${esc(paceText)}">
    <div class="meter-meta">
      <span class="meter-left">
        <span class="meter-label">${title}</span>
        <span class="meter-pct ${tone}">${l ?? '?'}%</span>
        ${paceText ? `<span class="meter-pace">· ${esc(paceText)}</span>` : ''}
      </span>
      <span class="meter-reset">${RESET_ICON}${resetIn(w)}</span>
    </div>
    <div class="track" role="meter" aria-label="${title} ${l ?? 0}% left${paceText ? `, ${esc(paceText)}` : ''}" aria-valuenow="${l ?? 0}" aria-valuemin="0" aria-valuemax="100">
      <div class="fill ${tone}" style="width:${fillWidth}%"></div>
      ${pace === null ? '' : `<div class="pace-tick" style="left:calc(${pace}% - 0.75px)"></div>`}
    </div>
  </div>`
}

function statusBadge(usage: Usage): string {
  if (usage === 'sign-in') return `<span class="badge warn">Sign in</span>`
  if (usage === 'error') return `<span class="badge">Unavailable</span>`
  const s = left(usage.fiveHour)
  const w = left(usage.sevenDay)
  if (s === 0 || w === 0) return `<span class="badge danger">Limit reached</span>`
  if ((s !== null && s <= 15) || (w !== null && w <= 15)) return `<span class="badge warn">Low</span>`
  return ''
}

function accountRow(row: Row, hideHead = false) {
  const body =
    typeof row.usage === 'string'
      ? `<p class="empty">${row.usage === 'sign-in' ? 'Sign in needed — run it once on this account.' : 'Usage unavailable right now.'}</p>`
      : WINDOWS.map(({ key, title, ms }) => windowRow(title, (row.usage as Exclude<Usage, string>)[key], ms)).join('')
  return `<article class="item">
    ${hideHead ? '' : `<div class="item-head"><span class="item-name">${esc(row.label)}</span>${statusBadge(row.usage)}</div>`}
    ${body}
  </article>`
}

function pooledSummary(rows: Row[]) {
  if (rows.length < 2) return ''
  const parts = WINDOWS.map(({ key, title }) => {
    const p = pool(rows.map((r) => (typeof r.usage === 'string' ? undefined : r.usage[key])))
    return p ? `${title.toLowerCase()} <b>${p.left}%</b>${p.gainIn ? ` (+${p.gain}% in ${p.gainIn})` : ''}` : null
  }).filter(Boolean)
  return parts.length ? `<p class="pool">Pooled left: ${parts.join(' · ')}</p>` : ''
}

function sectionBlock(title: string, rows: Row[], showPool = false) {
  const singleSameName = rows.length === 1 && rows[0].label === title
  return `<section class="section">
    <div class="section-head">
      <h2 class="section-title">${esc(title)}</h2>
      ${singleSameName ? statusBadge(rows[0].usage) : ''}
    </div>
    ${showPool ? pooledSummary(rows) : ''}
    ${rows.map((r) => accountRow(r, singleSameName)).join('')}
  </section>`
}

function render() {
  if (!snapshot) {
    root.innerHTML = `<div class="topbar"><span class="status">Loading usage…</span><button id="refresh" class="icon-btn" title="Refresh usage" aria-label="Refresh usage">${REFRESH_ICON}</button></div>`
    root.querySelector('#refresh')!.addEventListener('click', refresh)
    return
  }
  const sections =
    (snapshot.codex?.length ? sectionBlock('Codex', snapshot.codex) : '') +
    (snapshot.rows.length ? sectionBlock('Claude', snapshot.rows, true) : '') +
    (snapshot.antigravity?.length ? sectionBlock('Antigravity', snapshot.antigravity) : '')
  const age = Math.round((Date.now() - snapshot.at) / 60000)
  const updated = `Updated ${age < 1 ? 'just now' : `${age}m ago`}${snapshot.stale ? ' · stale' : ''}`
  root.innerHTML = `<header class="topbar">
      <span class="status">${esc(updated)}</span>
      <button id="refresh" class="icon-btn${refreshing ? ' spinning' : ''}" title="Refresh usage" aria-label="Refresh usage"${refreshing ? ' disabled' : ''}>${REFRESH_ICON}</button>
    </header>
    ${sections}
    <p class="footnote">The vertical tick marks even pace across each window. Fill past the tick is under pace.</p>`
  root.querySelector('#refresh')!.addEventListener('click', refresh)
}

async function refresh() {
  if (refreshing) return
  refreshing = true
  render()
  await orca.plugin.request('usage.refresh', undefined, { timeoutMs: 60000 }).catch(() => {})
  refreshing = false
  await load()
}

async function load() {
  snapshot = ((await orca.storage.get('usageSnapshot')) as Snapshot | null) ?? null
  render()
}

orca.storage.onDidChange(({ key }) => {
  if (key === 'usageSnapshot') void load()
})
setInterval(render, 60_000)
void load()
