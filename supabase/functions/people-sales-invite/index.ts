import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
// Only HRM's production connector can reserve a Sales-only account. The
// existing Auth triggers consume the one-use reservation and set its scope.
type Env=(name:string)=>string|undefined
type Send=(input:string,init:RequestInit)=>Promise<Response>
const reply=(status:number,result:string)=>Response.json({result},{status,headers:{'cache-control':'no-store'}})
export async function dispatch(req:Request,env:Env,send:Send){
 const key=req.headers.get('x-anka-people')
 if(req.method!=='POST'||!key||!/^[0-9a-f]{64}$/.test(key)||req.headers.has('origin'))return reply(403,'denied')
 const url=env('SUPABASE_URL'),service=env('SUPABASE_SERVICE_ROLE_KEY'),anon=env('SUPABASE_ANON_KEY')
 if(!url||!anon||!service)return reply(503,'unavailable')
 const command=async(op:string,p:Record<string,string>)=>{
  const result=await send(url+'/rest/v1/rpc/people_sales_command',{method:'POST',redirect:'error',
   headers:{'Content-Type':'application/json',apikey:anon,Authorization:'Bearer '+anon,'x-anka-people':key},
   body:JSON.stringify({op,p})})
  if(!result.ok)throw Error('Unconfirmed')
  return await result.json()
 }
 try{
  const data=await req.json()
  if(!data||typeof data.address!=='string'||typeof data.id!=='string'||typeof data.actor!=='string'||
    Object.keys(data).some(k=>!['id','actor','address','proof'].includes(k)))return reply(400,'invalid')
  const address=data.address.trim().toLowerCase()
  const {nonce}=await command('reserve',{...data,address})
  if(!nonce)throw Error()
  const res=await send(url+'/auth/v1/invite?redirect_to='+encodeURIComponent('https://anka-os.vercel.app/auth/callback'),{
   method:'POST',redirect:'error',headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},
   body:JSON.stringify({email:address,data:{sales_invitation:nonce,department:'sales',full_name:address.split('@')[0]}})})
  if(!res.ok)throw Error()
  const user=await res.json()
  if(!user?.id||user.email?.toLowerCase()!==address)throw Error()
  const final=await command('finish',{id:data.id,nonce,target:user.id})
  if(final?.result==='invited')return reply(200,'invited')
 }catch{ /* Never retry mail on an ambiguous outcome. */ }
 return reply(409,'review')
}
if(import.meta.main)Deno.serve(rejectOAuthClients(req=>dispatch(req,k=>Deno.env.get(k),fetch)))
