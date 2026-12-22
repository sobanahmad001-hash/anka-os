import {sessionUser} from '../data/sessionWorkspace.js'
import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function ManagerWorkspaceSwitch({user}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const locked=useRef(false)
  const meta=user?.app_metadata
  if(!meta?.sphere_sales_switch || meta.marketing_manager!==true || !['sales','design'].includes(meta.workspace_scope))return null
  const destination=meta.workspace_scope==='sales'?'design':'sales'
  const label=destination==='sales'?'Sales':'Sphere'
  async function switchWorkspace(){
    if(locked.current||!window.confirm('Switch to '+label+'? Save any open work first. Other devices keep their current workspace.'))return
    locked.current=true
    setBusy(true)
    setError('')
    try {
      const reply=await supabase.rpc('sphere_manager_workspace',{p_workspace:destination})
      if(reply.error||reply.data!==destination)throw new Error()
      const {data,error}=await supabase.auth.refreshSession()
      if(error||data?.user?.id!==user.id||sessionUser(data.session)?.app_metadata?.workspace_scope!==destination)throw new Error()
      window.location.replace('/sphere/'+destination)
    }catch{
      setError('Could not confirm access. Sign in again to refresh your workspace.')
      locked.current=false
      setBusy(false)
    }
  }
  return <div><button type="button" className="workspace-button" onClick={switchWorkspace} disabled={busy}>{busy?'Switching…':'Switch to '+label}</button>
    {error&&<p role="alert">{error}</p>}</div>
}
