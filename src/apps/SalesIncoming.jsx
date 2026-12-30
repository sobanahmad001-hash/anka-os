import {withDeadline} from '../data/salesManagerOps.js'
import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesIncoming.css'

const stamp=value=>new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
async function desk(company,action,target,signal){
 const req=supabase.rpc('sales_inbound_desk',{company,action,target})
 const {data,error}=await (signal&&req.abortSignal?req.abortSignal(signal):req)
 if(error?.code==='42501'||error?.code==='PGRST301')throw Error('Check Sales access or sign in again')
 if(error||!data)throw Error('Incoming calls unavailable')
 return data
}
function ring(){
 let audio
 try{
  audio=new AudioContext()
  function tone(){
   const osc=audio.createOscillator(),gain=audio.createGain()
   osc.frequency.value=550
   osc.connect(gain);gain.connect(audio.destination)
   gain.gain.value=.07
   gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.65)
   osc.start();osc.stop(audio.currentTime+.7)
  }
  tone()
  const timer=setInterval(tone,2100)
  return ()=>{clearInterval(timer);audio.close().catch(()=>{})}
 }catch{audio?.close?.().catch(()=>{})}
}

export default function SalesIncoming({org,ready,answer}){
 const [offer,set]=useState(null),[failed,fail]=useState(false)
 const ignored=useRef('')
 useEffect(()=>{
  if(!ready){set(null);return}
  let live=true,pending=false
  set(null);fail(false)
  async function poll(){
   if(!live||pending)return
   if(navigator.onLine===false){fail('Offline');return}
   pending=true
   try{
    const {offer}=await withDeadline(signal=>desk(org,'poll',undefined,signal))
    if(live){set(offer?.id!==ignored.current&&Date.parse(offer?.until)>Date.now()?offer:null);fail(false)}
   }catch(e){if(live)fail(e.message==='timeout'?'Slow connection':e.message?.startsWith('Check Sales')?e.message:'Incoming calls unavailable')}
   finally{pending=false}
  }
  poll()
  const timer=setInterval(poll,3500)
  for(const event of ['focus','online','offline'])window.addEventListener(event,poll)
  document.addEventListener('visibilitychange',poll)
  return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',poll);for(const event of ['focus','online','offline'])window.removeEventListener(event,poll)}
 },[org,ready])
 const id=ready&&offer?.id
 useEffect(()=>{
  if(!id)return
  const title=document.title
  document.title='Incoming call · Anka Sales'
  const stop=ring()
  return ()=>{stop?.();if(document.title==='Incoming call · Anka Sales')document.title=title}
 },[id])
 useEffect(()=>{
  if(!offer)return
  const timer=setTimeout(()=>set(null),Math.max(0,Date.parse(offer.until)-Date.now()))
  return ()=>clearTimeout(timer)
 },[offer])
 if(!ready)return null
 if(failed&&!offer)return <small className="si-offline" role="status">{failed===true?'Incoming calls unavailable':failed} · retrying</small>
 if(!offer)return null
 return <aside className="si-ring" role="alert" aria-label="Incoming call">
  <small>Incoming call · Telnyx</small>
  <h2>{offer.name|| (offer.known?'Team callback':'New or shared number')}</h2>
  {offer.company&&offer.name!==offer.company&&<p>{offer.company}</p>}
  {offer.caller&&<strong dir="ltr">{offer.caller}</strong>}
  {offer.promise&&<p>Next promise · {stamp(offer.promise.due)}<br/>{offer.promise.title}</p>}
  {offer.last&&<p>Last call · {stamp(offer.last.at)}<br/>{offer.last.notes||offer.last.outcome}</p>}
  <div><button onClick={()=>{ignored.current=id;set(null);answer(offer)}}>Answer</button>
   <button onClick={()=>{ignored.current=id;set(null);desk(org,'decline',id).catch(()=>fail(true))}}>Decline</button></div>
 </aside>
}

export function Voicemail({org,id}){
 const [link,set]=useState(''),[label,change]=useState('Play voicemail')
 if(link)return <audio src={link} controls autoPlay onError={()=>{set('');change('Reload voicemail')}}/>
 return <button type="button" onClick={async()=>{
  change('Loading…')
  try{
   const {data}=await supabase.functions.invoke('sales-voice',{body:{company:org,id,op:'voicemail'}})
   if(!data?.link)throw Error()
   set(data.link)
  }catch{change('Voicemail unavailable · Retry')}
 }}>{label}</button>
}

export function IncomingHistory({org,revision,choose}){
 const [items,set]=useState(null),[opened,open]=useState(false),[failed,fail]=useState(false)
 const [version,refresh]=useState(0)
 useEffect(()=>{
  let live=true
  async function load(){
   try{
    const data=await desk(org,'history')
    if(live){set(data.items);fail(false)}
   }catch{if(live){set(null);fail(true)}}
  }
  load()
  const timer=setInterval(()=>{if(!document.hidden)load()},opened?10000:30000)
  return ()=>{live=false;clearInterval(timer)}
 },[org,revision,opened,version])
 const pending=items?.filter(i=>i.review&&!i.reviewed).length
 return <details className="si-history" onToggle={e=>open(e.currentTarget.open)}>
  <summary>Incoming calls &amp; voicemail{pending?' · '+pending+' to review':''}</summary>
  <div><small>Latest 100 calls, with outstanding reviews first. Marking reviewed leaves follow-up tasks open.</small>
   <button onClick={()=>refresh(n=>n+1)}>Refresh</button></div>
  {failed&&<p role="alert">Could not load incoming calls. Refresh to retry.</p>}
  {items?.length===0&&<p>No incoming calls yet.</p>}
  {['Manager review','Contact calls'].map((label,index)=>{
   const rows=items?.filter(i=>!!i.contact===!!index)
   if(!rows?.length)return null
   return <section key={label}><h3>{label}</h3>{rows.map(i=><article key={i.id}>
    <div><strong>{i.name||i.caller||'Private caller'}</strong> · {i.voicemail?'Voicemail':i.answered?'Answered':'Missed'}
     <small>{stamp(i.at)} {i.name&&i.caller} {i.task?' · Follow-up created':''} {i.reviewed?' · Reviewed':''}</small></div>
    {i.contact&&<button onClick={()=>choose(i.contact)}>Conversation</button>}
    {i.voicemail&&<Voicemail org={org} id={i.id}/>}
    {i.review&&!i.reviewed&&<button onClick={async()=>{
     try{await desk(org,'review',i.id);refresh(n=>n+1)}catch{fail(true)}
    }}>Mark reviewed</button>}
   </article>)}</section>
  })}
 </details>
}
