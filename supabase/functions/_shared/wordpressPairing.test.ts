import {exchangeWordPressPair} from './wordpressPairing.ts'
const origin='https://pair.example.com',projectId='11111111-1111-4111-8111-111111111111'
const input={origin,projectId,code:'a'.repeat(64),verifier:'b'.repeat(64),mode:'staging' as const}
const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']) as CryptoKeyPair,jwk=await crypto.subtle.exportKey('jwk',keys.privateKey)
const secret=jwk.d!,username='anka_pair_'+'d'.repeat(32),password='x'.repeat(24)
function fixture(){
 const calls:any[]=[]
 const options={env:(key:string)=>key==='WORDPRESS_PAIRING_SIGNING_JWK'?JSON.stringify(jwk):JSON.stringify([origin]),resolver:async()=>['93.184.216.34'],fetcher:async(url:any,init:any)=>{calls.push({url,init});return Response.json({project_id:projectId,mode:'staging',base_url:origin,username,application_password:password})}}
 return {calls,options}
}
function assert(v:unknown){if(!v)throw Error('Assertion failed')}
async function rejects(fn:()=>Promise<unknown>){try{await fn()}catch(e){assert(!String(e).includes(secret)&&!String(e).includes(password));return}throw Error('Expected rejection')}
Deno.test('pair exchange sends proof and trust key only to exact trusted HTTPS server',async()=>{const f=fixture();const result=await exchangeWordPressPair(input,f.options);assert(result.username===username&&result.applicationPassword===password);assert(f.calls.length===1&&f.calls[0].url===origin+'/wp-json/anka-pair/v1/exchange'&&f.calls[0].init.redirect==='error'&&typeof f.calls[0].init.headers['X-Anka-Pairing-Signature']==='string')})
Deno.test('pair rejects malformed input, private DNS, absent trust and disabled origin before transport',async()=>{
 for(const change of [{origin:'http://pair.example.com'},{origin:origin+'/path'},{projectId:'wrong'},{code:'x'},{verifier:'_'.repeat(64)},{mode:'other'}]){const f=fixture();await rejects(()=>exchangeWordPressPair({...input,...change} as any,f.options));assert(f.calls.length===0)}
 for(const options of [{resolver:async()=>['127.0.0.1']},{resolver:async()=>[]},{env:()=>undefined},{env:(key:string)=>key==='WORDPRESS_PAIRING_SIGNING_JWK'?'{}':JSON.stringify([origin])}]){const f=fixture();await rejects(()=>exchangeWordPressPair(input,{...f.options,...options}));assert(f.calls.length===0)}
})
Deno.test('pair rejects cross-project/mode/origin and malformed credential responses',async()=>{for(const change of [{project_id:'22222222-2222-4222-8222-222222222222'},{mode:'production'},{base_url:'https://else.example.com'},{username:'administrator'},{application_password:'wrong'}]){const f=fixture();await rejects(()=>exchangeWordPressPair(input,{...f.options,fetcher:async()=>Response.json({project_id:projectId,mode:'staging',base_url:origin,username,application_password:password,...change})}))}})
Deno.test('upstream errors and large responses never reflect credentials',async()=>{for(const response of [new Response(secret,{status:403}),Response.json({padding:'x'.repeat(5000)})]){const f=fixture();await rejects(()=>exchangeWordPressPair(input,{...f.options,fetcher:async()=>response}))}})
