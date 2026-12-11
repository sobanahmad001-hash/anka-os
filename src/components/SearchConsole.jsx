import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'


export function googleProperty(value){
 const raw=value.trim()
 if(!raw||raw.length>500)return ''
 if(/^(?:sc-domain:)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(raw))return 'sc-domain:'+raw.toLowerCase().replace(/^sc-domain:/,'')
 if(!/^https?:\/\//i.test(raw)||/[?#\\\s]/.test(raw))return ''
 try{const url=new URL(raw);return url.username||url.password?'':url.href}catch{return ''}
}

export function SearchConsoleSettings({workspace,actorId,returnPath,initiallyOpen=false,canConnect=true,canChange=true,showBinding=false,children}){
 const project=workspace.project
 const [property,setProperty]=useState(''),[choices,setChoices]=useState([]),[selection,setSelection]=useState('')
 const [settings,setSettings]=useState(null)
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('')
 const [changeSite,setChangeSite]=useState(false)
 const candidate=googleProperty(property)
 const storageKey='anka:gsc-handoff:'+project.organization_id+':'+project.id+':'+(actorId||'')
 const alive=useRef(true),flight=useRef(false),readSequence=useRef(0)
 const adopt=useCallback(data=>{
  setSettings(data)
  let pending
  try{pending=JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{/* An ordinary property read works without session storage. */}
  const returned=typeof window!=='undefined'?new URLSearchParams(window.location?.search||''):null
  const cancelled=returned?.get('provider')==='google_search_console'&&returned.get('oauth')==='error'
  if(pending&&(cancelled||pending.revision!==data.revision)){sessionStorage.removeItem(storageKey);setNotice('Google authorization did not finish. The existing project property is still selected.');pending=null}
  const choice=pending&&data.revision===pending.revision&&data.choices.find(c=>c.connection===pending.connection&&c.site===pending.site)
  const sameAccount=!choice||pending.mode!=='reconnect'||(pending.email&&choice.email?.toLowerCase()===pending.email.toLowerCase())
  const available=actorId?data.choices.filter(c=>c.connection===data.account?.connection||(sameAccount&&c.connection===choice?.connection)):data.choices
  setChoices(available)
  if(choice&&sameAccount){setSelection(choice.connection);setNotice('Google authorized '+(choice.email||'the selected account')+'. Verify and bind the exact property to finish.')}
  else{const exact=available.find(c=>c.site===data.site&&(!data.account||c.connection===data.account.connection));setSelection(exact?.connection||'')
   if(choice&&!sameAccount)setNotice('Google returned a different account. Choose Switch Google account to use it.')}
 },[storageKey])
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{
  if(!showBinding)return
  const sequence=++readSequence.current
  let current=true
  supabase.rpc('gsc_settings',{p_org:project.organization_id,p_project:project.id}).then(({data,error})=>{
   if(!current||sequence!==readSequence.current)return
   if(error){setNotice('Could not load the project property.');return}
   adopt(data)
  }).catch(()=>{if(current&&sequence===readSequence.current)setNotice('Could not load the project property.')})
  return()=>{current=false}
 },[project.organization_id,project.id,showBinding,adopt])
 async function act(fn){
  if(flight.current)return
  readSequence.current++;flight.current=true;setBusy(true);setNotice('')
  try{await fn()}catch(e){if(alive.current)setNotice(e.message)}finally{flight.current=false;if(alive.current)setBusy(false)}
 }
 async function connect(mode){
  const site=mode==='connect'?candidate:settings?.site
  if(!site)return
  // Authorize a separate candidate. A failed or cancelled login cannot replace another project's credential.
  const {data,error}=await supabase.functions.invoke('google-oauth',{body:{action:'start',provider:'google_search_console',project_id:project.id,public_config:{site_url:site},display_name:project.name.slice(0,57)+' Search Console '+crypto.randomUUID(),department_ids:['development'],return_path:returnPath||(window.location.pathname+'?tab=overview')}})
  if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||'Google sign-in could not start. Check project access and try again.')}
  if(!data?.authorize_url||!data?.connection_id)throw Error('Google OAuth could not start. Check administrator access and server OAuth configuration.')
  if(alive.current){sessionStorage.setItem(storageKey,JSON.stringify({connection:data.connection_id,site,revision:settings?.revision||0,mode,email:settings?.account?.email}));window.location.assign(data.authorize_url)}
 }
 async function load(){
  const {data,error}=await supabase.rpc('gsc_settings',{p_org:project.organization_id,p_project:project.id})
  if(error)throw error
  if(alive.current){adopt(data);if(!data.choices.length)setNotice('Connect Google with access to the exact property.')}
 }
 async function bind(){
  const choice=choices.find(x=>x.connection===selection)
  if(!choice)throw Error('Choose an authorized account and property.')
  const {data,error}=await supabase.functions.invoke('project-search-console',{body:{action:'bind',org:project.organization_id,project:project.id,connection:selection,site:choice.site,revision:settings.revision}})
  if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||'Could not verify and bind this Google property.')}
  if(alive.current){sessionStorage.removeItem(storageKey);setChangeSite(false);setProperty('');adopt(data);setNotice('Property verified and bound.')}
 }
 async function check(){
  const {data,error}=await supabase.functions.invoke('project-search-console',{body:{action:'check',org:project.organization_id,project:project.id,binding:settings.binding,revision:settings.revision}})
  if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||'The Google read could not be verified.')}
  if(alive.current)setNotice('Google confirmed '+data.site+' and returned '+data.rows+' page rows for '+data.start+' through '+data.end+'.')
 }
 async function sync(){
  let phase
  do{
   const {data,error}=await supabase.functions.invoke('project-search-console',{body:{org:project.organization_id,project:project.id,binding:settings.binding}})
   if(error){const body=await error.context?.json?.().catch(()=>null);throw Error(body?.error||'Sync interrupted. Resume to continue.')}
   phase=data.phase
   if(alive.current)setNotice(phase==='done'?'Import complete. Open a Website page to view performance.':'Importing '+phase+'…')
  }while(alive.current&&phase!=='done')
 }
 return <details open={initiallyOpen||undefined} className="workspace-card p-3 space-y-3">
 <summary className="cursor-pointer font-semibold">Google Search Console{showBinding&&settings?.binding?' · '+settings.site:settings?' · Connect Google account':''}</summary>
 <p>Choose a Google account for <strong>{project.name}</strong>. Google gives Anka read-only access. Other projects keep their own connections.</p>
 {settings?.account&&<p>Google account · {settings.account.email||'Account address unavailable'} · {settings.account.status}</p>}
 {settings?.binding&&<p>Bound property · {settings.site}</p>}
 {settings?.binding&&canConnect&&<fieldset className="flex flex-wrap gap-2" disabled={busy}>
 <button type="button" onClick={()=>act(()=>connect('switch'))}>Switch Google account</button>
 <button type="button" disabled={!settings.account?.email} onClick={()=>act(()=>connect('reconnect'))}>Reconnect Google</button>
 <button type="button" aria-expanded={changeSite} onClick={()=>setChangeSite(!changeSite)}>{changeSite?'Cancel property change':'Change property'}</button></fieldset>}
 {canConnect&&(!showBinding||settings)&&(!settings?.binding||changeSite)&&<fieldset className="space-y-2" disabled={busy}>
 <label className="block">Search Console property<input className="block w-full max-w-lg" value={property} onChange={e=>setProperty(e.target.value)} placeholder="example.com or https://example.com/"/></label>
 <p className="text-sm">For a Domain property, enter example.com. For a URL prefix, paste the full address including https:// and any path.</p>
 {property.trim()&&<p role="status">{candidate?'Property to verify · '+candidate:'Enter a domain or a full URL without a query or fragment.'}</p>}
 <button type="button" disabled={!candidate} onClick={()=>act(()=>connect('connect'))}>Connect Google read-only</button>
 <p className="text-sm">Choose the account with access in Google, then return here to verify and bind the property.</p></fieldset>}
 {!canConnect&&showBinding&&<p>Ask an authorized project administrator to connect a Google account.</p>}
 {notice&&<p role="status">{notice}</p>}
 <fieldset disabled={busy} className="flex flex-wrap gap-2 items-center">
 {canChange&&<button type="button" onClick={()=>act(load)}>Refresh account status</button>}
 {choices.length>0&&(!actorId||choices.some(c=>c.connection!==settings?.account?.connection))&&<><select className="max-w-full" aria-label="Authorized property" value={selection} onChange={e=>setSelection(e.target.value)}><option value="">Choose an authorized property</option>{choices.map(x=><option key={x.connection} value={x.connection}>{x.email||x.label} · {x.site}</option>)}</select>
 <button type="button" disabled={!canChange||!selection||selection===settings?.account?.connection} onClick={()=>act(bind)}>Verify and bind property</button></>}
 {settings?.binding&&canChange&&<button type="button" onClick={()=>act(check)}>Check live Google access</button>}
 {settings?.binding&&<button type="button" disabled={!canChange} onClick={()=>act(sync)}>Import or resume 90 days</button>}</fieldset>
 {children}</details>
}

