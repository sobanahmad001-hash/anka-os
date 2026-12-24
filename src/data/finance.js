export const categories = [
  'Receipts',
  'Parts',
  'Salaries',
  'Dispatch and Billing',
  'Insurance',
  'Loan fees',
  'Vehicle payment',
  'Vehicle maintenance',
  'Fuel',
  'Food',
  'Bank charges',
  'Tolls',
  'Marketing',
  'Software',
  'Phone',
  'Mailbox',
  'Service call',
  'License and permit',
  'Legal and professional',
  'Office',
  'Rent',
  'Other expense',
  'Outside P&L',
  'Duplicate',
  'Question',
  'Pending',
]
export const excluded = (c) =>
  ['Outside P&L', 'Duplicate', 'Question', 'Pending'].includes(c)
export const usd = (n) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    n / 100,
  )
export function moneyInput(value) {
  const s = String(value)
    .trim()
    .replace(/^\((.*)\)$/, '-$1')
    .replace('$', '')
  if (!/^[+-]?(?:\d{1,11}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d\d?)?$/.test(s))
    throw Error('Use dollars and up to two decimal places.')
  return Math.round(Number(s.replaceAll(',', '')) * 100)
}
function asDate(s, month) {
  s = String(s).trim()
  if (/^\d{5}(?:\.0+)?$/.test(s))
    s = new Date((Number(s) - 25569) * 86400000).toISOString().slice(0, 10)
  const m = s.match(/^(\d\d?)[/-](\d\d?)(?:[/-](\d{2}|\d{4}))?$/)
  if (m) {
    const year = m[3]
      ? Number(m[3]) + (m[3].length === 2 ? 2000 : 0)
      : Number(month?.slice(0, 4)) -
        (Number(month?.slice(-2)) === 1 && +m[1] === 12 ? 1 : 0)
    s = year + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0')
  }
  if (
    !/^20\d\d-\d\d-\d\d$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    throw Error('Check the transaction date.')
  return s
}
export function tableRows(grid, reverse, month) {
  const first = grid.findIndex(
    (r) =>
      r.some((c) =>
        /^(date|transaction date|post date|posting date)$/i.test(
          String(c).trim(),
        ),
      ) &&
      r.some((c) =>
        /^(amount|signed amount|debit|charge|credit)$/i.test(String(c).trim()),
      ),
  )
  if (first < 0)
    throw Error(
      'Include Date, Description and Amount or Debit and Credit columns.',
    )
  const col = (re) => grid[first].findIndex((c) => re.test(String(c).trim()))
  const d = col(/^(date|transaction date|post date|posting date)$/i),
    l = col(
      /^(merchant|description|name|memo|details|transaction description)$/i,
    ),
    v = col(/^(amount|signed amount)$/i),
    de = col(/^(debit|charge)$/i),
    cr = col(/^(credit|deposit)$/i)
  if (l < 0) throw Error('A description column is required.')
  return grid.slice(first + 1).flatMap((r, i) => {
    if (!r.some((c) => String(c ?? '').trim())) return []
    try {
      const label = String(r[l] || '').trim()
      const debit = moneyInput(r[de] || 0),
        credit = moneyInput(r[cr] || 0)
      const cents =
        v >= 0 ? moneyInput(r[v]) * (reverse ? -1 : 1) : credit - debit
      if (!label || !cents || debit < 0 || credit < 0 || (credit && debit))
        throw Error('Check amount and description.')
      return [
        {
          date: asDate(r[d], month),
          label: label.slice(0, 220),
          cents,
          ref: 'Row ' + (i + first + 2),
        },
      ]
    } catch (e) {
      throw Error('Row ' + (i + first + 2) + ' · ' + e.message)
    }
  })
}
export function pdfRows(pages, month, kind) {
  let direction = 0
  const result = []
  pages.forEach((text, p) =>
    text.split('\n').forEach((line, i) => {
      line = line.trim().replace(/\s+/g, ' ')
      if (kind === 'Bank') {
        if (
          /^(DEPOSITS AND ADDITIONS|DEPOSITS AND CREDITS|CREDITS TO YOUR ACCOUNT)/i.test(
            line,
          )
        )
          direction = 1
        if (
          /^(ELECTRONIC WITHDRAWALS|CHECKS PAID|DEBITS|WITHDRAWALS|FEES\b|OTHER WITHDRAWALS)/i.test(
            line,
          )
        )
          direction = -1
        if (/^(DAILY ENDING BALANCE|DAILY BALANCE|BALANCE SUMMARY)/i.test(line))
          direction = 0
      }
      const check = line.match(
        /^(\d{1,8})[\s*^]+(\d\d\/\d\d)\s+\$?([\d,]+\.\d\d)$/,
      )
      if (check && kind === 'Bank')
        line = check[2] + ' Check #' + check[1] + ' ' + check[3]
      const m = line.match(
        /^(\d{1,2}[/-]\d{1,2}(?:[/-](?:20)?\d\d)?)\*?\s+(.+?)\s+(-?\$?[\d,]+\.\d\d-?)(?:\s*[⧫♦•◆])?$/,
      )
      if (!m) return
      const fee = /MONTHLY FEE/i.test(m[2])
      if (
        kind === 'Bank' &&
        !direction &&
        !fee &&
        !check &&
        !m[3].includes('-')
      )
        return
      try {
        const raw = moneyInput(m[3].replace(/^(.+)-$/, '-$1'))
        const cents =
          kind === 'Card'
            ? -raw
            : raw < 0 || fee || check
              ? -Math.abs(raw)
              : direction * raw
        const label = m[2]
          .replace(/^Orig CO Name:\s*/i, '')
          .replace(/\s+Orig ID:.*/i, '')
          .replace(/\s+\d{7,}\b/g, '')
          .slice(0, 220)
        if (cents)
          result.push({
            date: asDate(m[1], month),
            label,
            cents,
            ref: 'Page ' + (p + 1) + ' · ' + (i + 1),
          })
      } catch {
        /* Unreadable rows must be corrected against the balance in preview. */
      }
    }),
  )
  return result
}
const patterns = [
  [/PAYCHEX|PAYX-PIA/, 'Salaries'],
  [/PAYONEER/, 'Dispatch and Billing'],
  [
    /CARD PAYMENT|PAYMENT TO .*CARD|LOAN PMT|LOAN PAYMENT|AUTOPAY/,
    'Outside P&L',
  ],
  [
    /JOHNSTONE|SIGLER|SLAKEY|LENNOX|SUPPLYHOUSE|ACE HARDWARE|MORAGA HARDWARE|WHCI PLUMBING/,
    'Parts',
  ],
  [
    /INTEREST CHARGE|MEMBERSHIP FEE|LATE PAYMENT FEE|MONTHLY FEE/,
    'Bank charges',
  ],
  [/CHEVRON|COSTCO GAS|UNION 76|AA GAS|WALNUT CREEK GAS|ROYAL GAS/, 'Fuel'],
  [/RINGCENTRAL/, 'Phone'],
  [/TOYOTA ACH/, 'Vehicle payment'],
  [/GOOGLE .*WORKSPACE|APPLE\.COM\/BILL|MICROSOFT/, 'Software'],
  [/SELECTHW\s*SERVICE/, 'Service call'],
  [/ANYTIME MAILBOX/, 'Mailbox'],
  [/ALKEME INTERMEDIARY/, 'Insurance'],
  [/FASTRAK/, 'Tolls'],
  [
    /GRUBHUB|PANDA EXPRESS|JACK IN THE BOX|TACO BELL|CHICK-FIL-A|MR JALAPENO|EL POLLO LOCO/,
    'Food',
  ],
  [/SIERRA TRUCK|WEATHERTECH/, 'Vehicle maintenance'],
  [/VISTAPRINT/, 'Marketing'],
  [/PLUSONE SOLUTIONS/, 'License and permit'],
]
export function recommend(row, rules = []) {
  const text = row.label.trim().toUpperCase()
  if (row.cents > 0) {
    if (row.kind === 'Bank')
      return /FRONTDOOR|HOMESERVE|CINCH PMD|SUPER HOME/.test(text)
        ? 'Receipts'
        : ''
    if (/PAYMENT|THANK YOU/.test(text)) return 'Outside P&L'
    return /SUPPLYHOUSE|SIGLER|JOHNSTONE|SLAKEY/.test(text) ? 'Parts' : ''
  }
  return (
    rules.find((x) => x.kind === row.kind && x.merchant === text.toLowerCase())
      ?.category ||
    patterns.find(([re]) => re.test(text))?.[1] ||
    ''
  )
}
export function report(files) {
  const totals = new Map(),
    rows = [],
    seen = new Map()
  let revenue = 0,
    expense = 0,
    pending = 0,
    questions = 0
  files.forEach((file, f) =>
    file.rows.forEach((r, i) => {
      const entry = {
        ...r,
        f,
        i,
        account: file.account,
        kind: file.kind,
        key: f + '-' + i,
      }
      const id = [file.kind, r.date, r.cents].join('|')
      if (seen.has(id)) {
        entry.possible = true
        seen.get(id).possible = true
      }
      seen.set(id, entry)
      rows.push(entry)
      const c = r.category
      if (!c || c === 'Pending' || c === 'Question') {
        pending++
        if (c === 'Question') questions++
        return
      }
      if (excluded(c)) return
      const value = Math.sign(r.cents) * r.portion
      if (c === 'Receipts') revenue += value
      else {
        expense -= value
        totals.set(c, (totals.get(c) || 0) - value)
      }
    }),
  )
  return {
    revenue,
    expense,
    net: revenue - expense,
    pending,
    questions,
    rows,
    totals: [...totals],
  }
}
