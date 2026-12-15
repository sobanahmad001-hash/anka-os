import {createElement,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {deliveryLabel,localDeliveryTime} from '../data/marketingDestinationDelivery.js'

const button='workspace-button'
export default function TeamMarketingDelivery({projectId,kind,sourceId,...props}) {
  if(!['project_task','engagement_work_item'].includes(kind)||!projectId||!sourceId)return null
  return createElement(Delivery,{key:[projectId,kind,sourceId].join(':'),projectId,kind,sourceId,...props})
}

function ChannelChoice({state,busy,act}){
  const [choice,choose]=useState(state.manual_target||'')
  const destination=state.targets?.find(t=>t.id===choice)
  const available=choice?destination?.granted:state.publisher
  const current=state.targets?.find(t=>t.id===state.manual_target)
  if(!state.manager||state.channel!=='social'||!state.targets||state.has_receipt||
    (state.delivery&&state.delivery.state!=='planned'))return null
  return <fieldset disabled={busy} className="space-y-2">
    <legend className="font-semibold">Publication destination</legend>
    {state.manual_target&&<p>Current channel · {current?current.label+' · '+current.account:'Retired destination'}</p>}
    <label className="block">Account
      <select className="border p-2 block rounded-lg w-full" value={choice} onChange={e=>choose(e.target.value)}>
        <option value="">Facebook · {state.page_name||'Connection required'}</option>
        {state.manual_target&&!current&&<option value={state.manual_target}>Retired destination</option>}
        {state.targets.map(t=><option key={t.id} value={t.id}>{t.label} · {t.account}{!t.granted?' · Grant required':''}</option>)}
      </select>
    </label>
    {destination&&<small>Manual publication · {destination.origin}</small>}
    {!state.targets.length&&<p>For other channels, ask the owner to register a manual destination and grant access.</p>}
    {choice!==(state.manual_target||'')&&(available?
      <button className={button} type="button" onClick={()=>{
        if(window.confirm('Use '+(destination?destination.label+' · '+destination.account:state.page_name)+' and invalidate earlier release decisions? Confirm that no publication is pending or already live.'))
          act('route',{confirmed:true,package:state.package_id,target:choice||null,previous:state.route})
      }}>Use this destination</button>:<p>Publishing access for the selected account is required.</p>)}
  </fieldset>
}

function ResolveAttempt({state,busy,act}){
  const [decision,decide]=useState('')
  const [reference,change]=useState('')
  const [note,write]=useState('')
  const [checked,confirm]=useState(false)
  const row=state.delivery
  const rejected=decision==='declined'
  if(!['unknown','sending'].includes(row.state))return null
  return <fieldset disabled={busy} className="space-y-2 rounded-xl p-3 workspace-action-warning">
    <legend className="font-semibold">Reconcile Facebook delivery</legend>
    <p className="break-all">Page {row.page_id} · Attempt {state.attempt}</p>
    <details><summary>Original package details</summary>
      <p className="break-all">Copy {row.copy}{row.design&&' · Design '+row.design}</p>
      <p className="whitespace-pre-wrap break-words">{state.original_caption}</p>
    </details>
    <p>Check Meta Business Suite, scheduled posts and support records. Keep this attempt open if the result is uncertain. Do not resend.</p>
    {!state.can_resolve?<p>A manager with access to the original Page can resolve an unknown send or a send still in progress after 15 minutes.</p>:<>
      <label className="block">Provider decision
        <select className="border p-2 block rounded-lg w-full" value={decision}
          onChange={e=>{decide(e.target.value);change('');write('');confirm(false)}}>
          <option value="">Still uncertain</option>
          <option value="accepted">Accepted · Recover the original post</option>
          <option value="declined">Provider explicitly declined the attempt</option>
        </select>
      </label>
      {decision&&<>
        <label className="block">{rejected?'Provider support case ID':'Facebook post ID · '+row.page_id+'_postnumber'}
          <input className="border p-2 block rounded-lg w-full" value={reference} maxLength={100} onChange={e=>change(e.target.value)}/>
        </label>
        <label className="block">Evidence and matching details
          <textarea className="border p-2 block rounded-lg w-full" value={note} rows={3} maxLength={1200} onChange={e=>write(e.target.value)}
            placeholder="Include the checked account, version, post time and provider response. Omit credentials."/>
        </label>
        <label className="block"><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/> {rejected?
          'The provider explicitly confirmed this exact attempt was never accepted. An empty feed alone is insufficient.':
          'I matched the account, copy, creative and schedule to this exact attempt.'}</label>
        <button type="button" className={button} disabled={!checked||note.trim().length<20||!reference.trim()} onClick={()=>{
          if(window.confirm(rejected?'Record the provider rejection? Another release will require fresh approval.':'Recover this post for provider verification? No new post will be sent.'))
            act('resolve',{decision,checked,reference,note,declined:rejected,delivery:row.id,attempt:state.attempt,revision:row.revision,
              copy:row.copy,design:row.design,page:row.page_id})
        }}>{rejected?'Record rejection':'Recover for verification'}</button>
      </>}
    </>}
  </fieldset>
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
  useEffect(()=>{
    function changed({detail}){
      if(detail?.projectId===projectId&&detail.kind===kind&&detail.sourceId===sourceId)reload(n=>n+1)
    }
    window.addEventListener?.('sphere-evidence-changed',changed)
    return ()=>window.removeEventListener?.('sphere-evidence-changed',changed)
  },[projectId,kind,sourceId])
  async function run(action,input){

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
      if(action==='resolve'||action==='route'){
        const key=JSON.stringify([action,input])
        if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
        const {error:issue}=await supabase.rpc('team_marketing_delivery',{p_project:projectId,p_kind:kind,p_card:sourceId,
          p_action:action,p_input:{...input,request:attempt.current.id}})
        if(issue)throw Error(issue.code==='42501'?'Check the manager grant for this exact destination.':issue.message)
        attempt.current=null
        setNotice(action==='route'?'Destination updated. Review the current release decision.':
          input.decision==='accepted'?'Original post recovered. Verify with Facebook.':'Provider rejection recorded. Reapprove before any new schedule.')
        window.dispatchEvent(new CustomEvent('sphere-channel-changed',{detail:{projectId,kind,sourceId}}))
      }else if(action==='authorize'){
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
    {state&&<ChannelChoice key={state.route||'facebook'} state={state} busy={busy} act={run}/>}
    {state?.client_pending?<p>Waiting for the client decision on the current design.</p>:
      state?.has_receipt?<p>Manual receipt recorded. Review the inspection status in Delivery evidence.</p>:
      state?.approved&&(state.manual_target||state.manual_required)?<p><strong>Approved · Manual delivery required</strong>
        {state.filename&&' · '+state.filename}. Review the destination, authorize and record the receipt under Delivery evidence.</p>:
      state&&!pkg&&<p>{state.approved?'Approved. Check the retained file and delivery format.':'Waiting for approval.'} Facebook scheduling accepts text or one PNG or JPEG up to 10 MB.</p>}
    {pkg&&!state.manual_target&&<>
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
    {row&&!state.manual_target&&<div className="space-y-2">
      <ResolveAttempt key={state.attempt||row.id} state={state} busy={busy} act={run}/>
      {state.resolution&&<details><summary>Attempt review · {state.resolution.decision}</summary>
        <p>{state.resolution.reference} · {new Date(state.resolution.at).toLocaleString()}</p><p>{state.resolution.note}</p>
      </details>}
      <strong>{row.destination} · {deliveryLabel({...row,mode:'automatic'})}</strong>
      <p>{localDeliveryTime(row.due_at,row.timezone).replace('T',' ')} · {row.timezone}</p>
      {row.state==='planned'&&(row.delegated||state.fresh_plan)&&<p>A publisher must approve a fresh plan before scheduling.</p>}
      {row.state==='planned'&&!matches&&<p>Package, date or Page changed. A manager must approve the updated plan.</p>}
      {row.state==='planned'&&!state.fresh_plan&&matches&&state.manager&&state.publisher&&!row.delegated&&<button type="button" className={button}
        disabled={busy||!state.can_publish} onClick={()=>{
          if(window.confirm('Schedule this approved package on '+row.destination+' at '+localDeliveryTime(row.due_at,row.timezone).replace('T',' ')+' '+row.timezone+'?'))run('schedule')
        }}>Schedule on Facebook</button>}
      {['scheduled','submitted'].includes(row.state)&&state.manager&&state.publisher&&
        <button type="button" className={button} disabled={busy} onClick={()=>run('verify')}>Verify publication</button>}
      {row.result_url&&<a href={row.result_url} target="_blank" rel="noreferrer">View published result</a>}
    </div>}
  </section>
}
