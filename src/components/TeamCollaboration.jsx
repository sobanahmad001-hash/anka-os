import {useCallback, useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {useAuth} from '../context/AuthContext'
import {createContextChatRunnerRepository} from '../data/contextChatRunnerTransport.js'

const runner = createContextChatRunnerRepository(supabase)
const button = 'workspace-button'
const field = 'w-full rounded-lg border border-current/20 bg-transparent p-2 text-sm'
const tabs = ['Ask Anka', 'Team discussion', 'Activity']
const decisions = {
  review:'Approved for handoff', approve_copy:'Copy approved', changes_copy:'Copy changes requested',
  changes_design:'Design changes requested', copy_submitted:'Copy submitted', copy_saved:'Draft saved',
  design_submitted:'Design submitted', design_assigned:'Design assigned', delivery_planned:'Delivery planned',
  delivery_sending:'Sending', delivery_submitted:'Submitted to provider', delivery_unknown:'Delivery unconfirmed',
  delivery_delivered:'Delivery confirmed', delivery_scheduled:'Scheduled by provider',
}
function summary(stamp) {
  return [
    stamp.copy_version && ('Copy v' + stamp.copy_version + (stamp.approved ? ' approved' : '')),
    stamp.design && ('Design v' + stamp.design.version + ' · ' + stamp.design.status.replaceAll('_',' ')),
    stamp.brand && 'Brand guidelines',
  ].filter(Boolean).join(' · ')
}
function Time({value}) {
  return <time className="text-xs opacity-70" dateTime={value}>{new Date(value).toLocaleString(undefined,
    {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time>
}
export default function TeamCollaboration({projectId,kind,sourceId,revision}) {
  const {user} = useAuth()
  if (!projectId || !kind || !sourceId || !user?.id) return null
  return <WorkThread key={[user.id,projectId,kind,sourceId].join('/')} {...{projectId,kind,sourceId,revision}}/>
}

function WorkThread({projectId,kind,sourceId,revision}) {
  const [data,setData] = useState(null)
  const [tab,select] = useState(0)
  const [question,ask] = useState('')
  const [comment,write] = useState('')
  const [reply,setReply] = useState(null)
  const [mention,ping] = useState('')
  const [model,choose] = useState('')
  const [busy,spin] = useState(false)
  const [error,fail] = useState('')
  const [loadError,unavailable] = useState(false)
  const pending = useRef(null)
  const alive = useRef(false)
  const lock = useRef(false)
  const generation = useRef(0)

  const call = useCallback(async (action,input = {}) => {
    const result = await supabase.rpc('team_work_collaboration',{
      p_project:projectId,p_kind:kind,p_source:sourceId,p_action:action,p_input:input,
    })
    if (result.error) throw Error(result.error.message)
    return result.data
  },[projectId,kind,sourceId])
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const detail = await call('read')
      if (alive.current && request === generation.current) {setData(detail);unavailable(false)}
    } catch {
      if (alive.current && request === generation.current) {setData(null);unavailable(true)}
    }
  },[call])
  useEffect(()=>{
    alive.current = true
    refresh()
    const poll = setInterval(()=>{if (!document.hidden) refresh()},20000)
    const onFocus = ()=>refresh()
    window.addEventListener('focus',onFocus)
    return ()=>{alive.current=false;clearInterval(poll);window.removeEventListener('focus',onFocus)}
  },[refresh,revision])
  useEffect(()=>{
    if (tab !== 1 || !data?.thread.some(m=>m.unread) || document.hidden) return
    const last = data.thread.at(-1).id
    call('seen',{id:last}).then(()=>{
      if (alive.current) setData(current=>current===data ?
        {...current,thread:current.thread.map(m=>({...m,unread:false}))}:current)
    }).catch(()=>{if (alive.current) fail('Unread status could not be saved.')})
  },[tab,data,call])
  const scope = {kind, source_id:sourceId}
  const modelId = data?.models.some(m=>m.id===model) ? model : data?.models.length===1 ? data.models[0].id : ''
  async function send(event,recover) {
    event?.preventDefault()
    if (lock.current || !data) return
    lock.current = true
    spin(true)
    fail('')
    try {
      if (recover) {
        await runner.run({team_work:scope,message_id:recover,recover_only:true},{organizationId:data.organization_id})
      } else {
        const input = tab===0 ? {body:question.trim(),model:modelId,stamp:data.stamp} :
          {body:comment.trim(),reply_to:reply?.id||null,mention:mention||null}
        const signature = JSON.stringify(input)
        if (signature!==pending.current?.signature) pending.current={signature,id:crypto.randomUUID()}
        const result = await call(tab===0?'prepare':'post',{...input,id:pending.current.id})
        pending.current=null
        if (!alive.current) return
        if (tab===0) {
          ask('')
          await runner.run({team_work:scope,message_id:result.message_id,...(result.replay ?
            {recover_only:true} : {dispatch_request_id:result.dispatch_request_id,model_configuration_id:modelId})},
          {organizationId:result.organization_id})
        } else {write('');setReply(null);ping('')}
      }
    } catch (e) {
      if (alive.current) fail(e.message || 'Reopen the work to check the saved result.')
    } finally {
      if (alive.current) {await refresh();spin(false)}
      lock.current=false
    }
  }
  if (!data) return loadError ?
    <div role="alert">Work conversation unavailable. <button className={button} onClick={refresh}>Retry</button></div> :
    <p role="status">Opening conversation…</p>
  const unread = data.thread.filter(m=>m.unread).length
  return <section className="workspace-card min-w-0 space-y-3 p-4 text-sm [overflow-wrap:anywhere]" aria-label="Work collaboration">
    <p className="text-xs opacity-75">{[data.project,data.title,summary(data.stamp)].filter(Boolean).join(' / ')}</p>
    <div className="flex flex-wrap gap-1" role="group" aria-label="Collaboration">
      {tabs.map((label,index)=><button type="button" key={label} disabled={busy} aria-pressed={tab===index}
        className={tab===index?'rounded-lg bg-sky-700 px-3 py-2 font-semibold text-white':'rounded-lg px-3 py-2 hover:bg-sky-500/10'}
        onClick={()=>{select(index);fail('')}}>{label}{index===1&&unread>0?' ('+unread+')':''}</button>)}
    </div>
    {tab===0 && <>
      <p className="text-xs">Private to you. Anka uses this work’s brief, latest review, approved brand text, design status and last private reply for this version. It cannot see image pixels or approve work.</p>
      <div className="max-h-96 space-y-3 overflow-y-auto">
        {[...data.questions].reverse().map(q=><article key={q.id} className="border-b border-current/10 pb-3">
          <Time value={q.created_at}/> · {summary(q.stamp)}
          <p className="my-1 whitespace-pre-wrap font-semibold">{q.body}</p>
          {q.answer ? <p className="whitespace-pre-wrap">{q.answer}</p> :
            <button className={button} type="button" disabled={busy} onClick={()=>send(null,q.message_id)}>Check saved reply</button>}
        </article>)}
      </div>
      <form className="space-y-2" onSubmit={send}>
        <textarea className={field} rows={4} aria-label="Ask Anka about this work" placeholder="Ask for a first draft or a second opinion…" maxLength={4000} disabled={busy}
          value={question} onChange={e=>ask(e.target.value)}/>
        {data.models.length ? <>
          <select className={field} aria-label="Approved model" value={modelId} disabled={busy} onChange={e=>choose(e.target.value)}>
            <option value="">Choose a model</option>{data.models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <p className="text-xs opacity-75">This sends your question and selected work context to OpenAI. Project AI charges apply.</p>
          <button type="submit" className={button} disabled={!question.trim()||!modelId||busy}>{busy?'Checking…':'Ask Anka'}</button>
        </> : <p>No verified model available for this team.</p>}
      </form>
    </>}
    {tab===1 && <>
      <p className="text-xs">Shared with teammates who have access to this work. Use review controls for formal decisions.</p>
      <div className="max-h-96 space-y-3 overflow-y-auto">
        {!data.thread.length && <p>Start the discussion about {data.title}.</p>}
        {[...data.thread].reverse().map(m=><article key={m.id} className="border-b border-current/10 pb-2">
          <b>{m.mine?'You':m.name}</b> · <Time value={m.created_at}/>
          {m.quoted&&<blockquote className="border-l-2 pl-2 opacity-70">{m.quoted}</blockquote>}
          <p className="whitespace-pre-wrap">{m.mentioned&&<strong>@{m.mentioned} </strong>}{m.body}</p>
          <button type="button" disabled={busy} className="text-xs underline" onClick={()=>setReply(m)}>Reply</button>
        </article>)}
      </div>
      <form className="space-y-2" onSubmit={send}>
        {reply&&<p>Reply to {reply.name} · <button className="underline" type="button" onClick={()=>setReply(null)}>Cancel reply</button></p>}
        {!!data.participants.length&&<select aria-label="Mention teammate" value={mention} disabled={busy} onChange={e=>ping(e.target.value)} className={field}>
          <option value="">Mention a teammate</option>{data.participants.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <textarea aria-label="Team message" placeholder="Write a team message…" className={field} maxLength={4000} value={comment} disabled={busy} rows={3} onChange={e=>write(e.target.value)}/>
        <button type="submit" disabled={busy||!comment.trim()} className={button}>Send message</button>
      </form>
    </>}
    {tab===2 && <ol className="max-h-96 space-y-3 overflow-y-auto">
      {!data.activity.length&&<li>No recorded activity yet.</li>}
      {data.activity.map(event=><li key={event.request_id} className="border-l-2 border-sky-500/50 pl-3">
        <strong>{decisions[event.action]||event.action.replaceAll('_',' ')}{event.version?' · v'+event.version:''}</strong>
        <p>{event.name} · <Time value={event.created_at}/></p>
        {event.reason&&<p className="whitespace-pre-wrap">{event.reason}</p>}
      </li>)}
    </ol>}
    {error && <p role="alert">{error}</p>}
  </section>
}
