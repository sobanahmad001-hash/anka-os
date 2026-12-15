import {createElement,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {deliveryLabel,localDeliveryTime} from '../data/marketingDestinationDelivery.js'

const button='workspace-button'
export default function TeamMarketingDelivery({projectId,kind,sourceId,...props}) {
  if(!['project_task','engagement_work_item'].includes(kind)||!projectId||!sourceId)return null
  return createElement(Delivery,{key:[projectId,kind,sourceId].join(':'),projectId,kind,sourceId,...props})
}

function Delivery({projectId,kind,sourceId,onChanged}) {
  const [state,setState]=useState(null)
  const [busy,setBusy]=useState(false)
  const [time,setTime]=useState('09:00')
  const [refresh,reload]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [preview,setPreview]=useState('')
  const attempt=useRef(null), lock=useRef(false)
  const pkg=state?.package, row=state?.delivery
  const matches=!!pkg&&row?.copy===pkg.copy&&row.design===pkg.design&&row.page_id===state.page_id&&
    state.zone===row.timezone&&localDeliveryTime(row.due_at,row.timezone).slice(0,10)===state.day
  useEffect(()=>{
    const controller=new AbortController()
    setPreview('')
    setState(null)
    async function read(){
      const {data,error:issue}=await supabase.rpc('team_marketing_delivery',{
        p_project:projectId,p_kind:kind,p_card:sourceId,
      }).abortSignal(controller.signal)
      if(controller.signal.aborted)return
      if(issue)throw Error('Delivery unavailable. Check project access and the activity date.')
      setState(data)
      if(data.delivery)setTime(localDeliveryTime(data.delivery.due_at,data.delivery.timezone).slice(11))
    }
    read().catch(e=>{if(!controller.signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[projectId,kind,sourceId,refresh])
  async function run(action){
    if(lock.current)return
    lock.current=true
    setBusy(true);setError('');setNotice('')
    try{
      if(action==='preview'){
        const {data,error:issue}=await supabase.storage.from('work-card-files').createSignedUrl(pkg.file.path,60)
        if(issue)throw Error('Reopen the approved file to check your access.')
        setPreview(data.signedUrl)
        return
      }
      if(action==='authorize'){
        const plan={copy:pkg.copy,design:pkg.design,page_id:state.page_id,revision:row?.revision||0,
          zone:state.zone,day:state.day,time,delegated:false}
        const key=JSON.stringify(plan)
        if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
        const {error:issue}=await supabase.rpc('team_marketing_delivery',{p_project:projectId,p_kind:kind,p_card:sourceId,
          p_action:'authorize',p_input:{...plan,request:attempt.current.id}})
        if(issue)throw Error(issue.message)
        attempt.current=null
        setNotice('Delivery approved. Scheduling requires a separate confirmation.')
      }else{
        const {data,error:issue}=await supabase.functions.invoke('marketing-delivery',{body:{
          team:true,action,project:projectId,org:state.org,kind,card:sourceId,id:row.id,revision:row.revision,
        }})
        if(issue)throw Error('Could not confirm delivery. Check the current status before retrying.')
        setNotice(({scheduled:'Facebook accepted the schedule.',delivered:'Facebook publication verified.',
          planned:'Submission declined. Check the time, media and Page connection.',
          unverified:'Facebook has not confirmed publication.'})[data.state]||'Check the original submission before taking further action.')
      }
      onChanged?.()
    }catch(e){setError(e.message)}
    finally{if(action!=='preview')reload(n=>n+1);lock.current=false;setBusy(false)}
  }
  return <section className="workspace-card p-4 space-y-3" aria-label="Team delivery">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3>Delivery</h3>
      <button type="button" className={button} disabled={busy} onClick={()=>{setError('');reload(n=>n+1)}}>Refresh delivery</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {state&&!pkg&&<p>Waiting for an approved package. Facebook accepts text or one PNG or JPEG up to 10 MB.</p>}
    {pkg&&<>
      <strong>Copy v{pkg.copy_number}{pkg.design?' · Design v'+pkg.design_number:' · Text only'}</strong>
      <p className="whitespace-pre-wrap break-words">{pkg.caption}</p>
      {pkg.file&&<>
        <button type="button" className={button} disabled={busy} onClick={()=>run('preview')}>Preview {pkg.file.filename}</button>
        {preview&&<img className="max-w-full max-h-72" alt="Approved delivery creative" src={preview}/>}
      </>}
      {state.channel!=='social'?<p>This activity is available for handoff. Facebook scheduling applies to social posts.</p>:
        (!state.can_publish||!state.day||!state.page_id)&&<p>Scheduling requires a dated activity, an active Marketing service and a connected Facebook Page.</p>}
      {state.manager&&state.channel==='social'&&state.page_id&&!state.publisher&&<p>Publishing access for this Facebook Page is required. Ask the owner to grant it under Marketing Manager access.</p>}
      {state.manager&&state.publisher&&state.can_publish&&state.day&&state.page_id&&(!row||row.state==='planned')&&
        <fieldset className="space-y-2" disabled={busy}>
          <legend>Facebook · {state.page_name}</legend>
          <label>{state.day} · {state.zone} <input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>
          <button type="button" className={button} disabled={!time} onClick={()=>run('authorize')}>Approve delivery plan</button>
        </fieldset>}
    </>}
    {row&&<div className="space-y-2">
      <strong>{row.destination} · {deliveryLabel({...row,mode:'automatic'})}</strong>
      <p>{localDeliveryTime(row.due_at,row.timezone).replace('T',' ')} · {row.timezone}</p>
      {row.state==='planned'&&row.delegated&&<p>Delegation has ended. A publisher must approve a fresh plan.</p>}
      {row.state==='planned'&&!matches&&<p>Package, date or Page changed. A manager must approve the updated plan.</p>}
      {row.state==='planned'&&matches&&state.manager&&state.publisher&&!row.delegated&&<button type="button" className={button}
        disabled={busy||!state.can_publish} onClick={()=>{
          if(window.confirm('Schedule this approved package on '+row.destination+' at '+localDeliveryTime(row.due_at,row.timezone).replace('T',' ')+' '+row.timezone+'?'))run('schedule')
        }}>Schedule on Facebook</button>}
      {['scheduled','submitted'].includes(row.state)&&state.manager&&state.publisher&&!row.delegated&&
        <button type="button" className={button} disabled={busy} onClick={()=>run('verify')}>Verify publication</button>}
      {row.result_url&&<a href={row.result_url} target="_blank" rel="noreferrer">View published result</a>}
    </div>}
  </section>
}
