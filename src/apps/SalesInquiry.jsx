import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './salesWork.css'

export default function Inquiry(){
 const [state,set]=useState('')
 const prior=useRef()
 async function send(e){
  e.preventDefault()
  if(state==='sending')return
  const inquiry=Object.fromEntries(new FormData(e.currentTarget))
  const params=new URLSearchParams(window.location.search)
  for(const name of ['utm_campaign','utm_source','utm_medium'])inquiry[name]=(params.get(name)||'').slice(0,120)
  const key=JSON.stringify(inquiry)
  if(prior.current?.key!==key)prior.current={key,id:crypto.randomUUID()}
  set('sending')
  try{
   const {error}=await supabase.rpc('sphere_inquiry',{request_id:prior.current.id,inquiry})
   if(error)throw error
   set('done')
  }catch{set('Please check your details and try again in a few minutes.')}
 }
 return <main style={{background:'#f6f6ef',minHeight:'100dvh',height:'100%',overflow:'auto',padding:'6vh 5vw',color:'#19352f'}}>
 <div style={{maxWidth:620,margin:'auto'}}><b>ANKA SPHERE</b>
 <h1 style={{fontSize:'clamp(30px,5vw,50px)',lineHeight:1.1,margin:'2rem 0'}}>Tell us about your project</h1>
 {state==='done'?<p role="status">Thank you. Your inquiry has been received.</p>:
 <section className="sw"><form onSubmit={send} style={{gridTemplateColumns:'1fr'}}>
 <label>Name<input name="name" autoComplete="name" required minLength={2} maxLength={120}/></label>
 <label>Business email<input name="email" autoComplete="email" type="email" required maxLength={254}/></label>
 <label>Company (optional)<input name="company" autoComplete="organization" maxLength={160}/></label>
 <input type="hidden" name="fax"/>
 <label>What would you like help with?<textarea required name="message" rows={5} minLength={10} maxLength={2000}/></label>
 <small>We’ll use these details to review and respond to your inquiry. Please leave out passwords and sensitive information.</small>
 <button disabled={state==='sending'}>{state==='sending'?'Submitting…':'Submit inquiry'}</button>
 {state&&state!=='sending'&&<p role="alert">{state}</p>}</form></section>}</div></main>
}
