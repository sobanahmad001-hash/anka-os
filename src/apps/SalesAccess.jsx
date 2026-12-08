import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
export function useSalesTeam(org,revision){
 const [team,setTeam]=useState([]),[error,setError]=useState('')
 useEffect(()=>{let active=true;supabase.rpc('sales_team',{org}).then(({data,error})=>{if(active){setTeam(data||[]);setError(error?.message||'')}});return ()=>{active=false}},[org,revision])
 return {team,error}
}
export function SalesAccess({org,team,onChange}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false)
 async function save(member,level){
  setBusy(true)
  const {error}=await supabase.rpc('sales_set_access',{org,member,level})
  setError(error?.message||'');setBusy(false);if(!error)onChange()
 }
 return <details><summary>Sales team access</summary>{error&&<p role="alert">{error}</p>}<ul>{team.map(m=><li key={m.user_id}><label>{m.name} {m.access_level==='admin'?' · Administrator':<select disabled={busy} value={m.access_level} onChange={e=>save(m.user_id,e.target.value)}><option value="none">No Sales access</option><option value="rep">Sales rep</option><option value="reader">Read only</option></select>}</label></li>)}</ul></details>
}
