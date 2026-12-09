// Fetches remaining 5-hour and weekly usage for Claude, Codex, and Antigravity
// and stores a snapshot for the Usage panel.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { type Row, type Snapshot, type Usage, type Window } from './usage-math'

export type { Row, Snapshot, Usage, Window }
export type Account = { id: string; label: string; home: string | null } // home null = ~/.claude

const ORCA_CLI = process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca'

// Claude Code names a config dir's Keychain item with a sha256 prefix of the dir; the system login has none.
export const keychainService = (home: string | null) =>
  home ? `Claude Code-credentials-${createHash('sha256').update(home.normalize('NFC')).digest('hex').slice(0, 8)}` : 'Claude Code-credentials'

// Orca's storage accepts strict JSON only, so drop `undefined` fields before writing.
const toJson = <T>(v: T): T => JSON.parse(JSON.stringify(v))

const run = (cmd: string, args: string[], timeout = 10000) =>
  new Promise<string>((res, rej) => execFile(cmd, args, { timeout }, (e, out) => (e ? rej(e) : res(out))))

async function readToken(home: string | null): Promise<string | null> {
  // Read-only: never refreshes the token, so Claude Code's own login is never rotated under it.
  const raw = await run('security', ['find-generic-password', '-s', keychainService(home), '-w']).catch(() =>
    readFile(join(home ?? join(homedir(), '.claude'), '.credentials.json'), 'utf8').catch(() => null)
  )
  try {
    return raw ? JSON.parse(raw).claudeAiOauth?.accessToken ?? null : null
  } catch {
    return null
  }
}

async function fetchClaudeUsage(home: string | null): Promise<Usage> {
  const token = await readToken(home)
  if (!token) return 'sign-in'
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'claude-code/2.1.0' },
      signal: AbortSignal.timeout(10000)
    })
    if (r.status === 401) return 'sign-in'
    if (!r.ok) return 'error'
    const d = await r.json()
    return { fiveHour: d.five_hour, sevenDay: d.seven_day }
  } catch {
    return 'error'
  }
}

// Codex: the ChatGPT usage endpoint Orca's own Codex meter reads, with the token from ~/.codex/auth.json.
async function fetchCodexUsage(): Promise<Usage> {
  let tokens: { access_token?: string; account_id?: string } | undefined
  try {
    tokens = JSON.parse(await readFile(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json'), 'utf8')).tokens
  } catch {
    return 'sign-in'
  }
  if (!tokens?.access_token) return 'sign-in'
  try {
    const r = await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'User-Agent': 'codex-cli',
        'OpenAI-Beta': 'codex-1',
        originator: 'Codex Desktop',
        ...(tokens.account_id ? { 'ChatGPT-Account-Id': tokens.account_id } : {})
      },
      signal: AbortSignal.timeout(10000)
    })
    if (r.status === 401) return 'sign-in'
    if (!r.ok) return 'error'
    const rl = (await r.json()).rate_limit ?? {}
    return { fiveHour: codexWindow(rl.primary_window), sevenDay: codexWindow(rl.secondary_window) }
  } catch {
    return 'error'
  }
}

export const codexWindow = (w?: { used_percent?: number; reset_at?: number } | null): Window | undefined =>
  w ? { utilization: w.used_percent, resets_at: typeof w.reset_at === 'number' ? new Date(w.reset_at * 1000).toISOString() : undefined } : undefined

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

type AgyBucket = { window?: string; remaining_fraction?: number; reset_time?: string }
type AgyGroup = { name?: string; buckets?: AgyBucket[] }

function agyWindow(b?: AgyBucket): Window | undefined {
  if (!b || typeof b.remaining_fraction !== 'number') return undefined
  return {
    utilization: Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100)),
    resets_at: typeof b.reset_time === 'string' ? b.reset_time : undefined
  }
}

