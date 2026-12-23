import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

export default function SalesPeopleEntry({origin}) {
 const [message,setMessage]=useState('')
 const stop=useRef(null)
 useEffect(()=>()=>stop.current?.(),[])
 function launch(){
  stop.current?.()
  const tab=window.open(origin+'/anka','_blank')
  if(!tab){setMessage('Allow a new HRM tab or use Open HRM below.');return}
  setMessage('Waiting for HRM…')
  let active=true
  function cancel(){
   active=false
   window.clearTimeout(timer)
   window.removeEventListener('message',receive)
  }
  const timer=window.setTimeout(()=>{cancel();setMessage('No response. Try again or use Open HRM.')},30000)
  async function receive(event){
   if(event.origin!==origin||event.source!==tab||event.data?.type!=='anka-people-ready')return
   window.removeEventListener('message',receive)
   try{
    const {data,error}=await supabase.rpc('people_hr_pass')
    if(!active)return
    if(error||typeof data!=='string'||!/^[a-f0-9]{64}$/.test(data))throw Error()
    tab.postMessage({type:'anka-people-entry',code:data},origin)
    setMessage('Check the HRM tab to confirm sign-in.')
   }catch{
    if(active){
     tab.postMessage({type:'anka-people-entry'},origin)
     setMessage('Sign-in unavailable. Ask HR to verify the link or use Open HRM.')
    }
   }finally{cancel()}
  }
  stop.current=cancel
  window.addEventListener('message',receive)
 }
 return <><button type="button" className="workspace-button text-sm" onClick={launch}>Continue with Anka Sales</button>
 {message&&<small role="status">{message}</small>}</>
}
