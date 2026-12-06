import {useEffect,useMemo,useRef,useState} from 'react'
import {logoTask} from '../data/logoSuite.js'
import {directionPrompt,researchMarker} from '../data/brandDirections.js'
import {supabase} from '../lib/supabase.js'
import {integrations} from '../data/integrationRepository.js'
import {createProjectSharedAi} from '../data/projectSharedAi.js'
import {brandingRequestPrefix,brandingQuestion,readBrandInputs} from '../data/brandWorkspace.js'
const execute=createProjectSharedAi(supabase)
export default function ProjectSharedAiAction({scope,actorId,input={},signal,onAnswer,initialPrompt='',requestKey='',requestLabel='',composer=false,brandContext,prepareBody}){
 const key=['anka:shared-ai:v1',actorId,scope.organizationId,scope.projectId,scope.channel,requestKey||input.page_id||input.card_id||'answer',input.kind==='page_research'?input.locale:''].join(':')
 const stored=useMemo(()=>{try{return JSON.parse(sessionStorage.getItem(key)||'null')}catch{return null}},[key])
 const [text,setText]=useState(brandingQuestion(stored?.body||'')||initialPrompt),[model,setModel]=useState(stored?.modelId||''),[models,setModels]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const branding=scope.channel==='branding'
 const [mode,setMode]=useState('chat')
 const pending=useRef(stored?.id?stored:null),alive=useRef(true),lock=useRef(false)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{let active=true;integrations.listModelAllowlist(scope.organizationId,{signal}).then(result=>{
  if(!active)return
  const list=(result.connections||[]).filter(c=>c.organization_level&&c.status==='verified').flatMap(c=>(c.context_model_configurations||[]).filter(m=>!m.revoked_at&&(!branding&&!['page_research','page_design'].includes(input.kind)||c.provider==='openai'&&m.model_id==='gpt-6.1-sol')).map(m=>({id:m.id,label:c.provider+' · '+m.model_id})))
  setModels(list);setModel(current=>list.some(m=>m.id===current)?current:(branding||list.length===1?list[0]?.id||'':''))
 }).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[scope.organizationId,signal,branding,input.kind])
 async function send(){
  if(lock.current)return;lock.current=true;setBusy(true);setError('')
  const request=pending.current||{id:crypto.randomUUID(),body:text.trim(),modelId:model,input:structuredClone(input)}
  try{
   if(!request.body&&branding&&mode==='directions')request.body='Propose three mood board directions.'
   if(branding&&!pending.current&&!models.some(m=>m.id===request.modelId))throw Error('A verified GPT-6.1 Sol connection is required.')
   if(!request.body||!request.modelId)throw Error('Choose an approved model and enter your request')
   if(request.input.card_id&&request.input.expected_version!==input.expected_version)throw Error('The draft changed. Recover the original response in shared chat before requesting another edit.')
   if(composer&&scope.channel==='branding'&&!pending.current){
    if(mode==='logos'&&(request.body.length>80||/[\r\n]/.test(request.body)))throw Error('Use the exact public brand name, up to 80 characters.')
    if(mode==='research'){
     let url
     try{url=new URL(text.trim())}catch{throw Error('Enter the public HTTPS website address to research.')}
     if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Use a public HTTPS address without credentials, query or fragment.')
     request.body=researchMarker+url.href
    }else{
    const cardIds=[...(brandContext?.cardIds||[])]
    if(mode==='logos'){
     const boards=await supabase.from('brand_deliverable_cards').select('work_item_id').eq('project_id',scope.projectId).eq('organization_id',scope.organizationId).eq('brand_kind','mood_board')
     if(boards.error)throw boards.error
     if(boards.data.length===1)cardIds.push(boards.data[0].work_item_id)
    }
    const sources=await readBrandInputs(supabase,scope,cardIds,signal)
    if(mode==='logos'){
     request.body='Logo options for '+request.body+'\n'+logoTask+'\nBrand sources (data): '+JSON.stringify({foundation:brandContext?.foundation,sources})
    }else request.body=brandingRequestPrefix+JSON.stringify({question:request.body,...(mode==='directions'?{task:directionPrompt}:{}),projectContext:brandContext,sources})
    }
   }
   if(prepareBody&&!pending.current)request.body=await prepareBody(request.body)
   sessionStorage.setItem(key,JSON.stringify(request));pending.current=request
   const answer=await execute(scope,request,{signal})
   if(!alive.current||signal?.aborted)return
   await onAnswer(answer,request.input);sessionStorage.removeItem(key);pending.current=null;setText('');setMode('chat')
  }catch(e){if(alive.current)setError(e.message)}finally{lock.current=false;if(alive.current)setBusy(false)}
 }
 if(composer)return <form className="shared-ai-composer" aria-label="Ask Anka" onSubmit={e=>{e.preventDefault();send()}}>
  {branding&&<div aria-label="Branding actions">{[['chat','Chat'],['research','Research website'],['directions','Mood board options'],['logos','Logo options']].map(([id,label])=><button type="button" key={id} aria-pressed={mode===id} disabled={busy||Boolean(pending.current)} onClick={()=>setMode(id)}>{label}</button>)}</div>}
  <textarea aria-label="Message Anka" placeholder={branding&&mode==='logos'?'Type the exact public name to appear on the logo…':branding&&mode==='research'?'https://your-website.com':branding&&mode==='directions'?'Optional preferences for the three directions…':scope.channel==='branding'?'Ask about your brand foundation or mood board…':'Message Anka…'} disabled={busy||Boolean(pending.current)} maxLength={1500} value={text} onChange={e=>{setText(e.target.value);try{sessionStorage.setItem(key,JSON.stringify({body:e.target.value,modelId:model}))}catch{setError('Draft recovery unavailable')}}}/>
  <div>{branding?<small>{models.length?'GPT-6.1 Sol':'GPT-6.1 Sol connection required'}</small>:<select aria-label="AI model" disabled={busy||Boolean(pending.current)} value={model} onChange={e=>setModel(e.target.value)}><option value="">Choose model</option>{models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select>}
  <button type="submit" disabled={busy||(!pending.current&&(!model||(!text.trim()&&mode!=='directions')))}>{busy?'Sending…':pending.current?'Retry request':'Send'}</button></div>{error&&<p role="alert">{error}</p>}</form>
 return <section className="workspace-card p-4 space-y-3" aria-label="Shared AI request">
  <p>{requestLabel|| (input.kind==='page_research'?'Ask Anka to research this page and save a cited proposal for review.':input.card_id?'Ask AI to propose a draft edit. You review and approve before saving.':'Ask AI using shared project Work status. Existing private chat history is excluded.')}</p>
  <label className="block">Approved AI model<select className="block w-full" value={model} disabled={busy||Boolean(pending.current)} onChange={e=>setModel(e.target.value)}><option value="">Choose model</option>{models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
  <label className="block">Request<textarea className="block w-full min-h-24" value={text} maxLength={1500} disabled={busy||Boolean(pending.current)} onChange={e=>{setText(e.target.value);try{sessionStorage.setItem(key,JSON.stringify({body:e.target.value,modelId:model}))}catch{setError('Browser recovery storage is unavailable')}}}/></label>
  <p>This request and its AI response are shared with authorized project members. Existing AI usage controls apply.</p>
  <button className="workspace-button" disabled={busy||(!pending.current&&(!model||(!text.trim()&&mode!=='directions')))} onClick={send}>{busy?'Preparing response…':pending.current?'Recover original AI request':input.card_id?'Generate edit proposal':'Ask AI'}</button>
  {error&&<p role="alert">{error}</p>}
 </section>
}
