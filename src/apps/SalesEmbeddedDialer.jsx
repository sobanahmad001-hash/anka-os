import VoicePilot from './SalesVoice.jsx'
import {createContext, useContext, useLayoutEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {callInFrame, checkedPhone, embeddedCall, dialerPage, fallbackPage, listenForReceipt} from '../data/salesEmbeddedDialer.js'
import './salesEmbeddedDialer.css'

const Phone = createContext(null)

// One phone per signed-in Sales workspace, independent of the selected record.
export default function SalesPhone({children,org,onChange}) {
  const [pilot,setPilot]=useState(org?null:false)
  useLayoutEffect(()=>{
    let live=true
    if(org)supabase.rpc('sales_voice_route',{company:org}).then(({data})=>{
      if(live)setPilot(data?.provider==='Telnyx')
    }).catch(()=>{if(live)setPilot(false)})
    return ()=>{live=false}
  },[org])
  if(pilot===null)return <p>Loading phone…</p>
  if(pilot)return <VoicePilot Phone={Phone} org={org} onChange={onChange} fallback={()=>setPilot(false)}>{children}</VoicePilot>
  return <HippoPhone>{children}</HippoPhone>
}

function HippoPhone({children}) {
  const frame = useRef(null), loaded = useRef(false), active = useRef(null)
  const [panel, show] = useState('off')
  const [busy, setBusy] = useState(false)
  const [message, say] = useState('')
  const [number, display] = useState('')
  const [external, setExternal] = useState(false)

  function release() {
    const job = active.current
    active.current = null
    job?.cleanup?.()
    job?.popup?.close()
  }
  useLayoutEffect(() => () => release(), [])

  function finish(job, text) {
    if (active.current !== job) return
    release()
    setBusy(false)
    say(text)
  }
  function open() {
    show('open')
    if (panel === 'off') say('If prompted, sign in to CallHippo here.')
  }
  function close() {
    if (number && !window.confirm('Closing the phone can disconnect a call. Close it now?')) return
    release()
    loaded.current = false
    setBusy(false)
    display('')
    say('')
    show('off')
  }

  async function send(job) {
    if (active.current !== job || job.started) return
    job.started = true
    say('Checking contact…')
    try {
      const {phone,reference} = job.popup ? {phone:await checkedPhone(supabase, job.id)} : await embeddedCall(supabase, job.id)
      if (active.current !== job || job.signal.aborted) return
      job.cleanup()
      if (job.popup) {
        job.popup.location.replace(fallbackPage(phone))
        job.popup = null
        finish(job,'Opened in a separate window.')
        return
      }
      display(phone)
      say('Waiting for CallHippo…')
      job.cleanup = listenForReceipt(window,frame.current,ok => finish(job,ok
        ? 'Request received. Check call status in CallHippo.'
        : 'No confirmation. Check CallHippo before trying again to avoid calling twice.'))
      callInFrame(frame.current,phone,reference)
    } catch (error) {
      if (active.current !== job) return
      const text = error.message || 'Unable to open this number.'
      if (!job.signal.aborted) job.report(text)
      finish(job,text)
    }
  }
  function request(id, signal, report) {
    if (active.current || signal.aborted) return
    const job = {id, signal, report}
    if (external) {
      job.popup = window.open('about:blank','_blank','popup,width=440,height=680')
      if (!job.popup) { report('Allow pop-ups or switch to the embedded dialer.'); return }
      job.popup.opener = null
    } else {
      show('open')
    }
    active.current = job
    setBusy(true)
    const cancel = () => finish(job,'Contact changed. No request sent.')
    signal.addEventListener('abort',cancel,{once:true})
    const timeout = setTimeout(() => finish(job,'The phone or contact check took too long. No request sent.'),10000)
    job.cleanup = () => { clearTimeout(timeout); signal.removeEventListener('abort',cancel) }
    if (external || loaded.current) send(job)
    else say('Opening CallHippo…')
  }
  function ready() {
    loaded.current = true
    const job = active.current
    if (job && !job.started) send(job)
  }

  return <Phone.Provider value={{request,open,busy,external}}>
    {children}
    {panel !== 'off' && <aside className={'ch-panel'+(panel==='mini'?' ch-mini':'')} aria-label="CallHippo phone">
      <div className="ch-title">
        <div><strong>CallHippo</strong>{number && <span>Last request · {number}</span>}</div>
        <button className="ch-control" type="button" onClick={()=>show(panel==='mini'?'open':'mini')}>{panel==='mini'?'Show phone':'Minimize phone'}</button>
        <button className="ch-control" type="button" aria-label="Close phone" onClick={close}>✕</button>
      </div>
      <iframe ref={frame} title="CallHippo dialer" src={dialerPage} allow="microphone" referrerPolicy="no-referrer" onLoad={ready}/>
      <div className="ch-tools">
        <p role="status">{message}</p>
        <label><input type="checkbox" checked={external} disabled={busy}
          onChange={e=>setExternal(e.target.checked)}/> Open future calls in a separate window</label>
      </div>
    </aside>}
  </Phone.Provider>
}

export function CheckedDial({id,compact=false}) {
  const desk = useContext(Phone)
  const [failure,setFailure] = useState(null)
  const current = useRef(null)
  useLayoutEffect(()=>()=>{
    current.current?.abort()
    current.current = null
  },[id])
  function dial() {
    if (!desk || desk.busy) return
    setFailure(null)
    current.current = new AbortController()
    desk.request(id,current.current.signal,text=>setFailure({id,text}))
  }
  return <span className="ch-choices">
    <button type="button" disabled={!desk || desk.busy} onClick={dial}>
      {compact && <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 3h4l2 5-3 2c1 3 3 5 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z"/></svg>}
      {desk?.busy?'Checking…':desk?.external?'Call in window':'Call'}
    </button>
    <button type="button" className="ch-control" disabled={!desk} onClick={()=>desk.open()}>Open dialer</button>
    {failure?.id===id&&<span role="alert">{failure.text}</span>}
  </span>
}
