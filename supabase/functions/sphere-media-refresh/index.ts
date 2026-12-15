import {rejectOAuthClients} from '../_shared/oauthBoundary.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.112.4'
import {pollMediaGeneration,ingestMediaGeneration} from '../design-workshop/mediaExecution.ts'
const id=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
Deno.serve(rejectOAuthClients(async request=>{
  const deny=()=>new Response(null,{status:403})
  if(request.method!=='POST'||Number(request.headers.get('content-length')||'0')>256)return deny()
  try {
    const {job,token}=await request.json()
    if(typeof job!=='string'||typeof token!=='string'||!id.test(job)||!id.test(token))return deny()
    const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data,error}=await admin.rpc('sphere_media_claim',{p_job:job,p_token:token})
    if(error||data?.job_id!==job||!data.org||!data.actor||!data.operation_key)return deny()
    const scope=Object.assign(admin,{organizationId:data.org})
    const operation={operation_key:data.operation_key}
    let state=await pollMediaGeneration(scope,operation,data.actor)
    if(state.id!==job)return deny()
    if(state.status==='provider_completed')state=await ingestMediaGeneration(scope,operation,data.actor)
    if(state.id!==job)return deny()
    return new Response(null,{status:204})
  } catch {return deny()}
}))
