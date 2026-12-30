import {inbox,submit,type Envelope} from './delivery.ts'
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
  call:(actor:string,op:string,payload:Payload,org?:string)=>Promise<unknown>
  send?:typeof submit
  sync?:typeof inbox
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
      if(!user.id||!['sales',undefined,null].includes(user.app_metadata?.workspace_scope))throw new Failure('Sales agent access required.',403)
      return user.id
    },
    call:async (actor,op,payload,org=ORG)=>{
      const rpcHeaders:Record<string,string>={apikey:secret,'Content-Type':'application/json'}
      if(!secret.startsWith('sb_secret_'))rpcHeaders.Authorization='Bearer '+secret
      const reserve=op==='reserve'
      const rpc=reserve?'sales_profile_mail_reserve':'sales_mail_transport'
      const res=await fetch(base+'/rest/v1/rpc/'+rpc,{method:'POST',headers:rpcHeaders,
        body:JSON.stringify(reserve?{org,actor,payload}:{org,actor,op,payload}),signal:AbortSignal.timeout(8000)})
      if(!res.ok){
        const msg=(await res.json().catch(()=>({}))).message
        if(msg==='Sales agent access required'||msg==='Assigned contact required')throw new Failure(msg,403)
        if(['Connect your mailbox','Reconnect the original mailbox','Reconnect your mailbox','Check previous delivery before repeating',
          'Resolve duplicate addresses before syncing','Email suppressed','Email restricted','Choose one valid contact email','Request content changed'].includes(msg))throw new Failure(msg,409)
        throw new Failure('Mailbox access or connection could not be confirmed.',503)
      }
      return res.json()
    },
    send:submit,sync:inbox,verify:verifyHostinger
  }
}
async function fields(req:Request):Promise<Payload> {
  const reader=req.body?.getReader()
  if(!reader)throw new Failure('Invalid mailbox request.',400)
  const buffer=new Uint8Array(150000)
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
function salesBearer(req:Request,scoped:boolean){
  const auth=req.headers.get('Authorization')||''
  try{
    const match=/^Bearer ([^\s.]+)\.([^\s.]+)\.([^\s.]+)$/i.exec(auth)
    if(!match)throw new Error()
    const part=match[2].replace(/-/g,'+').replace(/_/g,'/')
    const claims=JSON.parse(atob(part))
    if((claims.role!=='anka_sales_only'&&!(scoped&&claims.role==='authenticated'))||claims.client_id)throw new Failure('Sales agent access required.',403)
  }catch(e){if(e instanceof Failure)throw e;throw new Failure('Sign in to Sales again.',401)}
  return auth
}
export function createHandler(service:()=>Services=production) {
  return async (req:Request)=>{
    if(req.method==='OPTIONS')return reply({})
    if(req.method!=='POST')return reply({error:'POST required.'},405)
    try{
      // Token inspection only denies requests. GoTrue verifies the signed bearer below.
      const data=await fields(req)
      const org=data.org===undefined?ORG:data.org
      if(typeof org!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(org))throw new Failure('Choose a Sales organization.',400)
      const bearer=salesBearer(req,data.org!==undefined)
      const allowed:Record<string,string[]>={status:[],connect:['address','password'],list:['contact'],
        send:['contact','expected','request','subject','body','parent'],sync:['contact','expected']}
      if(typeof data.action!=='string'||!Object.hasOwn(allowed,data.action)||
        Object.keys(data).some(k=>k!=='action'&&k!=='org'&&!allowed[data.action as string].includes(k)))throw new Failure('Unsupported mailbox action.',400)
      const db=service()
      const actor=await db.user(bearer)
      // The verified identity is mandatory. Every operation rechecks current
      // membership and reads only this actor's mailbox within the selected org.
      const call=(op:string,payload:Payload)=>db.call(actor,op,payload,org)
      const status=await call('status',{}) as {address?:string}
      if(data.action==='status')return reply({...status,can_connect:true,can_sync:!!db.sync,delivery:!!db.send})
      if(data.action==='send'||data.action==='sync'){
        const uuid=(x:unknown)=>typeof x==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(x)
        const address=(x:unknown)=>typeof x==='string'&&x.length<=254&&/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]+$/.test(x)
        const {contact,expected,request,subject,body,parent}=data
        if(!uuid(contact)||!address(expected))throw new Failure('Choose an assigned contact with a valid email.',400)
        if(!status.address||!db.send||!db.sync)throw new Failure('Connect your mailbox first.',409)
        const valid=(info:Envelope)=>info.sender===status.address&&address(info.sender)&&info.sender.endsWith('@ankasphere.com')&&
          info.recipient===expected&&typeof info.password==='string'&&!!info.password&&!/[\x00-\x1f\x7f]/.test(info.password)
        const reconnect=(info:Envelope)=>call('auth_failed',{version:info.version}).catch(()=>null)
        if(data.action==='sync'){
          const info=await call('sync',{contact}) as Envelope
          if(!valid(info))throw new Failure('Refresh the contact and check the mailbox address.',409)
          try{
            const {more,...page}=await db.sync(info)
            await call('receive',{contact,...page})
            return reply({more,count:page.messages.length})
          }catch(e){
            if(e instanceof MailCheckError&&e.stage==='imap_rejected'){
              await reconnect(info)
              throw new Failure('Reconnect your mailbox in My Day.',409)
            }
            throw new Failure('Could not check replies. Try again later.',503)
          }
        }
        if(!uuid(request)||(parent!=null&&!uuid(parent))||typeof subject!=='string'||!subject.trim()||
          subject.length>240||/[\x00-\x1f\x7f]/.test(subject)||typeof body!=='string'||!body.trim()||
          body.length>32000||body.includes('\0'))throw new Failure('Check the subject and message.',400)
        const info=await call('reserve',{contact,request,subject,body,parent}) as Envelope&{duplicate?:boolean;state?:string}
        if(info.duplicate)return reply({state:info.state})
        if(!valid(info)){
          await call('finish',{contact,request,state:'rejected'})
          throw new Failure('Refresh the contact and verify the recipient before sending.',409)
        }
        const receipt=await db.send(info,body).catch(()=>({state:'unknown',reconnect:false}))
        // Never repeat SMTP if the acknowledgement or history update is interrupted.
        const saved=await call('finish',{contact,request,state:receipt.state}).catch(()=>null) as {state?:string}|null
        if(receipt.reconnect)await reconnect(info)
        return reply({state:saved?.state||'unknown'})
      }
      if(data.action==='list'){
        if(typeof data.contact!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.contact))throw new Failure('Choose one assigned contact.',400)
        return reply(await call('list',{contact:data.contact}))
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
      const saved=await call('connect',{address,password:data.password}) as {connected?:boolean}
      if(!saved.connected)throw new Failure('Mailbox connection was not saved.',503)
      return reply({connected:true,address})
    }catch(error){
      return error instanceof Failure?reply({error:error.message},error.status):reply({error:'Mailbox connection service is unavailable.'},503)
    }
  }
}
if(import.meta.main)Deno.serve(rejectOAuthClients(createHandler()))
