import { useEffect, useState, useRef } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import {
  report,
  usd,
  categories,
  recommend,
  moneyInput,
  excluded,
} from '../../data/finance'
import { salesCsv } from '../../data/salesCsv'
import Import from './Import'
import './finance.css'

function Line({ name, value, sub }) {
  return (
    <div className="frow">
      <div>
        <strong>{name}</strong>
        {sub && <small>{sub}</small>}
      </div>
      <b>{value}</b>
    </div>
  )
}
function Decision({ row: r, rules, send, month }) {
  const guess = recommend(r, rules)
  const [cat, choose] = useState(r.category || guess || ''),
    [error, fail] = useState(''),
    [value, amount] = useState(
      ((r.portion || Math.abs(r.cents)) / 100).toFixed(2),
    )
  const out = excluded(cat)
  function save(e) {
    e.preventDefault()
    try {
      const form = new FormData(e.currentTarget),
        portion = out ? 0 : moneyInput(value)
      if (
        !cat ||
        (!out && (!portion || portion < 0 || portion > Math.abs(r.cents)))
      )
        throw Error('Choose a category and amount within the original value.')
      send(
        'review',
        {
          file: r.f,
          row: r.i,
          category: cat,
          portion,
          payer: form.get('payer'),
          note: form.get('note'),
          learn: form.has('learn'),
        },
        'Review',
      )
    } catch (e) {
      fail(e.message)
    }
  }
  return (
    <form onSubmit={save} className="fedit">
      <p>
        Suggested category · {guess || 'Review required'}. Use a positive
        portion to split out a fee. Refunds reduce expenses. Outside P&amp;L
        covers settlements and out-of-period activity.
      </p>
      <div className="fg">
        <label>
          Category
          <select required value={cat} onChange={(e) => choose(e.target.value)}>
            <option value="">Choose treatment</option>
            {[
              ...new Set([
                ...categories,
                ...rules.map((a) => a.category),
                r.category,
              ]),
            ]
              .filter(
                (c) =>
                  c && (c !== 'Receipts' || (r.kind === 'Bank' && r.cents > 0)),
              )
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
        </label>
        {!out && (
          <label>
            Amount in USD
            <input
              required
              value={value}
              onChange={(e) => amount(e.target.value)}
            />
          </label>
        )}
        {cat === 'Receipts' && (
          <label>
            Payer
            <input
              name="payer"
              required
              maxLength={100}
              defaultValue={r.payer || ''}
            />
          </label>
        )}
        <label>
          Evidence or question
          <input
            name="note"
            placeholder="Invoice, reason or query"
            maxLength={600}
            defaultValue={r.note || ''}
            required={
              out ||
              r.cents > 0 ||
              r.possible ||
              !r.date.startsWith(month) ||
              Number(value) * 100 !== Math.abs(r.cents)
            }
          />
        </label>
      </div>
      {!out && r.cents < 0 && Math.round(Number(value) * 100) === -r.cents && (
        <label className="fc">
          <input type="checkbox" name="learn" /> Remember this exact description
          for future {r.kind.toLowerCase()} charges
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="solid">Record decision</button>
    </form>
  )
}
function Review({ book, send, stats, month, editable }) {
  const [filter, show] = useState('All'),
    [find, search] = useState(''),
    [id, edit] = useState('')
  const shown = stats.rows.filter(
    (r) =>
      ({
        All: true,
        Pending: !r.category || r.category === 'Pending',
        Questions: r.category === 'Question',
        Overlap: r.possible,
        'Other dates': !r.date.startsWith(month),
      })[filter] &&
      [
        r.label,
        r.account,
        r.category,
        r.note,
        r.payer,
        r.date,
        recommend(r, book.rules),
      ]
        .join(' ')
        .toLowerCase()
        .includes(find.toLowerCase()),
  )
  return (
    <article>
      <h2>Transaction review</h2>
      <div className="fg">
        <label>
          Show
          <select value={filter} onChange={(e) => show(e.target.value)}>
            {['All', 'Pending', 'Questions', 'Overlap', 'Other dates'].map(
              (c) => (
                <option key={c}>{c}</option>
              ),
            )}
          </select>
        </label>
        <label>
          Search
          <input
            placeholder="Merchant, account or category"
            type="search"
            value={find}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <p>
          {shown.length} rows · {stats.pending} unresolved
        </p>
      </div>
      <p>
        Overlap flags use date, account type and signed amount. Verify both rows
        before marking one Duplicate. Suggestions never post automatically.
      </p>
      {shown.map((r) => (
        <div key={r.key} className="fitem">
          <div className="frow">
            <div>
              <small>
                {r.date} · {r.account} · {r.ref}
              </small>
              <strong>{r.label}</strong>
              <small>
                {r.category ||
                  'Suggested · ' + (recommend(r, book.rules) || 'None')}
                {r.payer ? ' · ' + r.payer : ''}
                {r.category ? ' · Included ' + usd(r.portion) : ''}
              </small>
              {(r.possible || !r.date.startsWith(month)) && (
                <small className="falert">
                  {r.possible ? 'Possible overlap. ' : ''}
                  {!r.date.startsWith(month) ? 'Outside selected month.' : ''}
                </small>
              )}
              {r.note && <p>{r.note}</p>}
            </div>
            <div className="fright">
              <b>{usd(r.cents)}</b>
              {editable && (
                <button onClick={() => edit(id === r.key ? '' : r.key)}>
                  {id === r.key ? 'Cancel' : r.category ? 'Edit' : 'Review'}
                </button>
              )}
            </div>
          </div>
          {id === r.key && editable && (
            <Decision
              key={book.version}
              row={r}
              month={month}
              rules={book.rules}
              send={(...a) =>
                send(...a).then((ok) => {
                  if (ok) edit('')
                })
              }
            />
          )}
        </div>
      ))}
      {!shown.length && <p>No matching movements.</p>}
    </article>
  )
}
function Access({ book, send, refresh }) {
  const [message, setMessage] = useState(''),
    [busy, wait] = useState(false)
  async function invite(e) {
    e.preventDefault()
    const address = new FormData(e.currentTarget).get('address').trim()
    if (
      !window.confirm(
        'Send a Finance-only email invitation to ' + address + '?',
      )
    )
      return
    wait(true)
    try {
      const { error } = await supabase.functions.invoke('finance-invite', {
        body: { address },
      })
      setMessage(
        error
          ? 'Delivery unconfirmed. Check the address and use a dedicated login. If registered, request a recovery link from sign-in.'
          : 'Invitation accepted for delivery. Confirm receipt with the accountant.',
      )
      await refresh()
    } finally {
      wait(false)
    }
  }
  return (
    <article>
      <h2>Accountants</h2>
      <p>
        Use a dedicated email with no existing Anka account. This grants access
        to every month in this company. Accountants can prepare and submit
        months. Only the owner can approve or change access.
      </p>
      <form className="fg" onSubmit={invite}>
        <label>
          Accountant email
          <input name="address" type="email" required maxLength={254} />
        </label>
        <button className="solid" disabled={busy}>
          Send invitation
        </button>
      </form>
      <p role="status">{message}</p>
      {book.staff.map((a) => (
        <div className="frow" key={a.address}>
          <div>
            {a.address}
            <small>
              {!a.active
                ? 'Disabled'
                : a.bound
                  ? 'Registered · sign-in unverified'
                  : 'Reservation only · delivery unverified'}
            </small>
          </div>
          {(a.active || a.bound) && (
            <button
              onClick={() => {
                if (window.confirm('Change access for ' + a.address + '?'))
                  send(a.active ? 'disable' : 'restore', { address: a.address })
              }}
            >
              {a.active ? 'Disable' : 'Restore'}
            </button>
          )}
        </div>
      ))}
    </article>
  )
}
function download(book, stats, month) {
  const data = [
    [book.company, month, book.stage],
    ['Revenue', 'Expenses', 'Net'],
    [stats.revenue / 100, stats.expense / 100, stats.net / 100],
    [],
    ['Category', 'Expense USD'],
    ...stats.totals.map(([c, n]) => [c, n / 100]),
    [],
    [
      'Date',
      'Account',
      'Source',
      'Reference',
      'Description',
      'Signed USD',
      'Category',
      'Included signed USD',
      'Payer',
      'Evidence',
    ],
    ...stats.rows.map((r) => [
      r.date,
      r.account,
      book.files[r.f].source,
      r.ref,
      r.label,
      r.cents / 100,
      r.category || 'Pending',
      (Math.sign(r.cents) * (r.portion || 0)) / 100,
      r.payer,
      r.note,
    ]),
  ]
  const a = document.createElement('a')
  const csv = data
    .map((row) =>
      row
        .map((v) => (typeof v === 'number' ? v.toFixed(2) : salesCsv([[v]])))
        .join(','),
    )
    .join('\r\n')
  a.href = URL.createObjectURL(
    new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }),
  )
  a.download = 'Finance-' + month + '-' + book.stage + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
function Summary({ book, stats, send, editable, go }) {
  const [memo, note] = useState('')
  return (
    <>
      <div className="fgrid">
        <article>
          <h2>Monthly P&amp;L</h2>
          <p>
            {stats.pending
              ? 'Partial totals. Only decided rows appear.'
              : 'Amounts reflect recorded decisions.'}
          </p>
          <Line name="Receipts" value={usd(stats.revenue)} />
          {stats.totals.map(([name, n]) => (
            <Line key={name} name={name} value={usd(n)} />
          ))}
          <Line name="Total expenses" value={usd(stats.expense)} />
          <Line name="Net result" value={usd(stats.net)} />
          <button onClick={() => go('Review')}>
            Inspect {stats.rows.length} rows
          </button>
        </article>
        <article>
          <h2>Month close</h2>
          <Line name="Reconciled statements" value={book.files.length} />
          <Line name="Unresolved rows" value={stats.pending} />
          <Line name="Questions" value={stats.questions} />
          {stats.rows
            .filter((r) => r.category === 'Question')
            .map((r) => (
              <Line
                name={r.label}
                sub={r.note}
                value={usd(r.cents)}
                key={r.key}
              />
            ))}
          {book.note && <p className="falert">{book.note}</p>}
          {book.stage === 'Approved' ? (
            <p>Owner approved. This period is locked.</p>
          ) : editable || book.owner ? (
            <>
              <label>
                Month note
                <input
                  value={memo}
                  maxLength={600}
                  onChange={(e) => note(e.target.value)}
                  placeholder="Coverage or corrections"
                />
              </label>
              {editable ? (
                <>
                  <p>
                    Check all accounts and calendar cutoffs before submission.
                    Submission locks edits until the owner returns this month.
                  </p>
                  <button
                    disabled={!stats.rows.length || !!stats.pending}
                    className="solid"
                    onClick={() => {
                      if (
                        confirm(
                          'Confirm all required accounts and submit for owner review?',
                        )
                      )
                        send('submit', { note: memo })
                    }}
                  >
                    Submit month
                  </button>
                </>
              ) : (
                <div className="flexfin">
                  <button
                    disabled={!memo.trim()}
                    onClick={() => send('return', { note: memo })}
                  >
                    Return with note
                  </button>
                  <button
                    className="solid"
                    onClick={() => {
                      if (
                        confirm(
                          'Approve this P&L and lock the month permanently?',
                        )
                      )
                        send('approve', { note: memo })
                    }}
                  >
                    Approve and lock
                  </button>
                </div>
              )}
            </>
          ) : (
            <p>Awaiting owner review.</p>
          )}
        </article>
      </div>
      <article>
        <h2>Statements</h2>
        {book.files.map((f, i) => (
          <div key={i}>
            <Line
              name={f.account + ' · ' + f.kind}
              value={usd(f.close)}
              sub={
                f.source +
                ' ' +
                f.section +
                ' · ' +
                f.rows.length +
                ' rows · Opening ' +
                usd(f.open) +
                ' · Movement ' +
                usd(f.rows.reduce((s, r) => s + r.cents, 0)) +
                ' · Closing at right'
              }
            />
            {editable && (
              <button
                onClick={() => {
                  const reason = prompt(
                    'Remove this import and its decisions from this draft? Enter a reason. Saved merchant rules stay in place.',
                  )
                  if (reason?.trim()) send('remove', { file: i, note: reason })
                }}
              >
                Remove import
              </button>
            )}
          </div>
        ))}
        {editable && (
          <button onClick={() => go('Import')} className="solid">
            Import statement
          </button>
        )}
      </article>
      <article>
        <details>
          <summary>Saved merchant rules · {book.rules.length}</summary>
          {book.rules.map((r) => (
            <div className="frow" key={r.kind + r.merchant}>
              <span>
                {r.kind} · {r.merchant} → {r.category}
              </span>
              {editable && (
                <button onClick={() => send('forget', r)}>Forget</button>
              )}
            </div>
          ))}
        </details>
      </article>
      <article>
        <details>
          <summary>Recent changes</summary>
          {book.history.map((h, i) => (
            <Line
              key={i}
              name={[h.by_role, h.action, h.label, h.category]
                .filter(Boolean)
                .join(' · ')}
              sub={h.note}
              value={new Date(h.stamp).toLocaleString()}
            />
          ))}
        </details>
      </article>
    </>
  )
}
export default function Finance() {
  const { signOut } = useAuth()
  const [month, pick] = useState(new Date().toISOString().slice(0, 7)),
    [view, go] = useState('Overview'),
    [book, load] = useState(null),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const serial = useRef(0)
  async function send(op = 'read', payload = {}, next = view) {
    const id = ++serial.current
    wait(true)
    fail('')
    try {
      const { data, error } = await supabase.rpc('finance_v1', {
        op,
        month_key: month,
        expected: book?.version || 0,
        payload,
      })
      if (id !== serial.current) return false
      if (error || !data) {
        if (error?.code === '42501' || op === 'read') load(null)
        throw Error(
          error?.code === 'P0001'
            ? error.message
            : !book || error?.code === '42501'
              ? 'No active Finance access. Check your account or sign in again.'
              : 'Save unconfirmed. Reload before retrying.',
        )
      }
      load(data)
      go(next)
      return true
    } catch (e) {
      if (id === serial.current) {
        fail(e.message)
        window.scrollTo(0, 0)
      }
      return false
    } finally {
      if (id === serial.current) wait(false)
    }
  }
  useEffect(() => {
    send('read', {}, 'Overview')
    return () => {
      serial.current++
    }
    // Load only when the user changes reporting month.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month])
  function select(value) {
    if (/^20\d\d-(0[1-9]|1[0-2])$/.test(value) && month !== value) {
      load(null)
      pick(value)
    }
  }
  const stats = report(book?.files || []),
    editable = ['Returned', 'Draft'].includes(book?.stage)
  return (
    <main className="finance">
      <div className="fwrap">
        <header className="flexfin">
          <strong>Anka Finance</strong>
          <div>
            {book?.owner && <a href="/">Anka OS</a>}{' '}
            <button onClick={signOut}>Sign out</button>
          </div>
        </header>
        {error && (
          <p role="alert">
            {error}{' '}
            <button onClick={() => send('read', {}, 'Overview')}>Reload</button>
          </p>
        )}
        {busy && <p role="status">Syncing…</p>}
        {book && (
          <fieldset disabled={busy}>
            <div className="flexfin">
              <div>
                <small>
                  {book.owner ? 'Owner' : 'Accountant'} · {book.stage}
                </small>
                <h1>{book.company}</h1>
              </div>
              <div className="flexfin">
                <input
                  aria-label="Month"
                  type="month"
                  value={month}
                  min="2000-01"
                  max="2099-12"
                  onChange={(e) => select(e.target.value)}
                />
                <button onClick={() => send()}>Refresh</button>
              </div>
            </div>
            {book.periods.length > 0 && (
              <select
                aria-label="Saved months"
                value=""
                onChange={(e) => select(e.target.value)}
              >
                <option value="">
                  Saved months ·{' '}
                  {book.periods.filter((p) => p.stage === 'Submitted').length}{' '}
                  awaiting review
                </option>
                {book.periods.map((p) => (
                  <option key={p.month} value={p.month}>
                    {p.month} · {p.stage}
                  </option>
                ))}
              </select>
            )}
            <div className="fhero">
              {[
                ['Receipts', stats.revenue],
                ['Expenses', stats.expense],
                ['Net result', stats.net],
              ].map(([n, v]) => (
                <div key={n}>
                  {n}
                  <strong>{stats.rows.length ? usd(v) : '—'}</strong>
                </div>
              ))}
            </div>
            <small>
              {month} · USD · {stats.pending} pending · {stats.questions}{' '}
              questions ·{' '}
              {book.stage === 'Approved' ? 'Final' : 'Working figures'}
            </small>
            <nav className="flexfin">
              {[
                'Overview',
                ...(editable ? ['Import'] : []),
                'Review',
                ...(book.owner ? ['Access'] : []),
              ].map((t) => (
                <button
                  key={t}
                  className={view === t ? 'solid' : ''}
                  onClick={() => go(t)}
                >
                  {t}
                </button>
              ))}
              <button
                disabled={!stats.rows.length}
                onClick={() => download(book, stats, month)}
              >
                Export CSV
              </button>
            </nav>
            {view === 'Import' && editable ? (
              <Import month={month} send={send} files={book.files} />
            ) : view === 'Review' ? (
              <Review {...{ book, stats, month, editable, send }} />
            ) : view === 'Access' && book.owner ? (
              <Access book={book} send={send} refresh={() => send()} />
            ) : (
              <Summary
                key={book.version}
                {...{ book, stats, send, editable, go }}
              />
            )}
          </fieldset>
        )}
      </div>
    </main>
  )
}