/** Parses `agy usage --json` output into one Row per model group. */
export function parseAntigravityUsage(raw: string): Row[] | 'sign-in' | 'error' {
  try {
    const data = JSON.parse(raw)
    if (data?.status && data.status !== 'SUCCESS') {
      const msg = String(data.error ?? data.response ?? '').toLowerCase()
      return /sign.?in|log.?in|auth|credential/.test(msg) ? 'sign-in' : 'error'
    }
    const groups: AgyGroup[] = data?.command?.data?.groups ?? []
    const rows: Row[] = []
    for (const g of groups) {
      if (!g.name || !Array.isArray(g.buckets)) continue
      const fiveHour = agyWindow(g.buckets.find((b) => b.window === '5h'))
      const sevenDay = agyWindow(g.buckets.find((b) => b.window === 'weekly'))
      if (!fiveHour && !sevenDay) continue
      rows.push({
        id: `antigravity:${slug(g.name)}`,
        label: g.name,
        usage: { fiveHour, sevenDay }
      })
    }
    return rows.length > 0 ? rows : 'error'
  } catch {
    return 'error'
  }
}

type OrcaRateLimitWindow = { usedPercent?: number; windowMinutes?: number; resetsAt?: number | null }
type OrcaAntigravityBucket = OrcaRateLimitWindow & { group?: string; name?: string }
type OrcaAntigravityRateLimits = {
  status?: string
  session?: OrcaRateLimitWindow | null
  weekly?: OrcaRateLimitWindow | null
  buckets?: OrcaAntigravityBucket[]
  usageMetadata?: { failureKind?: string }
}

const orcaWindow = (w?: OrcaRateLimitWindow | null): Window | undefined =>
  w && typeof w.usedPercent === 'number'
    ? {
        utilization: w.usedPercent,
        resets_at: typeof w.resetsAt === 'number' ? new Date(w.resetsAt).toISOString() : undefined
      }
    : undefined

/** Fallback parser for `orca account list --json` -> `result.rateLimits.antigravity`. */
export function parseOrcaAntigravity(rl?: OrcaAntigravityRateLimits | null): Row[] | 'sign-in' | 'error' {
  if (!rl) return 'error'
  if (rl.status !== 'ok') {
    return rl.usageMetadata?.failureKind === 'missing-credentials' ? 'sign-in' : 'error'
  }
  if (Array.isArray(rl.buckets) && rl.buckets.length > 0) {
    const grouped = new Map<string, { fiveHour?: Window; sevenDay?: Window }>()
    for (const b of rl.buckets) {
      const name = b.group || 'Antigravity'
      const entry = grouped.get(name) ?? {}
      if (b.windowMinutes === 300) entry.fiveHour = orcaWindow(b)
      else if (b.windowMinutes === 10080) entry.sevenDay = orcaWindow(b)
      grouped.set(name, entry)
    }
    const rows: Row[] = []
    for (const [name, usage] of grouped) {
      if (!usage.fiveHour && !usage.sevenDay) continue
      rows.push({ id: `antigravity:${slug(name)}`, label: name, usage })
    }
    if (rows.length > 0) return rows
  }
  const fiveHour = orcaWindow(rl.session)
  const sevenDay = orcaWindow(rl.weekly)
  if (!fiveHour && !sevenDay) return 'error'
  return [{ id: 'antigravity', label: 'Antigravity', usage: { fiveHour, sevenDay } }]
}

type OrcaClaudeRateLimits = {
  status?: string
  session?: OrcaRateLimitWindow | null
  weekly?: OrcaRateLimitWindow | null
  updatedAt?: number
  usageMetadata?: { authProvenance?: string; readingAccount?: { accountId?: string | null } | null }
}
type OrcaRateLimits = {
  claude?: OrcaClaudeRateLimits | null
  inactiveClaudeAccounts?: { accountId?: string; rateLimits?: OrcaClaudeRateLimits | null }[]
  antigravity?: OrcaAntigravityRateLimits | null
}

// Orca names the system sign-in `claude-system-default`. This plugin names it `system`.
const ORCA_SYSTEM_ACCOUNT = 'claude-system-default'

