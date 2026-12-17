import {useEffect,useRef,useState} from 'react'
import {departmentChat as chat} from '../data/departmentChatRepository.js'
import {integrations} from '../data/integrationRepository.js'
import {contextChatRunner as runner} from '../data/contextChatRunnerRepository.js'
import {contextChatSendBlocker,readContextChatSendReadiness} from '../data/contextChatSendReadiness.js'
import {ownerPrompt} from '../data/ownerWorkshop.js'
import {featureFlags} from '../config/featureFlags.js'

function checkOwner(row,id,org,actor){
 if(!row||row.id!==id||row.owner_id!==actor||row.context_kind!=='organization'||row.project_id||row.department_id||
    row.engagement_id||(row.organization_id&&row.organization_id!==org)||row.state!=='active')throw Error('This private conversation is unavailable. Start a new conversation.')
}
export function useOwnerModels(organizationId,signal){
 const [models,set]=useState(null)
 useEffect(()=>{
  let active=true
  if(!featureFlags.aiAssistance)return
  integrations.listModelAllowlist(organizationId,{signal}).then(data=>{
   if(active)set((data.connections||[]).filter(c=>c.organization_level&&c.status==='verified').flatMap(c=>
    (c.context_model_configurations||[]).map(m=>({id:m.id,label:c.provider+' · '+m.model_id}))))
  }).catch(()=>{if(active)set([])})
  return ()=>{active=false}
 },[organizationId,signal])
 return models
}

