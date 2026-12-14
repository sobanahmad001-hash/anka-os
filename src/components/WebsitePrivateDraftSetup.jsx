import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function WebsitePrivateDraftSetup({project,page,version,onBound,client=supabase}){
  const [offer,setOffer]=useState(null),[target,setTarget]=useState(''),[consent,setConsent]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    let active=true
    client.rpc('website_paired_draft_offer',{p_org:project.organization_id,p_project:project.id,p_page:page.id,p_version:version})
      .then(({data,error})=>{
        if(!active)return
        if(error||data?.page_id!==page.id||data.url!==page.url){setError('Reopen the saved Figma version and check project access.');return}
        setOffer(data);setTarget(data.sites.length===1?data.sites[0].id:'')
      },()=>{if(active)setError('Could not load project connections.')})
    return ()=>{active=false}
  },[client,project.organization_id,project.id,page.id,page.url,version])
  const site=offer?.sites.find(row=>row.id===target)
  async function create(){
    if(!site||!consent||busy)return
    setBusy(true);setError('')
    try{
      const {data,error}=await client.functions.invoke('website-private-draft',{body:{action:'bootstrap',confirmed:true,
        org:project.organization_id,project:project.id,page:page.id,version,target:site.id,origin:site.origin,path:offer.path}})
      if(error||!data?.draft_id||data.origin!==site.origin||data.path!==offer.path||!Number.isInteger(data.post_id)){
        throw Error('WordPress could not confirm the private draft. Check the project receiver and retry. A retry reuses the draft for this Work card.')
      }
      await onBound(data)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="workspace-card space-y-2 p-3" aria-label="Private WordPress draft">
    <h4>Private WordPress draft</h4>
    {error&&<p role="alert">{error}</p>}
    {!offer&&!error&&<p>Checking project connections…</p>}
    {offer&&!offer.sites.length&&<><p>Connect the WordPress site for {offer.url} to start its private draft.</p>
      <a className="workspace-button" href={'/sphere/workspace/projects/'+project.id+'?tab=overview&settingsView=connectors&connector=wordpress'}>Open project connections</a></>}
    {!!offer?.sites.length&&<>
      {offer.sites.length>1&&<label>Connected WordPress site<select value={target} disabled={busy} onChange={e=>{setTarget(e.target.value);setConsent(false)}}>
        <option value="">Choose a site</option>{offer.sites.map(s=><option key={s.id} value={s.id}>{s.origin}</option>)}</select></label>}
      {site&&<><p>Site · {site.origin}<br/>Intended page · {offer.path}</p>
        <label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Allow this Work card to create or reopen its own private draft for seven days.</label>
        <button className="workspace-button" disabled={busy||!consent} onClick={create}>{busy?'Opening draft…':'Create or reopen private draft'}</button></>}
    </>}
  </section>
}
