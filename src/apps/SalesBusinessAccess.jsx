import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {steps,setStep} from '../data/salesBusiness.js'

function Permissions({org,scope,member,onSaved}){
 const [rights,change]=useState(member.rights)
 const [pending,save]=useState(false)
 const [error,fail]=useState('')
 const manager=member.role==='manager'
 const [invites,allow]=useState(!!member.invitations)
 const same=(!manager||invites===!!member.invitations)&&JSON.stringify([...rights].sort())===JSON.stringify([...member.rights].sort())
 async function submit(e){
  e.preventDefault()
  if(pending||same)return
  save(true)
  fail('')
  try{
   const {data,error}=manager?await supabase.rpc('sales_manager_permissions',{
    company:org,business:scope.id,member_id:member.id,management:rights.includes('manage'),invitations:invites,expected:member.revision
   }):await supabase.rpc('sales_save_business_access',{
    org,scope_id:scope.id,target:member.id,permissions:rights,expected:member.revision
   })
   if(error||!data)throw error||Error()
   onSaved(member.label,scope.name)
  }catch{
   fail('Change not confirmed. Refresh permissions and check the saved access before retrying.')
  }finally{save(false)}
 }
 return <form onSubmit={submit}>
  <fieldset disabled={pending} style={{border:0,padding:0,display:'grid',gap:10}}>
   <legend>{member.label} · {scope.name}</legend>
   {member.unlinked&&<small>HRM account not linked. Access depends on the active Sales account and explicit permissions.</small>}
   {!member.eligible&&<p role="status">Additional access is suspended. Check account and People status.</p>}
   {manager?<><label><input type="checkbox" checked={rights.includes('manage')}
    disabled={!member.eligible&&rights.length===0}
    onChange={e=>{change(e.target.checked?['manage']:[]);if(!e.target.checked)allow(false)}}/> Manage this pipeline and agent permissions</label>
    <label><input type="checkbox" checked={invites} disabled={!rights.includes('manage')||!member.eligible}
     onChange={e=>allow(e.target.checked)}/> Approve and send Meet invitations for this business</label>
    <small>Only during enabled organizer hours. The owner keeps calendar settings, rescheduling and cancellation.</small></>:<>
    <small>Agents can already book with a manager. Extra steps apply only to their own work. Selecting a step also selects its prerequisites.</small>
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
     <button type="button" aria-pressed={!rights.length} onClick={()=>change([])}>Appointment only</button>
     <button type="button" disabled={!member.eligible} aria-pressed={rights.length===steps.length} onClick={()=>change(steps.map(([key])=>key))}>Full cycle</button>
    </div>
    {steps.map(([key,label])=><label key={key}><input type="checkbox" checked={rights.includes(key)}
     disabled={!member.eligible} onChange={e=>change(setStep(rights,key,e.target.checked))}/> {label}</label>)}
    <small>Delivery still requires administrator confirmation.</small>
   </>}
   <button disabled={same||pending||(!member.eligible&&rights.length>0)}>{pending?'Saving…':'Save permissions'}</button>
  </fieldset>
  {error&&<p role="alert">{error}</p>}
 </form>
}

export default function SalesBusinessAccess({org,onChange}){
 const [open,toggle]=useState(false)
 const [data,setData]=useState(null)
 const [scopeId,selectScope]=useState('')
 const [memberId,selectMember]=useState('')
 const [revision,reload]=useState(0)
 const [notice,report]=useState('')
 const scope=data?.pipelines?.find(b=>b.id===scopeId)
 const member=scope?.members.find(m=>m.id===memberId)
 useEffect(()=>{
  if(!open)return
  let active=true
  setData(null)
  supabase.rpc('sales_business_team',{org}).then(({data,error})=>{
   if(active)setData(error||!data?false:data)
  }).catch(()=>{if(active)setData(false)})
  return ()=>{active=false}
 },[org,open,revision])
 function saved(label,name){
  report('Permissions saved for '+label+' · '+name)
  reload(n=>n+1)
  onChange()
 }
 return <details className="sales-desk-card sw" onToggle={e=>toggle(e.currentTarget.open)}>
  <summary>Business permissions</summary>
  {open&&<>
   <button type="button" onClick={()=>{report('');reload(n=>n+1)}}>Refresh permissions</button>
   {notice&&<p role="status">{notice}</p>}
   {data===null?<p>Checking access…</p>:!data?<p role="alert">Permissions unavailable. Check your role or refresh.</p>:
    !data.pipelines.length?<p>{data.owner?'Add a business pipeline in Deals first.':'The owner has not delegated a business pipeline to you.'}</p>:<>
     <label>Business pipeline<select value={scope?.id||''} onChange={e=>{selectScope(e.target.value);selectMember('');report('')}}>
      <option value="">Choose a business</option>
      {data.pipelines.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
     </select></label>
     {scope&&<label>Team member<select value={member?.id||''} onChange={e=>{selectMember(e.target.value);report('')}}>
      <option value="">{scope.members.length?'Choose a team member':'No active team members'}</option>
      {scope.members.map(m=><option key={m.id} value={m.id}>{m.label} · {m.role==='manager'?'Manager':'Agent'}</option>)}
     </select></label>}
     {member&&<Permissions key={scope.id+member.id+member.revision} org={org} scope={scope} member={member} onSaved={saved}/>}
    </>}
  </>}
 </details>
}
