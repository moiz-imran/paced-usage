// Shared by the worker and the usage panel.
export type Window = { utilization?: number; resets_at?: string }
export type Usage = { fiveHour?: Window; sevenDay?: Window } | 'sign-in' | 'error'
export type Row = { id: string; label: string; usage: Usage }
export type Snapshot = { at: number; stale: boolean; rows: Row[]; codex?: Row[]; antigravity?: Row[] }

export const WINDOWS = [
  { key: 'fiveHour', title: 'Session', ms: 5 * 3.6e6 },
  { key: 'sevenDay', title: 'Weekly', ms: 7 * 24 * 3.6e6 }
] as const

export const left = (w?: Window) =>
  typeof w?.utilization === 'number' ? Math.max(0, Math.min(100, 100 - Math.round(w.utilization))) : null

/** Remaining % an even pace would leave now: 100 at the window's start, 0 at its reset. */
export function paceLeft(w: Window | undefined, windowMs: number, now = Date.now()): number | null {
  const reset = w?.resets_at ? Date.parse(w.resets_at) : NaN
  if (!Number.isFinite(reset)) return null
  return Math.max(0, Math.min(100, Math.round(((reset - now) / windowMs) * 100)))
}

export function resetIn(w?: Window, now = Date.now()): string {
  const ms = w?.resets_at ? Date.parse(w.resets_at) - now : NaN
  if (!(ms > 0)) return '?'
  const h = Math.floor(ms / 3.6e6)
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h > 0 ? `${h}h ${Math.floor((ms % 3.6e6) / 6e4)}m` : `${Math.ceil(ms / 6e4)}m`
}

/** Pool = average remaining over accounts with numbers; gain = what the pool gets back at the soonest reset. */
export function pool(windows: (Window | undefined)[], now = Date.now()) {
  const known = windows.filter((w) => left(w) !== null) as Window[]
  if (known.length === 0) return null
  const avg = Math.round(known.reduce((s, w) => s + left(w)!, 0) / known.length)
  const next = known
    .filter((w) => w.resets_at && Date.parse(w.resets_at) > now)
    .sort((a, b) => Date.parse(a.resets_at!) - Date.parse(b.resets_at!))[0]
  return { left: avg, gain: next ? Math.round((100 - left(next)!) / known.length) : 0, gainIn: next ? resetIn(next, now) : null }
}
