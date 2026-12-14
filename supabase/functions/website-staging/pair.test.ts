import {handler} from './index.ts'
const id=(n:number)=>'a0000000-0000-4000-8000-'+String(n).padStart(12,'0'),origin='https://stage.example.com'
const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']) as CryptoKeyPair,jwk=await crypto.subtle.exportKey('jwk',keys.privateKey)
function assert(v:unknown){if(!v)throw Error('Pairing handler assertion failed')}
for(const scenario of ['valid','unauthorized','wrong project','wrong receiver','lost response'])Deno.test('staging pairing: '+scenario,async()=>{
 const calls:string[]=[],writes:any[]=[],password='a'.repeat(24),username='anka_pair_'+'b'.repeat(32)
 const ctx:any={organizationId:id(1),projectId:id(2),engagementId:id(3),user:{id:id(4)},membership:{member_kind:'team',status:'active',role:scenario==='unauthorized'?'contributor':'system_owner'},userClient:{rpc:async()=>({data:[]})},admin:{rpc:async(name:string,args:any)=>{assert(name==='save_project_wordpress_credential');writes.push(args);return {data:id(5)}}}}
 const response=await handler(new Request('https://edge.example.com',{method:'POST',body:JSON.stringify({action:'pair',organization_id:id(1),project_id:scenario==='wrong project'?id(9):id(2),engagement_id:id(3),base_url:origin,code:'c'.repeat(64),verifier:'d'.repeat(64)})}),{
  resolveContext:async()=>ctx,env:key=>key==='WORDPRESS_PAIRING_SIGNING_JWK'?JSON.stringify(jwk):JSON.stringify([origin]),resolver:async()=>['93.184.216.34'],fetcher:async(url,init)=>{
   calls.push(String(url));if(String(url).endsWith('/exchange')){
    const h=init!.headers as Record<string,string>;assert(await crypto.subtle.verify('Ed25519',keys.publicKey,Uint8Array.from(atob(h['X-Anka-Pairing-Signature']),x=>x.charCodeAt(0)),new TextEncoder().encode('anka-pair-v1\n'+h['X-Anka-Pairing-Time']+'\n'+origin+'\n'+init!.body)))
    if(scenario==='lost response')throw Error('fixture network loss')
    return Response.json({project_id:id(2),mode:'staging',base_url:origin,username,application_password:password})
   }
   assert((init!.headers as any).Authorization==='Basic '+btoa(username+':'+password))
   if(String(url).includes('/users/me'))return Response.json({id:7})
   return Response.json({protocol:'anka-stage-v1',wordpress_version:'7.1.3',php_version:'8.3.37',compiler:'anka-native-block-v1',environment:scenario==='wrong receiver'?'production':'staging',site_id:id(6),base_url:origin,published:false})
  }
 })
 const body=await response.json();assert(!JSON.stringify(body).includes(password)&&!JSON.stringify(body).includes(jwk.d!))
 if(scenario==='valid'){assert(response.status===200&&body.data.connection_id===id(5)&&writes.length===1&&writes[0].p_password===password&&calls.length===3)}else{assert(response.status>=400&&writes.length===0);if(['unauthorized','wrong project'].includes(scenario))assert(calls.length===0)}
})
