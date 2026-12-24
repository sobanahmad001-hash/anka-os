import test from 'node:test'
import assert from 'node:assert/strict'
import { moneyInput, tableRows, pdfRows, report, recommend } from './finance.js'
test('statement money is signed cents with exact validation', () => {
  assert.equal(moneyInput('($1,234.30)'), -123430)
  for (const bad of ['', '1.001', '1,2', '--5', 'NaN'])
    assert.throws(() => moneyInput(bad))
})
test('worksheet header detection and card signs, including refunds', () => {
  const grid = [
    ['Statement'],
    [],
    ['Date', 'Description', 'Amount'],
    ['09/02/2026', 'Example', '50.00'],
    ['09/03/2026', 'Example', '-4.00'],
  ]
  assert.deepEqual(
    tableRows(grid, true).map((r) => r.cents),
    [-5000, 400],
  )
  assert.throws(() => tableRows([...grid, ['09/31/2026', 'bad', '1']], true))
})
test('PDF sections, checks, card credits and year turnover', () => {
  const rows = pdfRows(
    [
      'Deposits and additions\n09/03 Deposit  30.00\nChecks paid\n71 ^ 09/08 $10.00\nElectronic withdrawals\n09/09 Example 15.00\nDaily ending balance\n09/10 $1.00',
    ],
    '2026-09',
    'Bank',
  )
  assert.deepEqual(
    rows.map((x) => x.cents),
    [3000, -1000, -1500],
  )
  const card = pdfRows(
    ['12/31 Example 9.10\n01/02/27* PAYMENT -$10.00\n01/02/27 Refund -$4.10'],
    '2027-01',
    'Card',
  )
  assert.equal(card[0].date, '2026-12-31')
  assert.deepEqual(
    card.map((x) => x.cents),
    [-910, 1000, 410],
  )
})
test('records without decisions stay out of P&L, transfers and partial allocations do not inflate expenses', () => {
  const rows = [
    { cents: 50000, category: 'Receipts', portion: 50000 },
    { cents: -900, category: 'Parts', portion: 700 },
    { cents: 200, category: 'Parts', portion: 200 },
    { cents: -10000, category: 'Outside P&L', portion: 0 },
    { cents: -9000 },
  ]
  const r = report([{ rows }])
  assert.deepEqual(
    [r.revenue, r.expense, r.net, r.pending],
    [50000, 500, 49500, 1],
  )
  assert.equal(
    recommend({ label: 'Sample', cents: -300, kind: 'Card' }, [
      { merchant: 'sample', category: 'Fuel', kind: 'Card' },
    ]),
    'Fuel',
  )
  assert.equal(
    recommend({ label: 'Sample', cents: 300, kind: 'Card' }, [
      { merchant: 'sample', category: 'Fuel', kind: 'Card' },
    ]),
    '',
  )
})