/**
 * Orca's own usage for one Claude account, or null when Orca has none.
 * Orca refreshes tokens, so this covers accounts whose stored token has expired.
 */
export function parseOrcaClaudeUsage(rl: OrcaRateLimits | null | undefined, accountId: string): Usage | null {
  const orcaId = accountId === 'system' ? ORCA_SYSTEM_ACCOUNT : accountId
  const active = rl?.claude
  const meta = active?.usageMetadata
  const activeId = meta?.readingAccount?.accountId ?? (meta?.authProvenance === 'system' ? ORCA_SYSTEM_ACCOUNT : null)
  const limits =
    activeId === orcaId ? active : rl?.inactiveClaudeAccounts?.find((a) => a.accountId === orcaId)?.rateLimits
  if (limits?.status !== 'ok') return null
  const fiveHour = orcaWindow(limits.session)
  const sevenDay = orcaWindow(limits.weekly)
  return fiveHour || sevenDay ? { fiveHour, sevenDay } : null
}

const loadOrcaRateLimits = async (): Promise<OrcaRateLimits | null> => {
  try {
    return JSON.parse(await run(ORCA_CLI, ['account', 'list', '--json'], 15000))?.result?.rateLimits ?? null
  } catch {
    return null
  }
}

async function resolveAgyCli(): Promise<string> {
  if (process.env.AGY_CLI_COMMAND) return process.env.AGY_CLI_COMMAND
  const localBin = join(homedir(), '.local', 'bin', 'agy')
  try {
    await access(localBin)
    return localBin
  } catch {
    return 'agy'
  }
}

async function fetchAntigravityUsage(orcaRateLimits: () => Promise<OrcaRateLimits | null>): Promise<Row[] | 'sign-in' | 'error'> {
  try {
    const agy = await resolveAgyCli()
    const out = await run(agy, ['usage', '--json'], 15000)
    const parsed = parseAntigravityUsage(out)
    if (parsed !== 'error') return parsed
  } catch {
    // Fall back to Orca's cached Antigravity rate limits below.
  }
  const rl = await orcaRateLimits()
  return rl ? parseOrcaAntigravity(rl.antigravity) : 'error'
}

async function loadAccounts(): Promise<Account[]> {
  const out = await run(ORCA_CLI, ['account', 'list', '--agent', 'claude', '--json'], 15000)
  const c = JSON.parse(out).result
  const sys: string = c.systemDefaultHome
  return [
    {
      id: 'system',
      label: 'Claude',
      home: !sys || sys === join(homedir(), '.claude') ? null : sys
    },
    ...c.accounts.map((a: { id: string; displayName?: string; email: string; home: string }) => ({
      id: a.id,
      label: a.displayName || a.email,
      home: a.home
    }))
  ]
}

export const DEFAULT_REFRESH_MINUTES = 5
export const MIN_REFRESH_MINUTES = 2

export function refreshIntervalMs(minutes: unknown): number | null {
  if (minutes === undefined || minutes === null || minutes === '') return DEFAULT_REFRESH_MINUTES * 60_000
  const n = typeof minutes === 'number' ? minutes : Number(minutes)
  if (!Number.isFinite(n)) return DEFAULT_REFRESH_MINUTES * 60_000
  if (n <= 0) return null
  return Math.max(MIN_REFRESH_MINUTES, n) * 60_000
}

let timer: ReturnType<typeof setInterval> | undefined
export function deactivate(): void {
  clearInterval(timer)
  timer = undefined
}

