const kinds = new Set(['engagement_work_item','project_task'])
export function projectCalendarHref(projectId, recordKind, recordId) {
  const params = new URLSearchParams({
    tab:'marketing-work',workView:'pipeline',pipelineService:'marketing',marketingView:'calendar',calendarChannel:'all',
  })
  if (kinds.has(recordKind) && recordId) {
    params.set('deliveryKind',recordKind)
    params.set('deliveryCard',recordId)
  }
  return '/sphere/workspace/projects/' + encodeURIComponent(projectId) + '?' + params
}
export function activityCreativeHref(projectId, kind, id) {
  if (!kinds.has(kind) || !id) throw Error('Choose an existing Marketing activity')
  return '/sphere/workspace/projects/' + encodeURIComponent(projectId) + '?' + new URLSearchParams({
    tab:'project-chat',channel:'branding',designBranch:'marketing',fromActivityKind:kind,fromActivity:id,
  })
}
export function deliveryLabel(row, now = Date.now()) {
  if(row.state==='planned'&&row.mode==='review'&&Date.parse(row.due_at)<=now)return 'Due for review'
  return {planned:row.mode==='automatic'?'Ready to schedule':'Planned',sending:'Checking submission',unknown:'Check with platform',scheduled:'Scheduled on Facebook',submitted:'Submitted to Facebook',delivered:'Delivered'}[row.state]
}
export function localDeliveryTime(instant,timeZone) {
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant))
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]))
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute
}
