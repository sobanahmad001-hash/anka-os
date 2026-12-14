import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {startApify,readApify} from '../sales-hunter/apify.js'

const org='8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers})

async function handler(req:Request){
 if(req.method==='OPTIONS')return reply({})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 try{
  const token=req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!token)return reply({error:'Sign in to Sales.'},401)
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}})
  const {data:{user},error}=await db.auth.getUser(token)
  if(error||!user||user.app_metadata?.workspace_scope!=='sales')return reply({error:'Sales account required.'},403)
  const body=await req.json()
  if(!body||Object.keys(body).length!==1||typeof body.id!=='string'||!(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id)))return reply({error:'Choose a saved search.'},400)
  async function service(op:string,input:Record<string,unknown>={}){
   const {data,error}=await db.rpc('sales_generation_service',{org,actor:user!.id,request_id:body.id,op,input})
   if(error)throw Error('Request unavailable')
   return data
  }
  const job=await service('take')
  if(job.phase==='reserved'){
   const started=await startApify(job.token,job.criteria)
   return reply(await service('bind',{runId:started.runId}))
  }
  if(job.phase==='running'){
   const run=await readApify(job.token,job.runId,job.criteria)
   return reply(await service('finish',{status:run.status,items:run.items,cost:run.cost}))
  }
  return reply({phase:job.phase})
 }catch{return reply({error:'Unable to confirm search status. Check the existing request.'},409)}
}
Deno.serve(rejectOAuthClients(handler))