export default function activate(orca: OrcaWorkerApi): void {
  let accounts: Account[] = []

  const ready = orca.storage.get('accounts').then((a) => {
    accounts = (a as Account[] | null) ?? []
  })

  const refreshAccounts = async () => {
    try {
      accounts = await loadAccounts()
      await orca.storage.set('accounts', toJson(accounts))
    } catch (e) {
      orca.log(`could not list accounts with ${ORCA_CLI}: ${e}`)
    }
  }

  let usageBusy = false
  async function showUsage() {
    if (usageBusy) return
    usageBusy = true
    try {
      const [lastGoodRaw, prevSnapshotRaw] = await Promise.all([
        orca.storage.get('lastUsage'),
        orca.storage.get('usageSnapshot')
      ])
      const lastGood = ((lastGoodRaw as Record<string, Usage> | null) ?? {})
      const prevSnapshot = prevSnapshotRaw as Snapshot | null
      let stale = false
      // Read Orca's rate limits at most once per poll, and only when a fallback needs them.
      let orcaPromise: Promise<OrcaRateLimits | null> | undefined
      const orcaRateLimits = () => (orcaPromise ??= loadOrcaRateLimits())

      const [claudeRows, codexRaw, agyRaw] = await Promise.all([
        Promise.all(
          accounts.map(async (a) => {
            let usage = await fetchClaudeUsage(a.home)
            if (typeof usage === 'string') usage = parseOrcaClaudeUsage(await orcaRateLimits(), a.id) ?? usage
            if (usage === 'error' && lastGood[a.id]) [usage, stale] = [lastGood[a.id], true]
            else if (typeof usage !== 'string') lastGood[a.id] = usage
            return { id: a.id, label: a.label, usage }
          })
        ),
        fetchCodexUsage(),
        fetchAntigravityUsage(orcaRateLimits)
      ])

      let codex = codexRaw
      if (codex === 'error' && lastGood.codex) [codex, stale] = [lastGood.codex, true]
      else if (typeof codex !== 'string') lastGood.codex = codex

      let antigravity: Row[]
      if (Array.isArray(agyRaw)) {
        antigravity = agyRaw
        for (const r of agyRaw) {
          if (typeof r.usage !== 'string') lastGood[r.id] = r.usage
        }
      } else if (agyRaw === 'error' && prevSnapshot?.antigravity?.some((r) => typeof r.usage !== 'string')) {
        antigravity = prevSnapshot.antigravity
        stale = true
      } else {
        antigravity = [{ id: 'antigravity', label: 'Antigravity', usage: agyRaw }]
      }

      await orca.storage.set('lastUsage', toJson(lastGood))
      const snapshot: Snapshot = {
        at: Date.now(),
        stale,
        rows: claudeRows,
        codex: [{ id: 'codex', label: 'Codex', usage: codex }],
        antigravity
      }
      await orca.storage.set('usageSnapshot', toJson(snapshot))
    } catch (e) {
      orca.log(`usage update failed: ${e}`)
    } finally {
      usageBusy = false
    }
  }

  const schedulePolling = async () => {
    clearInterval(timer)
    timer = undefined
    const val = await orca.settings.get('refreshIntervalMinutes').catch(() => DEFAULT_REFRESH_MINUTES)
    const ms = refreshIntervalMs(val)
    if (ms !== null) timer = setInterval(() => void showUsage(), ms)
  }

  void ready.then(refreshAccounts).then(showUsage)
  void schedulePolling()
  orca.settings.onDidChange(({ key }) => {
    if (key === 'refreshIntervalMinutes') void schedulePolling()
  })

  const refreshUsage = async () => {
    await refreshAccounts()
    await showUsage()
  }

  async function resolvePluginKey(): Promise<string> {
    try {
      const out = await run(ORCA_CLI, ['plugin', 'list', '--json'], 5000)
      const plugins = (JSON.parse(out)?.result?.plugins ?? []) as { pluginKey?: string }[]
      const match = plugins.find((p) => p.pluginKey?.endsWith('.paced-usage'))
      if (match?.pluginKey) return match.pluginKey
    } catch {
      // Fall back to the local dev plugin key.
    }
    return 'local.paced-usage'
  }

  orca.panels.handle('usage.refresh', refreshUsage)
  orca.commands.register('refresh-usage', async () => {
    const key = await resolvePluginKey()
    void run(ORCA_CLI, ['plugin', 'open', key, '--panel', 'usage']).catch((e) => orca.log(`open panel: ${e}`))
    await refreshUsage()
    return 'Paced Usage refreshed.'
  })
}
