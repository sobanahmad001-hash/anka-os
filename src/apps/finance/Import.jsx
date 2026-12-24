import { useState } from 'react'
import { moneyInput, usd } from '../../data/finance'

function movement(row) {
  const cents = moneyInput(row.amount)
  if (!row.date || !row.label.trim() || !cents)
    throw Error('Each movement needs a date, description and nonzero amount.')
  return { date: row.date, label: row.label.trim(), ref: row.ref, cents }
}
export default function Import({ month, send, files }) {
  const [draft, setDraft] = useState(null),
    [error, setError] = useState(''),
    [progress, setProgress] = useState(''),
    [kind, setKind] = useState('Bank')
  const [opening, open] = useState(''),
    [closing, close] = useState(''),
    [account, name] = useState('')
  async function extract(e) {
    e.preventDefault()
    setError('')
    const form = new FormData(e.currentTarget)
    try {
      setProgress('Reading file…')
      const { readStatement } = await import('./read')
      const data = await readStatement(
        form.get('statement'),
        month,
        kind,
        form.get('reverse') === 'yes',
        form.get('range').trim(),
        Number(form.get('rotate')),
        setProgress,
      )
      setDraft({
        ...data,
        rows: data.rows.map((r) => ({
          ...r,
          amount: (r.cents / 100).toFixed(2),
        })),
      })
    } catch (e) {
      setError(e.message || 'Unable to read the file. Try a CSV export.')
    } finally {
      setProgress('')
    }
  }
  function replace(i, field, value) {
    const rows = draft.rows.slice()
    if (field) rows[i] = { ...rows[i], [field]: value }
    else rows.splice(i, 1)
    setDraft({ ...draft, rows })
  }
  let rows = [],
    gap = null
  try {
    if (draft) {
      rows = draft.rows.map(movement)
      gap =
        moneyInput(opening) +
        rows.reduce((s, r) => s + r.cents, 0) -
        moneyInput(closing)
    }
  } catch {
    gap = null
  }
  function save(e) {
    e.preventDefault()
    if (gap !== 0 || !rows.length) return
    send(
      'import',
      {
        ...draft,
        account,
        open: moneyInput(opening),
        close: moneyInput(closing),
        rows,
      },
      'Review',
    )
  }
  const duplicate = files.some(
    (f) => f.hash === draft?.hash && f.section === draft?.section,
  )
  return (
    <article>
      <h2>Import statement</h2>
      <p>
        Use one account at a time. This device reads the file. Only the
        confirmed rows, balances and source references are saved. Keep the
        original for your records.
      </p>
      {!draft ? (
        <form onSubmit={extract}>
          <fieldset disabled={!!progress} className="fg">
            <label>
              Account type
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option>Bank</option>
                <option>Card</option>
              </select>
            </label>
            <label>
              PDF, XLSX or CSV
              <input
                name="statement"
                type="file"
                accept=".pdf,.xlsx,.csv"
                required
              />
            </label>
            <label>
              PDF pages, optional
              <input
                name="range"
                pattern="[1-9][0-9]*(\x2d[1-9][0-9]*)?"
                placeholder="2-5"
              />
            </label>
            <label>
              Scan rotation
              <select name="rotate">
                <option value="0">As printed</option>
                <option value="90">90° clockwise</option>
                <option value="270">90° left</option>
                <option value="180">180°</option>
              </select>
            </label>
            <label>
              Spreadsheet amount signs
              <select
                key={kind}
                name="reverse"
                defaultValue={kind === 'Card' ? 'yes' : 'no'}
              >
                <option value="yes">Purchases positive</option>
                <option value="no">Purchases negative</option>
              </select>
            </label>
            <button className="solid">{progress || 'Read statement'}</button>
          </fieldset>
          <p>
            Up to 32 MB and 25 PDF pages per section. Use the first Excel sheet
            with Date, Description and Amount, or separate Debit and Credit
            columns. Only select the pages for this account. Scanned pages may
            need corrections.
          </p>
        </form>
      ) : (
        <form onSubmit={save}>
          <h3>
            {draft.source} · {draft.kind} · {draft.rows.length} movements
          </h3>
          <p>
            Check signs, dates and totals against the original. Enter card debt
            and purchases as negatives, payments received and refunds as
            positives. Remove summaries and overlapping export rows. The opening
            and closing balances must cover exactly these movements.
          </p>
          <div className="fg">
            <label>
              Account alias
              <input
                value={account}
                required
                maxLength={65}
                placeholder="Operating • last four"
                onChange={(e) => name(e.target.value)}
              />
            </label>
            <label>
              Opening USD
              <input
                required
                value={opening}
                onChange={(e) => open(e.target.value)}
              />
            </label>
            <label>
              Closing USD
              <input
                required
                value={closing}
                onChange={(e) => close(e.target.value)}
              />
            </label>
          </div>
          <div className="fscroll">
            {draft.rows.map((r, i) => (
              <div key={i} className="fline">
                <small>{r.ref}</small>
                <input
                  aria-label="Date"
                  type="date"
                  required
                  value={r.date}
                  onChange={(e) => replace(i, 'date', e.target.value)}
                />
                <input
                  aria-label="Description"
                  maxLength={220}
                  required
                  value={r.label}
                  onChange={(e) => replace(i, 'label', e.target.value)}
                />
                <input
                  aria-label="Signed amount"
                  required
                  value={r.amount}
                  onChange={(e) => replace(i, 'amount', e.target.value)}
                />
                <button type="button" onClick={() => replace(i)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
          {!draft.rows.length && (
            <p role="alert">
              No movements. Try another page range, correct the rotation, enter
              rows from the source or use CSV.
            </p>
          )}
          <div className="flexfin">
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  rows: [
                    ...draft.rows,
                    {
                      date: month + '-01',
                      label: '',
                      amount: '',
                      ref: 'Manual',
                    },
                  ],
                })
              }
            >
              Add row
            </button>
            <button type="button" onClick={() => setDraft(null)}>
              Start over
            </button>
            <strong>
              {gap === null ? 'Complete all fields' : 'Difference ' + usd(gap)}
            </strong>
          </div>
          {duplicate && (
            <p role="alert">This file section is already in this month.</p>
          )}
          <label className="fc">
            <input type="checkbox" required /> I checked every row and the
            balances against the source.
          </label>
          <button
            disabled={duplicate || gap !== 0 || !rows.length}
            className="solid"
          >
            Save statement
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  )
}
