import {supabase} from '../lib/supabase.js'

const endpoints=Object.freeze({
 hrm:'https://hrm-backend-production-9e70.up.railway.app/api/company-desk',
 diversify:'https://anka-os-backend-production.up.railway.app/api/company-desk'
})
export async function companyRequest(source,input,signal){
 if(!Object.hasOwn(endpoints,source))throw Error('Unknown service')
 const payload=JSON.stringify(input)
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload))
 const p_hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
 const {data:ticket,error}=await supabase.rpc('company_ticket',{p_source:source,p_hash,p_deal:input.op==='accept'?input.deal:null}).abortSignal(signal)
 if(error||!ticket)throw Error('Account unavailable. Check your account link and sign-in.')
 const res=await fetch(endpoints[source],{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},
  signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),body:JSON.stringify({ticket,payload})})
 if(!res.ok)throw Error(res.status===403?'Access denied. Check your role and account link.':'Could not confirm this action. Check the latest record before retrying.')
 return res.json()
}
