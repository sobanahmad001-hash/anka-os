import VoicePhone from './SalesVoice.jsx'
import {QuickButton,Phone} from './SalesQuickDial.jsx'
import {useContext, useLayoutEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesEmbeddedDialer.css'


// Keep the CRM mounted even if the route check fails. Only Telnyx can dial.
export default function SalesPhone({children,org,onChange,onOpen,manager}) {
  const [access,setAccess] = useState('checking')
  const [attempt,retry] = useState(0)
  useLayoutEffect(()=>{
    let live=true
    if(org)supabase.rpc('sales_voice_route',{company:org}).then(({data,error})=>{
      if(live)setAccess(!error&&data?.provider==='Telnyx'?'ready':'unavailable')
    }).catch(()=>{if(live)setAccess('unavailable')})
    return ()=>{live=false}
  },[org,attempt])
  if(!org)return children
  return <VoicePhone Phone={Phone} onOpen={onOpen} manager={manager} org={org} onChange={onChange} access={access}
    retry={()=>{setAccess('checking');retry(n=>n+1)}}>{children}</VoicePhone>
}

export function useDialBusy(){
  return !!useContext(Phone)?.busy
}

export function PhoneHealth(){
  const desk=useContext(Phone)
  if(!desk)return null
  return <div className="sales-phone-tools"><QuickButton/><button type="button" className="sales-phone-health" data-state={desk.label}
    aria-label={desk.label} title="Test phone access and microphone without calling anyone"
    disabled={desk.busy||desk.access==='checking'||desk.label==='Offline'} onClick={desk.check}>
    <span>{desk.label}</span>
  </button></div>
}

export function CheckedDial({id,compact=false}) {
  const desk = useContext(Phone)
  const current = useRef(null)
  const targets=desk?.targets
  useLayoutEffect(()=>{
    if(!targets||!id)return
    const key={}
    targets.current.set(key,id)
    return ()=>{targets.current.delete(key)}
  },[targets,id])
  useLayoutEffect(()=>()=>{
    current.current?.abort()
    current.current = null
  },[id])
  function dial() {
    if (!desk?.ready || desk.busy) return
    current.current = new AbortController()
    desk.request(id,current.current.signal)
  }
  return <span className="ch-choices">
    <button type="button" disabled={!desk?.ready || desk.busy} onClick={dial}>
      {compact && <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z"/></svg>}
      {desk?.busy?desk.phase:'Call'}
    </button>
    {desk?.access==='unavailable'&&<span role="alert">Telnyx unavailable. <button type="button" onClick={desk.retry}>Retry</button></span>}
  </span>
}
