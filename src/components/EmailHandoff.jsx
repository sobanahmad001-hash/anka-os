import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'

const button='workspace-button'
export default function EmailHandoff({row,refresh}){
  const {project:{project_id:p_project},kind:p_kind,sourceId:p_source}=row
  const [data,set]=useState(null)
  const [busy,lock]=useState(false)
  const [id,select]=useState('')
  const [error,fail]=useState('')
  const campaign=data?.campaigns?.find(c=>c.id===(data.link?.campaign||id))
  useEffect(()=>{
    let live=true
    supabase.rpc('sphere_email',{p_project,p_kind,p_source}).then(({data,error})=>{
      if(live){if(error)fail(error.message);else set(data)}
    },()=>{if(live)fail('Could not confirm campaign state.')})
    return ()=>{live=false}
  },[p_project,p_kind,p_source])
  async function act(action,fields={}){
    if(busy)return
    if(action==='schedule'&&!window.confirm('Authorize delivery to '+campaign.count+' recipients from '+campaign.sender+' at '+fields.local_time+' '+fields.zone+'?'))return
    if(action==='link'&&!window.confirm('Replace this campaign draft body with the approved text? Sales must approve the new revision.'))return
    if(action==='cancel'&&!window.confirm('Cancel this campaign before dispatch?'))return
    lock(true);fail('')
    try{
      const {data:result,error}=await supabase.rpc('sphere_email',{p_project,p_kind,p_source,p_action:action,p_input:{
        ...fields,version:data?.version,campaign:campaign?.id,revision:campaign?.revision}})
      if(error)throw error
      set(result);if(action!=='read')refresh()
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  const submit=action=>event=>{
    event.preventDefault()
    act(action,Object.fromEntries(new FormData(event.currentTarget)))
  }
  const linked=data?.link
  const worker=data?.worker&&Date.now()-Date.parse(data.worker)<300000
  return <section className="pf-form workspace-card p-4">
    <h2>Reach · email campaign</h2>
    {error&&<p role="alert">{error}</p>}
    <button className={button} disabled={busy} onClick={()=>act('read')}>Refresh campaign</button>
    {data&&<>
      <p>{worker?'Worker checked in within five minutes.':'No recent worker check. Confirm the Sales worker before scheduling.'}</p>
      {!data.version&&<p>Requires approved plain text without a design attachment. Check the brief and dependencies.</p>}
      {!linked&&(!data.campaigns.length?<p>Create a draft in Sales for this project with the sender, subject and consented audience.</p>:
        <label>Sales draft<select value={id} onChange={e=>select(e.target.value)}><option value="">Select a campaign</option>
          {data.campaigns.map(c=><option key={c.id} value={c.id}>{c.title} · {c.sender}</option>)}</select></label>)}
      {campaign&&<>
        <p><b>{campaign.title} · {campaign.state}</b> · {campaign.sender} · {campaign.count} recipients · revision {campaign.revision}</p>
        <p>Subject · {campaign.subject}</p>
        {campaign.reason&&<p>{campaign.reason}</p>}
        {campaign.due&&<p>Scheduled for {new Date(campaign.due).toLocaleString()}</p>}
        {campaign.state==='accepted'&&<p>Provider accepted the campaign. Recipient outcomes require a separate report.</p>}
        {linked?.outcomes&&<p>{linked.outcomes.delivered} delivered · {linked.outcomes.bounced} bounced · {linked.outcomes.report}</p>}
        {!campaign.allowed?<p>Ask the owner to grant permission for this sender.</p>:<>
          {data.version&&['draft','cancelled','blocked'].includes(campaign.state)&&(
            linked?.revision===campaign.revision&&linked?.version_id===data.version&&campaign.state==='draft'?<p>Waiting for Sales to approve the linked revision.</p>:
            <form className="pf-form" onSubmit={submit('link')}>
              <label>Sender display name<input required minLength={2} maxLength={100} name="brand" defaultValue={linked?.brand||''}/></label>
              <button className={button} disabled={busy}>Link approved text</button></form>)}
          {campaign.state==='approved'&&linked?.revision===campaign.revision&&linked?.version_id===data.version&&
            <form className="pf-form" onSubmit={submit('schedule')}>
              <p>From {linked.brand} · {campaign.sender}</p>
              <label>Release time<input name="local_time" type="datetime-local" required/></label>
              <label>Time zone<input name="zone" defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone} required/></label>
              <button className={button} disabled={busy||!worker}>Schedule approved campaign</button>
            </form>}
          {['approved','scheduled','preparing'].includes(campaign.state)&&<button disabled={busy} className={button} onClick={()=>act('cancel')}>Cancel campaign</button>}
          {campaign.state==='accepted'&&!linked?.outcomes&&<form className="pf-form" onSubmit={submit('verify')}>
            <label>Delivered<input required type="number" name="delivered" min="0"/></label>
            <label>Bounced<input required type="number" name="bounced" min="0"/></label>
            <label>Final provider report reference<input name="report" required minLength={5} maxLength={250}/></label>
            <button disabled={busy} className={button}>Record verified counts</button>
          </form>}
        </>}
      </>}
    </>}
  </section>
}
