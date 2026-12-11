import test from 'node:test'
import assert from 'node:assert/strict'
import { resend } from './resend.js'
const member = '00000000-0000-4000-8000-000000000001'
const last_sent = '2026-12-11T12:00:00Z'
const row = { email: 'agent@example.invalid', last_sent }
const body = { member, last_sent }
const now = Date.parse(last_sent) + 61000
test('only the stored address can receive a link and a new send timestamp is required', async () => {
  let sent = 0
  const send = async address => { assert.equal(address, row.email); sent++; return {} }
  const lookup = async id => id === member ? (sent ? { ...row, last_sent: new Date(now).toISOString() } : row) : null
  assert.equal((await resend(body, lookup, send, now))[0], 200)
  assert.equal((await resend(body, lookup, send, now))[0], 409)
  assert.equal(sent, 1)
  assert.equal((await resend(body, async () => row, send, now))[0], 502)
})
test('no sends for denied, malformed, retargeted, recent, or stale requests', async () => {
  const send = () => assert.fail('unexpected mail')
  for (const value of [null, {}, { ...body, email: 'other@example.invalid' }, { ...body, access_level: 'manager' }, { ...body, redirectTo: 'https://other.invalid' }]) {
    assert.equal((await resend(value, () => row, send, now))[0], 400)
  }
  assert.equal((await resend(body, () => null, send, now))[0], 403)
  assert.equal((await resend(body, () => row, send, now - 5000))[0], 429)
  assert.equal((await resend({ ...body, last_sent: 'old' }, () => row, send, now))[0], 409)
})
test('a mail limit response does not retry', async () => {
  let calls = 0
  const result = await resend(body, () => row, () => { calls++; return { error: { status: 429 } } }, now)
  assert.equal(result[0], 429)
  assert.equal(calls, 1)
})
