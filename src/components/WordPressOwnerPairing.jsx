import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {createWordPressPair,finishWordPressPair} from '../data/wordpressPairing.js'
import {websitePublication} from '../data/websitePublicationClient.js'
import {websiteStaging} from '../data/websiteStagingClient.js'

export default function WordPressOwnerPairing({scope,projectName,mode,signal,disabled,onBusy,onSaved,currentSite}) {
 const [pending,setPending]=useState(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const active=useRef(true),flight=useRef(false)
 const [saved,setSaved]=useState(null),[revision,setRevision]=useState(0)
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
 useEffect(()=>{
  if(scope.managerPair){setSaved(currentSite?[{id:scope.projectId,base_url:currentSite.url}]:[]);return}
  let current=true
  const repository=mode==='production'?websitePublication:websiteStaging
  repository.workspace(scope,{signal}).then(result=>{if(current&&!signal?.aborted)setSaved(result.targets.filter(t=>t.current!==false))}).catch(()=>{if(current&&!signal?.aborted)setSaved(false)})
  return()=>{current=false}
 },[scope.organizationId,scope.projectId,scope.engagementId,scope.actorId,mode,signal,revision,currentSite?.url,scope.managerPair]) // eslint-disable-line react-hooks/exhaustive-deps
 async function start(event){
  event.preventDefault();if(flight.current||disabled||signal?.aborted)return
  const origin=event.currentTarget.elements.site.value;flight.current=true;setError('');setNotice('')
  try{const next=await createWordPressPair(origin,scope.projectId,mode,projectName);if(active.current&&!signal?.aborted){setPending(next);onBusy(true)}}catch{setError('Enter a public HTTPS site origin, without a path.')}finally{flight.current=false}
 }
 async function finish(){
  if(flight.current||!pending||signal?.aborted)return
  flight.current=true;setBusy(true);setError('')
  try{const result=await finishWordPressPair(supabase,scope,pending,signal);if(active.current&&!signal?.aborted){setNotice('Connected '+result.base_url+'. No content was published.');setPending(null);onBusy(false);setRevision(v=>v+1);onSaved(result)}}catch{if(active.current&&!signal?.aborted){setRevision(v=>v+1);setError('Not connected yet. If you have not approved, reopen the same WordPress approval below. If this proof expired or was already used, check saved connections, then cancel and start again.')}}finally{flight.current=false;if(active.current)setBusy(false)}
 }
 return <section aria-label={mode==='production'?'Connect live WordPress':'Connect staging WordPress'} className="space-y-3">
  <p>Connect WordPress → approve on the site → connected.</p>
  <p>{mode==='production'?'Live-site connection supports separately reviewed publishing and SEO changes.':'Staging connection supports isolated previews only.'} Install the Anka WordPress Connector first.</p>
  {saved===null?<p role="status">Checking saved connections…</p>:saved===false?<p>Saved connections could not be checked. <button onClick={()=>setRevision(v=>v+1)} className="underline">Retry status</button></p>:saved.length?<ul aria-label="Saved WordPress targets">{saved.map(t=><li key={t.id} className="break-all">{mode==='production'?'Live':'Staging'} · {t.base_url}</li>)}</ul>:<p>No saved {mode==='production'?'live':'staging'} target.</p>}
  {!pending?<form onSubmit={start} className="space-y-2"><label className="block">HTTPS {mode==='production'?'live':'staging'} site URL<input name="site" type="url" required disabled={disabled} placeholder="https://example.com" className="block w-full min-w-0 rounded-lg border p-2 bg-[var(--anka-surface)]"/></label><button className="workspace-button" disabled={disabled}>Connect with site owner consent</button></form>:<div className="space-y-2">
   <p>Approve <strong>{projectName}</strong> on <strong>{pending.origin}</strong> in WordPress, then return here. This proof expires in ten minutes. Keep this page open.</p><details><summary>Project identity</summary><code className="break-all">{scope.projectId}</code></details>
   <a className="underline" href={pending.consentUrl} target="_blank" rel="noopener noreferrer">Open WordPress approval</a>
   <div className="flex flex-wrap gap-2"><button className="workspace-button" disabled={busy} onClick={finish}>{busy?'Checking connection…':'Finish connection'}</button><button className="workspace-button" disabled={busy} onClick={()=>{setPending(null);onBusy(false)}}>Cancel</button></div>
  </div>}
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
 </section>
}