export default function OwnerChat({org,actor,sphere=false,models:available,cache,scopeKey,title,context,intro,prompts,children,onDraft,busy,onBusy}){
 const models=sphere?available:available?.filter(m=>!m.label.endsWith('gpt-6.3-astra'))
 const [session]=useState(()=>{
  if(!cache.has(scopeKey))cache.set(scopeKey,{id:crypto.randomUUID(),messages:[],text:''})
  return cache.get(scopeKey)
 })
 const [text,write]=useState(session.text),[messages,show]=useState(session.messages)
 const [modelId,choose]=useState(''),[error,fail]=useState(''),[preview,review]=useState(false)
 const [include,attach]=useState(true)
 const field=useRef(null),end=useRef(null),live=useRef(null)
 const model=models?.find(m=>m.id===modelId)||(sphere&&models?.find(m=>m.label==='openai · gpt-6.3-astra'))||models?.[0]
 useEffect(()=>{
  const controller=new AbortController()
  live.current=controller
  return ()=>controller.abort()
 },[])
 useEffect(()=>{if(messages.length)end.current?.scrollIntoView({block:'nearest'})},[messages])
 function edit(v){session.text=v;write(v);review(false)}
 async function send(recover){
  if(session.lock||busy||(!recover&&(!text.trim()||!model)))return
  session.lock=true;onBusy(true);fail('')
  const signal=live.current.signal
  const opt={organizationId:org,signal}
  const id=session.id
  async function read(){
   const r=await chat.getContextConversation({conversation_id:id},opt)
   checkOwner(r.conversation,id,org,actor)
   return r.messages||[]
  }
  try{
   if(!recover){
    const ready=await readContextChatSendReadiness((input,options)=>chat.getContextChatReadiness(input,{...opt,...options}),model.id,{signal})
    const blocked=contextChatSendBlocker(ready)
    if(blocked)throw Error(blocked)
    if(session.started)await read()
    signal.throwIfAborted()
    const message=include?ownerPrompt(text,context):text.trim()
    if(message.length>8000)throw Error('Shorten your message or remove the attached summary.')
    const meta={conversation_id:id,client_request_id:crypto.randomUUID(),dispatch_request_id:crypto.randomUUID()}
    session.pending={...meta}
    let saved
    if(session.started)saved=await chat.appendContextHumanMessage({conversation_id:id,client_request_id:meta.client_request_id,message},opt)
    else{
     const result=await chat.startContextConversation({...meta,context_kind:'organization',message},opt)
     checkOwner(result.conversation,id,org,actor)
     saved=result.message
    }
    if(!saved?.id||saved.conversation_id!==id||saved.author_id!==actor)throw Error('Unable to verify the saved message.')
    session.pending.message=saved.id
    signal.throwIfAborted()
    const result=await runner.run({message_id:saved.id,model_configuration_id:model.id,dispatch_request_id:meta.dispatch_request_id,include_canonical_context:false},opt)
    if(result.status!=='completed')throw Error('Reply pending.')
   }
   if(recover&&session.pending?.message)await runner.recover(session.pending.message,opt).catch(()=>null)
   const rows=await read()
   const i=rows.findIndex(x=>x.client_request_id===session.pending.client_request_id&&x.author_id===actor)
   if(i<0)throw Error('Message unconfirmed. Check the original conversation in Assistant.')
   session.started=true
   session.messages=rows.filter(m=>m.role==='user'||m.role==='assistant')
   show(session.messages)
   if(!rows.slice(i+1).some(x=>x.role==='assistant'&&x.status==='completed'))throw Error('No completed reply yet.')
   session.pending=null;edit('')
  }catch(e){if(!signal.aborted)fail(e.message+(session.pending?' Check the original request before starting another.':''))}
  finally{session.lock=false;if(!signal.aborted)onBusy(false)}
 }
 function reset(){
  if(!window.confirm('Start a new private conversation here? Saved conversations remain in Assistant.'))return
  Object.assign(session,{id:crypto.randomUUID(),started:false,messages:[],pending:null})
  show([]);edit('');fail('')
 }
 return <section className="ow-chat" aria-label="Owner conversation">
 <div className="ow-scroll">
 <div className="ow-between"><b className="ow-brand"><span aria-hidden="true">✳︎</span> Anka</b>
 <button className="ow-link" disabled={busy} onClick={reset}>＋ New chat</button></div>
 <h2>{title}</h2><p>{intro}</p>
 {children}
 {messages.map(m=><article key={m.id} className={m.role==='user'?'ow-prompt':'ow-answer'}>
  <b>{m.role==='user'?'You':'Anka'}</b>
  <p>{m.role==='user'?m.body?.split('\n\n[Owner Workshop reference]')[0]:m.body}</p>
  {m.role==='assistant'&&m.body&&onDraft&&<button className="ow-link" onClick={()=>onDraft(m.body)}>Use in private draft →</button>}
 </article>)}
 <div className="ow-pills">{prompts.map(([label,q])=><button key={label} disabled={busy||!!session.pending} onClick={()=>{edit(q);field.current?.focus()}}>{label}</button>)}</div>
 <div ref={end}/></div>
 <form className="ow-compose" onSubmit={e=>{e.preventDefault();if(!preview)review(true);else send(false)}}>
 {error&&<p role="alert">{error}</p>}
 {session.pending&&!busy?<button type="button" className="ow-action" onClick={()=>send(true)}>Check saved reply</button>:<>
 {preview&&<div className="ow-reference">
 <b>Review before sending</b><p>Private conversation in Assistant. The selected provider receives your message and conversation history. AI charges may apply.</p>
 <label><input type="checkbox" checked={include} disabled={busy} onChange={e=>attach(e.target.checked)}/> Include this record summary</label>
 {include&&<pre>{JSON.stringify(context,null,1).slice(0,6800)}</pre>}</div>}
 <textarea ref={field} maxLength={2700} rows="3" placeholder="Ask Anka or draft a response…" aria-label="Private owner message" value={text} disabled={busy} onChange={e=>edit(e.target.value)}/>
 <div className="ow-between"><select aria-label="Approved AI model" disabled={busy||!model} value={model?.id||''} onChange={e=>{review(false);choose(e.target.value)}}>
 {!model&&<option value="">{!featureFlags.aiAssistance?'AI disabled':models?'No approved model':'Loading models…'}</option>}
 {models?.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select>
 <button className="ow-action" disabled={busy||!model||!text.trim()}>{busy?'Checking…':preview?'Send to Anka':'Review ↑'}</button></div>
 </>}
 </form>
 </section>
}
