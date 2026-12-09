import { assert, test } from 'orca/testing'
import { codexWindow, keychainService, parseAntigravityUsage, parseOrcaAntigravity, parseOrcaClaudeUsage, refreshIntervalMs } from './worker'
import { left, paceLeft, pool } from './usage-math'

test('pace and pool match the design numbers', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  const at = (h: number) => new Date(now + h * 3.6e6).toISOString()
  // 1h of a 5h window left: an even pace leaves 20%.
  assert.equal(paceLeft({ utilization: 53, resets_at: at(1) }, 5 * 3.6e6, now), 20)
  // 47% + 93% left -> pool 70%; the sooner reset (47% one) gives back 53/2 = 27%.
  assert.deepEqual(pool([{ utilization: 53, resets_at: at(2) }, { utilization: 7, resets_at: at(4) }], now), {
    left: 70,
    gain: 27,
    gainIn: '2h 0m'
  })
})

test('keychain item names match Claude Code', () => {
  assert.equal(keychainService(null), 'Claude Code-credentials')
  assert.match(keychainService('/x/home'), /^Claude Code-credentials-[0-9a-f]{8}$/)
})

test('codex windows convert epoch seconds to the shared shape', () => {
  assert.deepEqual(codexWindow({ used_percent: 74, reset_at: 1767225600 }), { utilization: 74, resets_at: '2026-01-01T00:00:00.000Z' })
  assert.equal(codexWindow(null), undefined)
})

test('parses agy usage JSON into model group rows', () => {
  const raw = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { window: 'weekly', remaining_fraction: 0.881, reset_time: '2026-12-14T12:13:16Z' },
              { window: '5h', remaining_fraction: 0.5315, reset_time: '2026-12-07T17:13:16Z' }
            ]
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-14T13:36:51Z' },
              { window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T18:36:51Z' }
            ]
          }
        ]
      }
    }
  })
  const rows = parseAntigravityUsage(raw)
  assert.ok(Array.isArray(rows))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, 'antigravity:gemini-models')
  assert.equal(rows[0].label, 'Gemini Models')
  assert.ok(typeof rows[0].usage !== 'string')
  assert.equal(left(rows[0].usage.fiveHour), 53)
  assert.equal(left(rows[0].usage.sevenDay), 88)
  assert.equal(rows[0].usage.fiveHour?.resets_at, '2026-12-07T17:13:16Z')
  assert.equal(rows[1].id, 'antigravity:claude-and-gpt-models')
  assert.ok(typeof rows[1].usage !== 'string')
  assert.equal(left(rows[1].usage.fiveHour), 0)
  assert.equal(left(rows[1].usage.sevenDay), 50)
})

test('parses agy sign-in and error states', () => {
  assert.equal(parseAntigravityUsage(JSON.stringify({ status: 'ERROR', error: 'Please sign in first' })), 'sign-in')
  assert.equal(parseAntigravityUsage('not json'), 'error')
})

test('parses Orca fallback Antigravity buckets', () => {
  const rows = parseOrcaAntigravity({
    status: 'ok',
    buckets: [
      { group: 'Gemini Models', windowMinutes: 10080, usedPercent: 12, resetsAt: 1767225600000 },
      { group: 'Gemini Models', windowMinutes: 300, usedPercent: 47, resetsAt: 1767225600000 }
    ]
  })
  assert.ok(Array.isArray(rows))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, 'Gemini Models')
  assert.ok(typeof rows[0].usage !== 'string')
  assert.equal(left(rows[0].usage.fiveHour), 53)
  assert.equal(left(rows[0].usage.sevenDay), 88)
  assert.equal(rows[0].usage.fiveHour?.resets_at, '2026-01-01T00:00:00.000Z')
  assert.equal(parseOrcaAntigravity({ status: 'unavailable', usageMetadata: { failureKind: 'missing-credentials' } }), 'sign-in')
})

test('refreshIntervalMs enforces manual, minimum, and default intervals', () => {
  assert.equal(refreshIntervalMs(0), null)
  assert.equal(refreshIntervalMs(1), 2 * 60_000)
  assert.equal(refreshIntervalMs(15), 15 * 60_000)
  assert.equal(refreshIntervalMs(undefined), 5 * 60_000)
  assert.equal(refreshIntervalMs('bad'), 5 * 60_000)
})

test('Orca Claude usage falls back per account', () => {
  const ok = (used: number) => ({ status: 'ok', session: { usedPercent: used, resetsAt: 0 }, weekly: { usedPercent: 10 } })
  const rl = {
    claude: { ...ok(46), usageMetadata: { authProvenance: 'profile:abc', readingAccount: { accountId: 'abc' } } },
    inactiveClaudeAccounts: [
      { accountId: 'claude-system-default', rateLimits: ok(20) },
      { accountId: 'dead', rateLimits: { status: 'error' } }
    ]
  }
  assert.deepEqual(parseOrcaClaudeUsage(rl, 'abc'), {
    fiveHour: { utilization: 46, resets_at: new Date(0).toISOString() },
    sevenDay: { utilization: 10, resets_at: undefined }
  })
  assert.equal((parseOrcaClaudeUsage(rl, 'system') as { fiveHour: { utilization: number } }).fiveHour.utilization, 20)
  assert.equal(parseOrcaClaudeUsage(rl, 'dead'), null)
  assert.equal(parseOrcaClaudeUsage(rl, 'missing'), null)
  // The system sign-in is active: Orca reports no account id, only a system provenance.
  const sys = { claude: { ...ok(5), usageMetadata: { authProvenance: 'system', readingAccount: { accountId: null } } } }
  assert.equal((parseOrcaClaudeUsage(sys, 'system') as { fiveHour: { utilization: number } }).fiveHour.utilization, 5)
})
