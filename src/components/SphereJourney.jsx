const names = {
  hold: 'On hold · check release history', verified: 'Verified', implementation: 'Implementation',
  client: 'Client review', release: 'Ready for release', verification: 'Awaiting verification',
  reconcile: 'Check delivery history', stale: 'Review changes', qa: 'Quality review',
}

export default function SphereJourney({ workspace, onOpen }) {
  const journey = workspace.deliveryJourney
  if (!journey || journey.unavailable) return <p role="status">Delivery status unavailable. Refresh to check the latest assignments and releases.</p>
  const { pages, calendar } = journey
  const marketing = workspace.activeServices?.some(item => item.service_catalog?.department_id === 'marketing')
  const verified = items => items.filter(item => item.state === 'verified').length
  const unassigned = calendar.filter(item => !item.assigned && item.state !== 'verified').length
  return <section className="workspace-card space-y-3 p-4" aria-label="Delivery status">
    <h2 className="text-lg font-semibold">Delivery status</h2>
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <h3>Website · {verified(pages)} of {pages.length} pages verified</h3>
        {pages.length > 0 && <details open={pages.length <= 5}>
          <summary className="cursor-pointer text-sm">{pages.filter(p => p.copy).length} copy approvals · {pages.filter(p => p.design).length} design approvals · {pages.filter(p => p.state === 'hold').length} on hold</summary>
          <ul className="mt-2 space-y-1 text-sm">{pages.map(page =>
            <li key={page.id}>{page.title} · {names[page.state] || page.state?.replaceAll('_',' ') || (page.copy ? 'Awaiting final approval' : 'Copy in progress')}</li>
          )}</ul>
        </details>}
        <button className="workspace-button" type="button" onClick={() => onOpen('website-work')}>Open website</button>
      </div>
      <div className="space-y-2">
        <h3>Marketing · {verified(calendar)} of {calendar.length} activities verified</h3>
        <p className="text-sm">{unassigned} unassigned open activities · {calendar.filter(row => row.approved).length} approved · {calendar.filter(row => row.state === 'client').length} awaiting client review</p>
        {calendar.some(row => row.stage === 'In design' && !row.approved) &&
          <p className="text-sm">{calendar.filter(row => row.stage === 'In design' && !row.approved).length} in design</p>}
        {!marketing && calendar.length > 0 && <p className="text-sm text-amber-300">Calendar work exists outside active marketing services. <button type="button" className="underline" onClick={() => onOpen('services')}>Check scope</button></p>}
        <button className="workspace-button" type="button" onClick={() => onOpen('marketing-work','calendar')}>Open calendar</button>
      </div>
    </div>
  </section>
}
