// The legacy brand reader scopes Meta through integration_connection_id and
// brand_id. Its mappingId is a Meta link, never an engagement foreign key.
const providers={meta_facebook_page:'meta',meta_instagram_account:'meta',ga4_property:'google_analytics',
  gsc_site:'google_search_console',google_ads_customer:'google_ads'}

export function projectSources(rows,engagement,health=[]) {
  const current=health.filter(x=>x.engagement===engagement.id&&providers[x.kind])
  const legacy=rows.filter(r=>!r.mappingId||r.mappingId===engagement.id||
    (r.provider==='meta'&&r.brand?.id===engagement.brand_id&&r.connectionId))
  const bound=current.map(x=>{
    const provider=providers[x.kind]
    const matching=legacy.find(r=>r.provider===provider&&r.connectionId===x.connection&&r.accountId===x.resource)
    return {id:x.id,provider,providerLabel:matching?.providerLabel||x.kind.replaceAll('_',' '),state:x.state,
      accountLabel:matching?.accountLabel||x.resource,lastSuccessfulRead:x.read,advice:x.advice,freshUntil:x.fresh_until}
  })
  return [...bound,...legacy.filter(r=>!current.some(x=>providers[x.kind]===r.provider&&x.connection===r.connectionId&&
    (r.accountId===x.resource||!r.accountId||x.state==='scope_changed')))]
}
