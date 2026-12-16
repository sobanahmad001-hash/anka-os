import {MailCheckError,verifyHostinger} from './hostinger.ts'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'

const ORG='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'}
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers})

class Failure extends Error {
  constructor(message:string,readonly status:number){super(message)}
}
type Payload=Record<string,unknown>
type Services={
  user:(bearer:string)=>Promise<string>
  call:(actor:string,op:string,payload:Payload)=>Promise<unknown>
  verify:(address:string,password:string)=>Promise<void>
}
function envKey(modern:string,legacy:string) {
  const keys=Deno.env.get(modern)
  return (keys && JSON.parse(keys).default)||Deno.env.get(legacy)||''
}
function production():Services {
  const base=Deno.env.get('SUPABASE_URL')
  const secret=envKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY')
  const publicKey=envKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY')
  if(!base||!secret||!publicKey)throw new Failure('Mailbox connection service is unavailable.',503)
  return {
    user:async bearer=>{
      const res=await fetch(base+'/auth/v1/user',{headers:{apikey:publicKey,Authorization:bearer},signal:AbortSignal.timeout(8000)})
      if(!res.ok)throw new Failure('Sign in to Sales again.',401)
      const user=await res.json()
      if(!user.id||user.app_metadata?.workspace_scope!=='sales')throw new Failure('Sales agent access required.',403)
      return user.id
    },
    call:async (actor,op,payload)=>{
      const rpcHeaders:Record<string,string>={apikey:secret,'Content-Type':'application/json'}
      if(!secret.startsWith('sb_secret_'))rpcHeaders.Authorization='Bearer '+secret
      const res=await fetch(base+'/rest/v1/rpc/sales_mail_transport',{method:'POST',headers:rpcHeaders,
        body:JSON.stringify({org:ORG,actor,op,payload}),signal:AbortSignal.timeout(8000)})
      if(!res.ok){
        const msg=(await res.json().catch(()=>({}))).message
        if(msg==='Sales agent access required'||msg==='Assigned contact required')throw new Failure(msg,403)
        if(msg==='Connect your mailbox'||msg==='Reconnect the original mailbox')throw new Failure(msg,409)
        throw new Failure('Mailbox access or connection could not be confirmed.',503)
      }
      return res.json()
    },
    verify:verifyHostinger
  }
}
async function fields(req:Request):Promise<Payload> {
  const reader=req.body?.getReader()
  if(!reader)throw new Failure('Invalid mailbox request.',400)
  const buffer=new Uint8Array(4096)
  let used=0
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      if(used+value.length>buffer.length){await reader.cancel();throw new Failure('Invalid request size.',413)}
      buffer.set(value,used);used+=value.length
    }
    const data=JSON.parse(new TextDecoder().decode(buffer.subarray(0,used)))
    if(!data||typeof data!=='object'||Array.isArray(data))throw new Error()
    return data
  }catch(e){if(e instanceof Failure)throw e;throw new Failure('Invalid mailbox request.',400)}
  finally{reader.releaseLock()}
}
function salesBearer(req:Request){
  const auth=req.headers.get('Authorization')||''
  try{
    const match=/^Bearer ([^\s.]+)\.([^\s.]+)\.([^\s.]+)$/i.exec(auth)
    if(!match)throw new Error()
    const part=match[2].replace(/-/g,'+').replace(/_/g,'/')
    const claims=JSON.parse(atob(part))
    if(claims.role!=='anka_sales_only'||claims.client_id)throw new Failure('Sales agent access required.',403)
  }catch(e){if(e instanceof Failure)throw e;throw new Failure('Sign in to Sales again.',401)}
  return auth
}
export function createHandler(service:()=>Services=production) {
  return async (req:Request)=>{
    if(req.method==='OPTIONS')return reply({})
    if(req.method!=='POST')return reply({error:'POST required.'},405)
    try{
      // Token inspection only denies requests. GoTrue verifies the signed bearer below.
      const bearer=salesBearer(req)
      const data=await fields(req)
      const allowed:Record<string,string[]>={status:[],connect:['address','password'],list:['contact']}
      if(typeof data.action!=='string'||!Object.hasOwn(allowed,data.action)||
        Object.keys(data).some(k=>k!=='action'&&!allowed[data.action as string].includes(k)))throw new Failure('Unsupported mailbox action.',400)
      const db=service()
      const actor=await db.user(bearer)
      const status=await db.call(actor,'status',{}) as {address?:string}
      if(data.action==='status')return reply({...status,can_connect:true,can_sync:false,delivery:false})
      if(data.action==='list'){
        if(typeof data.contact!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.contact))throw new Failure('Choose one assigned contact.',400)
        return reply(await db.call(actor,'list',{contact:data.contact}))
      }
      const address=typeof data.address==='string'?data.address.trim().toLowerCase():''
      if(address.length>254||!(/^[a-z0-9._+%-]+@ankasphere\.com$/).test(address)||
        typeof data.password!=='string'||data.password.length<1||data.password.length>512||/[\x00-\x1f\x7f]/.test(data.password)){
        throw new Failure('Enter your Anka Sphere work mailbox and mailbox password.',400)
      }
      if(status.address&&status.address!==address)throw new Failure('Reconnect the original mailbox.',409)
      try{await db.verify(address,data.password)}catch(error){
        if(error instanceof MailCheckError){
          console.warn('Hostinger verification stage',error.stage)
          throw new Failure(error.message,422)
        }
        throw new Failure('Mailbox verification could not finish. Try again later.',422)
      }
      const saved=await db.call(actor,'connect',{address,password:data.password}) as {connected?:boolean}
      if(!saved.connected)throw new Failure('Mailbox connection was not saved.',503)
      return reply({connected:true,address})
    }catch(error){
      return error instanceof Failure?reply({error:error.message},error.status):reply({error:'Mailbox connection service is unavailable.'},503)
    }
  }
}
if(import.meta.main)Deno.serve(rejectOAuthClients(createHandler()))
