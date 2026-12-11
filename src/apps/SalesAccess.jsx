import { SalesResendLink, usePendingInvitations } from './SalesResendLink.jsx'
import SalesAgentImport from './SalesAgentImport'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
export function useSalesTeam(org,revision){
 const [team,setTeam]=useState([]),[error,setError]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('sales_team',{org}).then(({data,error})=>{if(active){setTeam(data||[]);setError(error?.message||'')}});return ()=>{active=false}},[org,revision])
 return {team,error}
}
export function SalesAccess({org,team,onChange}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 const [revision,refresh]=useState(0)
 const pending=usePendingInvitations(org,revision)
 function reload(){refresh(value=>value+1)}
 async function invite(event){
  event.preventDefault()
  const form=event.currentTarget
  const values=new FormData(form)
  setBusy(true)
  setError('')
  setNotice('')
  try {
   const {data,error}=await supabase.functions.invoke('invite-user',{body:{action:'invite_sales',organization_id:org,email:values.get('email'),level:values.get('level')}})
   if(error || !data?.success) {
    const reply=await error?.context?.json?.().catch(()=>null)
    if(error?.context?.status===429||reply?.code==='sales_email_limit')throw new Error('Invitation email limit reached. Wait up to an hour, then retry this address and role. No automatic resend.')
    throw new Error(reply?.error||'Delivery could not be confirmed. Check whether the address already has an account or pending invitation.')
   }
   form.reset()
   setNotice('Sales invitation sent.')
   reload()
   onChange()
  } catch(error){setError(error.message)} finally {setBusy(false)}
 }
 async function save(member,level){
  setBusy(true)
  const {error}=await supabase.rpc('sales_set_access',{org,member,level})
  setError(error?.message||'');setBusy(false);if(!error)onChange()
 }
 return <details><summary>Sales team access</summary>{error&&<p role="alert">{error}</p>}<form onSubmit={invite}><label>Work email<input required type="email" name="email" autoComplete="off"/></label>
 <label>Sales role<select name="level"><option value="rep">Sales agent</option><option value="manager">Sales manager</option></select></label>
 <button disabled={busy}>Invite to Sales</button></form>{notice&&<p role="status">{notice}</p>}
 <section aria-label="Pending Sales invitations">
  <h3>Pending invitations</h3>
  <button type="button" disabled={busy} onClick={reload}>Refresh invitations</button>
  {pending.error&&<p role="alert">{pending.error}</p>}
  {!pending.error&&!pending.rows.length&&<p>No pending setup links.</p>}
  {pending.rows.map(row=><div key={row.member_id} style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',paddingBlock:10}}>
   <div style={{overflowWrap:'anywhere',minWidth:0}}><strong>{row.email}</strong><br/>{row.access_level==='manager'?'Sales manager':'Sales agent'}</div>
   <SalesResendLink invitation={row} disabled={busy} onSent={message=>{setError('');setNotice(message);reload()}}/>
  </div>)}
 </section>
 <SalesAgentImport org={org} onChange={onChange}/><p>Agents work on their own contacts. Managers can review the team’s Sales activity and available call recordings.</p><ul>{team.map(m=><li key={m.user_id}><label>{m.name} {m.access_level==='admin'?' · Administrator':<select disabled={busy} value={m.access_level} onChange={e=>save(m.user_id,e.target.value)}><option value="none">No Sales access</option><option value="rep">Sales agent</option><option value="manager">Sales manager</option><option value="reader">Read only</option></select>}</label></li>)}</ul></details>
}
