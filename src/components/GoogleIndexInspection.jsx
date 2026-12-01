import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function GoogleIndexInspection({project,page}){
 const [receipt,setReceipt]=useState(undefined),[error,setError]=useState(''),[busy,setBusy]=useState(false),[version,reload]=useState(0)
 useEffect(()=>{
  let active=true;setReceipt(undefined);setError('')
  supabase.rpc('website_index_inspection',{p_org:project.organization_id,p_project:project.id,p_page:page.id})
   .then(({data,error})=>{if(active){setReceipt(data||null);if(error)setError('Stored Google inspection is unavailable.')}})
   .catch(()=>{if(active){setReceipt(null);setError('Stored Google inspection is unavailable.')}})
  return()=>{active=false}
 },[project.organization_id,project.id,page.id,version])
 async function inspect(){
  if(busy)return
  setBusy(true);setError('')
  try{const r=await supabase.functions.invoke('project-search-console',{body:{action:'inspect',org:project.organization_id,project:project.id,page:page.id}})
   if(r.error){const detail=await r.error.context?.json?.().catch(()=>null);throw Error(detail?.error||'Google inspection could not be refreshed. Check project management and property access.')}
   reload(n=>n+1)
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const result=receipt?.result
 return <section aria-label="Google URL Inspection"><h4>Google URL Inspection</h4>
  <button type="button" className="workspace-button" disabled={busy} onClick={inspect}>{busy?'Inspecting…':'Refresh Google index status'}</button>
  {error&&<p role="alert">{error}</p>}
  {receipt===undefined?<p>Loading saved inspection…</p>:!receipt?<p>Google index status unknown · no saved URL Inspection.</p>:<>
   <p>Inspected URL: {receipt.url} · Property: {receipt.site}</p><p>Inspection retrieved: {receipt.observedAt}</p>
   {receipt.recheck&&<p>Recheck required · page or property changed after this inspection.</p>}
   {result?.state==='ready'?<><p>Google verdict: {result.verdict||'Unknown'} · {result.coverageState||'Coverage not reported'}</p>
    <p>Last Google crawl: {result.lastCrawlTime||'Not reported'}</p>
    <p>Indexing allowed: {result.indexingState||'Unknown'} · Fetch: {result.pageFetchState||'Unknown'}</p>
    <p>Google canonical: {result.googleCanonical||'Not reported'}</p>
    {result.link?.startsWith('https://search.google.com/')&&<a href={result.link} target="_blank" rel="noreferrer">Open Google inspection result</a>}
   </>:<p>Inspection failed · {result?.error||'No Google verdict returned.'}</p>}
  </>}
  <p>This is Google’s indexed-version result at the recorded time, not a live page test or an indexing request.</p>
 </section>
}