export function SearchConsolePage({project,page}){
 const [report,setReport]=useState(undefined),[error,setError]=useState(''),[offset,setOffset]=useState(0)
 useEffect(()=>{
  let current=true
  setReport(undefined);setError('')
  supabase.rpc('gsc_page_performance',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_offset:offset})
   .then(({data,error})=>{if(current){setReport(data);setError(error?.message||'')}})
   .catch(()=>{if(current)setError('Search Console evidence is unavailable.')})
  return()=>{current=false}
 },[project.organization_id,project.id,page.id,offset])
 const cells=row=><><td>{row.clicks??'Unknown'}</td><td>{row.impressions??'Unknown'}</td><td>{row.ctr==null?'Unknown':(row.ctr*100).toFixed(2)+'%'}</td><td>{row.position==null?'Unmeasured':row.position.toFixed(1)}</td></>
 return <section className="workspace-card p-3"><h4>Google organic search</h4>
 {error?<p role="alert">{error}</p>:report===undefined?<p>Loading performance…</p>:!report?<p>No completed Search Console import for this project.</p>:<>
 <p>{report.site} · {report.start} to {report.end} · Last sync {report.synced?new Date(report.synced).toLocaleString():'Unknown'}</p>
 <p>Observed URL: {page.url} · {report.synced&&Date.now()-Date.parse(report.synced)<=2*86400000&&report.end&&Date.now()-Date.parse(report.end)<=5*86400000?'Recent stored report':'Stored report needs a freshness check'}</p>
 <p>Google omits some queries for privacy. Page totals include traffic from those queries.</p><div className="overflow-x-auto"><table><thead><tr>{['Page or query','Clicks','Impressions','CTR','Average position'].map(label=><th key={label}>{label}</th>)}</tr></thead>
 <tbody>{report.totals&&<tr><th>Page total</th>{cells(report.totals)}</tr>}{report.queries.slice(0,50).map(row=><tr key={row.query}><th>{row.query}</th>{cells(row)}</tr>)}</tbody></table></div>
 {!report.totals&&<p>Google returned no page total for this URL.</p>}{!report.queries.length&&<p>No reported queries for this URL.</p>}
 {offset>0&&<button onClick={()=>setOffset(offset-50)}>Previous queries</button>}{report.queries.length>50&&<button onClick={()=>setOffset(offset+50)}>Next queries</button>}
 </>}</section>
}
