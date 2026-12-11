export const playbooks = {
  'Real estate': {
    checks: [
      'Match the agent, brokerage and city across the official site, Google profile and a listing portal.',
      'Look for a recent local sale or client review. Record its source and date.',
      'Follow the seller valuation and buyer enquiry paths on mobile. Note where each enquiry goes.'
    ],
    topics: [
      [/seller|valuation|listing|home value/i, 'Seller enquiries',
        'When a homeowner requests a valuation, who follows up and how do you track the appointment?',
        'If requests stall, review the valuation form and follow-up sequence.'],
      [/zillow|portal|realtor\.com|brokerage/i, 'Owned enquiries',
        'Which enquiries come to you directly, and which go through a portal or brokerage?',
        'If direct enquiries are a priority, compare a local landing page with the portal journey.'],
      [/review|google|neighborhood|local/i, 'Local trust',
        'How do you turn a recent closing into a review or a neighbourhood success story?',
        'If local proof is scattered, map reviews and recent sales to your service areas.'],
      [/.*/, 'Buyer enquiries',
        'How does a buyer move from browsing a property to booking a showing with your team?',
        'If buyers drop off, walk through the mobile listing and showing request together.']
    ],
    opener: 'I’m calling from Anka Sphere. Could I ask how online enquiries become appointments for your team?',
    listen: 'Lead source, first responder, time to first reply and how a showing or listing appointment is recorded.',
    close: 'Would a 15-minute review with our founder of one local search and the enquiry journey be useful?'
  },
  HVAC: {
    checks: [
      'Match the company, service area and phone number across its website and Google profile.',
      'Check repair, installation and maintenance pages. Verify any emergency or after-hours promise.',
      'Follow the mobile booking path without submitting. Note whether it confirms a slot or requests a callback.'
    ],
    topics: [
      [/after.hours|24.?7|emergency|missed call|weekend/i, 'After-hours calls',
        'When a repair call comes in after hours, who takes it and how does it reach the on-call technician?',
        'If calls wait until morning, review intake, escalation and callback ownership.'],
      [/estimate|quote|replacement|install/i, 'Estimate follow-up',
        'After you send a replacement estimate, how does your team know which homeowner to call next?',
        'If quotes go quiet, review estimate tracking and follow-up reminders.'],
      [/maintenance|tune.up|membership/i, 'Recurring work',
        'How do you remind past customers about their next tune-up or plan renewal?',
        'If renewals rely on memory, explore scheduled service reminders.'],
      [/.*/, 'Booking and dispatch',
        'When several repair requests arrive together, how does the office assign a technician and confirm the time?',
        'If scheduling slows down, trace one job from the booking form to dispatch.']
    ],
    opener: 'I’m calling from Anka Sphere. Could I ask how your office handles new service requests during a busy week?',
    listen: 'Who answers, how urgent jobs are prioritised, how technicians are assigned and who follows up on estimates.',
    close: 'Could we book 15 minutes with our founder to review one service request from first call to booked job?'
  }
}

export function industryFor(text = '') {
  if (/hvac|heating|air conditioning/i.test(text)) return 'HVAC'
  if (/real[ -]?estate|realtor|brokerage/i.test(text)) return 'Real estate'
  return ''
}

export function auditBrief(industry, contact, notes, activities, tasks, research) {
  const book = playbooks[industry]
  const details = contact?.details || {}
  const evidence = research?.evidence || []
  const inputs = [notes, ...evidence.map(e=>e.text), details.company_evidence, activities[0]?.summary].filter(Boolean)
  const matches = book.topics.filter(([pattern]) => inputs.some(text=>pattern.test(text)))
  const topics = matches.length ? matches.slice(0,2) : book.topics.slice(-1)
  return {
    title: [details.company_name,contact?.name].filter(Boolean).join(' · ') || 'Unassigned prospect',
    checks: book.checks, opener: book.opener, listen: book.listen, close: book.close,
    topics: topics.map(([,title,question,offer])=>({title,question,offer})),
    last: activities[0], next: tasks.find(t=>!t.completed_at)
  }
}
