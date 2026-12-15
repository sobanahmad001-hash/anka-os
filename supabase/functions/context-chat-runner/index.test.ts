import { GoTrueClient } from 'npm:@supabase/auth-js@2.112.4'
import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1.0.14'
import { chatEndpoint, handleRequest, requireOpenAiCanonicalContextChoice, requirePrivateChatPaidExecution, requirePrivateConversationAccess } from './index.ts'
import { buildPrivateConversationPrompt, canonicalOpenAiContext } from '../_shared/contextChatPrompt.js'

Deno.test('ordinary project Send grounds two fresh unscoped chats through user readers and fails closed on unavailable scope', async () => {
 const id='ee000000-0000-4000-8000-000000000001', chatA='ee000000-0000-4000-8000-000000000002', chatB='ee000000-0000-4000-8000-000000000003'
 const oldFetch=globalThis.fetch,oldGet=Deno.env.get,oldRefresh=GoTrueClient.prototype.startAutoRefresh
 GoTrueClient.prototype.startAutoRefresh=async()=>{}
 const rate={provider:'openai',model_id:'verified',verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,cached_input_usd_per_million:1,cache_write_usd_per_million:null,output_usd_per_million:1}
 const config:Record<string,string>={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_ANON_KEY:'offline-public',SUPABASE_SERVICE_ROLE_KEY:'offline-service',CONTEXT_CHAT_PAID_EXECUTION_ENABLED:'true',ANKA_OPENAI_TEST:'offline-key',N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([rate])}
 const workAuth='Bearer header.'+btoa(JSON.stringify({role:'anka_design_only',app_metadata:{workspace_scope:'design'}}))+'.fixture'
 let scenario='fresh',chat=chatA,settled=false,providers=0,reservations=0
 const prompts:string[]=[],reads:Array<{path:string,select:string,authorization:string}>=[]
 try {
  Deno.env.get=name=>config[name]
  globalThis.fetch=async(input,init)=>{
   const url=new URL(input instanceof Request?input.url:String(input));if(url.origin!=='http://127.0.0.1:54321')throw Error('Remote forbidden')
   const path=url.pathname,args=init?.body?JSON.parse(String(init.body)):{},authorization=new Headers(init?.headers).get('authorization')||''
   reads.push({path,select:url.searchParams.get('select')||'',authorization})
   let data:unknown
   if(path==='/auth/v1/user')data={id}
   else if(path.endsWith('/organization_memberships'))data={status:'active',member_kind:'team',role:'system_owner'}
   else if(path.endsWith('/department_chat_messages')){
    const row={id,conversation_id:chat,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed',sequence:1,body:chat===chatA?'Question from chat A':'Question from chat B',client_request_id:id}
    if(!url.searchParams.has('id'))assertEquals(url.searchParams.get('conversation_id'),'eq.'+chat)
    data=url.searchParams.has('id')?row:[row]
   }
   else if(path.endsWith('/department_chat_conversations'))data={id:chat,organization_id:id,owner_id:id,context_kind:'project_team',project_id:id,department_id:null,state:'active',shared_execution_only:scenario.startsWith('shared')}
   else if(path.endsWith('/team_work_collaboration')){
    assertEquals(authorization,workAuth)
    assertEquals(args.p_input,{message_id:id})
    assertEquals([args.p_project,args.p_source,args.p_kind],[id,chatA,'page'])
    if(scenario==='shared_work_revoked')return Response.json({message:'Revoked'},{status:403})
    data={request_id:id,project_id:id,channel:'team_work',prompt:'Only the assigned page brief',model_configuration_id:id,dispatch_request_id:id}
   }
   else if(path.endsWith('/read_project_shared_ai_execution')){
    assertEquals(authorization,'Bearer offline');assertEquals(args.p_message,id)
    if(scenario==='shared_revoked')return new Response(JSON.stringify({message:'Access revoked'}),{status:403,headers:{'content-type':'application/json'}})
    data={request_id:id,project_id:id,channel:'website',prompt:'Only the expressly shared draft snapshot',model_configuration_id:id,dispatch_request_id:id}
   }
   else if(path.endsWith('/projects')){
    const bootstrap=(url.searchParams.get('select')||'').includes('name')
    if(bootstrap){assertEquals(authorization,'Bearer offline');if(scenario==='denied')return new Response(JSON.stringify({message:'private-diagnostic'}),{status:403,headers:{'content-type':'application/json'}})}
    data=bootstrap&&scenario==='unavailable'?null:{id,organization_id:bootstrap&&scenario==='foreign'?chatB:id,name:'Verified Shared Project',archived_at:null}
   }
   else if(path.endsWith('/engagements')){assertEquals(authorization,'Bearer offline');assertEquals(url.searchParams.get('project_id'),'eq.'+id);assertEquals(url.searchParams.has('status'),false);const e={id,organization_id:id,project_id:scenario==='foreign_engagement'?chatB:id,status:scenario==='planning'?'planning':scenario==='inactive'?'completed':'active'};data=scenario==='disconnected'?[]:scenario==='ambiguous'?[e,{...e,id:chatB,status:'completed'}]:[e]}
   else if(path.endsWith('/read_project_stage_plan')){
    assertEquals(authorization,'Bearer offline');assertEquals(args.p_project_id,id)
    if(scenario==='denied_plan')return new Response(JSON.stringify({message:'private-diagnostic'}),{status:403,headers:{'content-type':'application/json'}})
    const configured=['configured','stale','null_current'].includes(scenario)
    data={organization_id:id,project_id:id,engagement_id:scenario==='foreign_plan'?chatB:id,state:configured?'available':'unconfigured',plan_id:configured?id:null,groups:configured?[{id,publication_id:id,configuration_id:id,configuration_current:scenario==='stale'?false:scenario==='null_current'?null:true,steps:[{key:'brief'}]}]:[],bindings:configured?[{phase:'branding.brief',group_id:id,publication_id:id,step_key:'brief'}]:[]}
   }
   else if(path.endsWith('/context_chat_organization_models'))data={id,organization_id:id,connector_connection_id:id,model_id:'verified',revoked_at:null}
   else if(path.endsWith('/integration_connections'))data={id,organization_id:id,provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_TEST'}
   else if(path.endsWith('/project_document_message_sources'))data=[]
   else if(path.endsWith('/append_context_chat_audited_reply')){if(!settled)return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}});data={id,body:'Synthetic answer'}}
   else if(path.endsWith('/recover_context_chat_completed_run'))data={status:'no_run'}
   else if(path.endsWith('/read_project_chat_spend_policy'))data={mode:'usage_only'}
   else if(path.endsWith('/reserve_context_chat_budget')){reservations++;data={status:'reserved',reservation_id:id}}
   else if(path.endsWith('/claim_context_chat_dispatch'))data={status:'claimed',claim_id:id,model_configuration_id:id}
   else if(path.endsWith('/ai_runs')){assertEquals(args.context_manifest.canonical_context_included,false);if(scenario==='shared'||scenario==='shared_work'){assertEquals(args.context_manifest.source_kind,'shared_project_channel');assertEquals(args.context_manifest.shared_request_id,id);assertEquals(args.context_manifest.project_setup_bootstrap,undefined)}else assertEquals(args.context_manifest.project_setup_bootstrap.project_id,id);data={id}}
   else if(path.endsWith('/reconcile_context_chat_budget')){assertEquals(args.p_outcome,'settled');settled=true;data={status:'settled'}}
   else throw Error('Unexpected '+path)
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
  }
  const fetcher=(async(_input,init)=>{providers++;const body=JSON.parse(String(init?.body));prompts.push(body.input);return new Response(JSON.stringify({id:'synthetic-response',status:'completed',model:'verified',output:[{type:'message',content:[{type:'output_text',text:'Synthetic answer'}]}],usage:{input_tokens:10,output_tokens:3}}))}) as typeof fetch
  for(const entry of ['freshA','freshB','denied','foreign','unavailable','ambiguous','foreign_engagement','denied_plan','foreign_plan','disconnected','configured','planning','inactive','stale','null_current']){
   scenario=entry.startsWith('fresh')?'fresh':entry;chat=entry==='freshB'?chatB:chatA;settled=false
   const before=providers,beforeReservations=reservations
   const response=await handleRequest(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,model_configuration_id:id,dispatch_request_id:id})}),fetcher,{get:name=>config[name]})
   const result=await response.json()
   if(['freshA','freshB','disconnected','configured','planning','inactive','stale','null_current'].includes(entry)){assertEquals(response.status,200,JSON.stringify(result));assertEquals(result.status,'completed');assertEquals(providers,before+1)}
   else{assertEquals(response.status,409);assertEquals(providers,before);assertEquals(reservations,beforeReservations);assertEquals(JSON.stringify(result).includes('private-diagnostic'),false)}
  }
  for(const prompt of prompts){assertEquals(prompt.includes('Verified Shared Project'),true);assertEquals(prompt.includes('"completion_verified":false'),true);assertEquals(prompt.includes('canonical_context'),false)}
  assertEquals(prompts[0].includes('"state":"unconfigured"'),true);assertEquals(prompts[1].includes('"state":"unconfigured"'),true)
  assertEquals(prompts[0].includes('Question from chat B'),false);assertEquals(prompts[1].includes('Question from chat A'),false)
  assertEquals(prompts[2].includes('engagement_not_connected'),true)
  assertEquals(prompts[3].includes('configured_completion_not_verified'),true)
  assertEquals(prompts[4].includes('"engagement_connection":"connected","stage_read_eligible":true'),true)
  assertEquals(prompts[5].includes('"engagement_connection":"connected","stage_read_eligible":false'),true)
  assertEquals(prompts[5].includes('stage_read_unavailable'),true)
  for(const prompt of prompts.slice(6)){assertEquals(prompt.includes('configuration_not_current'),true);assertEquals(prompt.includes('configured_completion_not_verified'),false)}
  assertEquals(reads.some(r=>/organizations|tasks|work_items|deliverable_versions/.test(r.path)),false)
  scenario='shared';settled=false;const beforeShared=providers
  const sharedRequest=()=>new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,model_configuration_id:id,dispatch_request_id:id,include_canonical_context:false})})
  assertEquals((await handleRequest(sharedRequest(),fetcher,{get:name=>config[name]})).status,200)
  assertEquals(prompts.at(-1),'Only the expressly shared draft snapshot')
  assertEquals((await handleRequest(sharedRequest(),fetcher,{get:name=>config[name]})).status,200)
  assertEquals(providers,beforeShared+1)
  scenario='shared_revoked'
  assertEquals((await handleRequest(sharedRequest(),fetcher,{get:name=>config[name]})).status>=400,true)
  assertEquals(providers,beforeShared+1)
  const endpoint=chatEndpoint(fetcher,{get:name=>config[name]})
  const workRequest=(recover_only=false)=>new Request('https://example.test',{method:'POST',headers:{Authorization:workAuth},body:JSON.stringify({
    organization_id:id,message_id:id,model_configuration_id:id,dispatch_request_id:id,recover_only,
    team_work:{kind:'page',source_id:chatA,prompt:'Injected prompt'},
  })})
  scenario='shared_work';settled=false
  const generic=sharedRequest()
  generic.headers.set('Authorization',workAuth)
  assertEquals((await endpoint(generic)).status,403)
  const workResult=await endpoint(workRequest())
  assertEquals(workResult.status,200)
  assertEquals((await workResult.json()).message,undefined)
  assertEquals(prompts.at(-1),'Only the assigned page brief')
  assertEquals((await endpoint(workRequest(true))).status,200)
  scenario='shared_work_revoked'
  assertEquals((await endpoint(workRequest(true))).status>=400,true)
  assertEquals(providers,beforeShared+2)
 }finally{await new Promise(r=>setTimeout(r,20));globalThis.fetch=oldFetch;Deno.env.get=oldGet;GoTrueClient.prototype.startAutoRefresh=oldRefresh}
})

for (const phase of ['json_decode', 'normalize', 'model_match', 'token_cost', 'reservation_ceiling', 'ceiling_equal', 'valid']) {
 Deno.test('claimed handler records only fixed validation phase: '+phase, async()=>{
  const id='aa000000-0000-4000-8000-000000000001'
  const oldFetch=globalThis.fetch,oldGet=Deno.env.get,oldRefresh=GoTrueClient.prototype.startAutoRefresh
  GoTrueClient.prototype.startAutoRefresh=async()=>{}
  const rate={provider:'openai',model_id:'verified',verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,cached_input_usd_per_million:1,cache_write_usd_per_million:null,output_usd_per_million:1}
  const config:Record<string,string>={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_ANON_KEY:'offline-public',SUPABASE_SERVICE_ROLE_KEY:'offline-service',CONTEXT_CHAT_PAID_EXECUTION_ENABLED:'true',ANKA_OPENAI_TEST:'offline-key',N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([rate])}
  const message={id,conversation_id:id,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed',sequence:1,body:'Synthetic diagnostic prompt'}
  const success=['valid','ceiling_equal'].includes(phase)
  let providers=0,audits=0,replies=0,claims=0,ceiling=0,settled=false
  const reconciliations:Record<string,unknown>[]=[]
  try {
   Deno.env.get=name=>config[name]
   globalThis.fetch=async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:String(input))
    if(url.origin!=='http://127.0.0.1:54321')throw Error('Remote forbidden')
    const path=url.pathname,args=init?.body?JSON.parse(String(init.body)):{};let data:unknown
    if(path==='/auth/v1/user')data={id}
    else if(path.endsWith('/organization_memberships'))data={status:'active',member_kind:'team',role:'system_owner'}
    else if(path.endsWith('/department_chat_messages'))data=url.searchParams.has('limit')?[message]:message
    else if(path.endsWith('/department_chat_conversations'))data={id,organization_id:id,owner_id:id,context_kind:'organization',project_id:null,department_id:null,state:'active'}
    else if(path.endsWith('/context_chat_organization_models'))data={id,organization_id:id,connector_connection_id:id,model_id:'verified',revoked_at:null}
    else if(path.endsWith('/integration_connections'))data={id,organization_id:id,provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_TEST'}
    else if(path.endsWith('/append_context_chat_audited_reply')){
     if(!settled)return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}})
     replies++;data={id,body:'Synthetic saved reply'}
    }else if(path.endsWith('/recover_context_chat_completed_run'))data={status:'no_run'}
    else if(path.endsWith('/reserve_context_chat_budget')){ceiling=args.p_max_cost_microusd;data={status:'reserved'}}
    else if(path.endsWith('/claim_context_chat_dispatch')){claims++;assertEquals(args.p_message_id,id);assertEquals(args.p_dispatch_request_id,id);data={status:'claimed',claim_id:id,model_configuration_id:id}}
    else if(path.endsWith('/ai_runs')){audits++;data={id}}
    else if(path.endsWith('/reconcile_context_chat_budget')){reconciliations.push(args);settled=args.p_outcome==='settled';data={status:args.p_outcome}}
    else throw Error('Unexpected '+path)
    return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
   }
   const fetcher=(async()=>{
    providers++
    const raw={id:'synthetic-response',status:phase==='normalize'?'incomplete':'completed',model:phase==='model_match'?'other-model':'verified',output:[{type:'message',content:[{type:'output_text',text:'SENSITIVE_OUTPUT_SENTINEL'}]}],usage:{input_tokens:phase==='reservation_ceiling'?ceiling+1:phase==='ceiling_equal'?ceiling:10,output_tokens:0,input_tokens_details:{cached_tokens:0,cache_write_tokens:phase==='token_cost'?1:0}}}
    return new Response(phase==='json_decode'?'SENSITIVE_INVALID_JSON_SENTINEL':JSON.stringify(raw),{headers:{'x-request-id':'synthetic-provider-reference'}})
   }) as typeof fetch
   const request=(recover=false)=>new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,...(recover?{recover_only:true}:{model_configuration_id:id,dispatch_request_id:id})})})
   const response=await handleRequest(request(),fetcher,{get:name=>config[name]});const body=await response.json()
   assertEquals(response.status,success?200:503,JSON.stringify(body))
   assertEquals(providers,1);assertEquals(claims,1);assertEquals(audits,success?1:0);assertEquals(replies,success?1:0)
   assertEquals(reconciliations.length,1)
   const record=reconciliations[0];assertEquals(record.p_message_id,id);assertEquals(record.p_organization_id,id)
   if(success){assertEquals(body.status,'completed');assertEquals(record.p_outcome,'settled');if(phase==='ceiling_equal')assertEquals(record.p_actual_cost_microusd,ceiling)}
   else {
    assertEquals(body,{status:'outcome_unknown',must_not_submit:true})
    assertEquals(record.p_outcome,'uncertain');assertEquals(record.p_actual_cost_microusd,null);assertEquals(record.p_ai_run_id,null)
    assertEquals(record.p_evidence,'Provider output needs reconciliation; claim='+id+'; provider_request=synthetic-provider-reference; validation_phase='+phase)
    assertEquals(JSON.stringify(record).includes('SENSITIVE_'),false)
    const recovered=await handleRequest(request(true),fetcher,{get:name=>config[name]})
    assertEquals(await recovered.json(),{status:'not_settled',must_not_submit:true})
    assertEquals(providers,1);assertEquals(claims,1);assertEquals(audits,0);assertEquals(replies,0);assertEquals(reconciliations.length,1)
   }
  } finally {await new Promise(resolve=>setTimeout(resolve,20));globalThis.fetch=oldFetch;Deno.env.get=oldGet;GoTrueClient.prototype.startAutoRefresh=oldRefresh}
 })
}

for(const mode of ['guarded','usage_only']) Deno.test('actual Project Chat runner '+mode+' keeps prior dispatch claim check-only',async()=>{
 const id='bb000000-0000-4000-8000-000000000001'
 const oldFetch=globalThis.fetch,oldGet=Deno.env.get,oldRefresh=GoTrueClient.prototype.startAutoRefresh
 GoTrueClient.prototype.startAutoRefresh=async()=>{}
 let providers=0;const calls:Array<{path:string,args:any}>=[]
 const price={provider:'openai',model_id:'gpt-6.1-sol',verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/models/gpt-6.1-sol',input_usd_per_million:2,cached_input_usd_per_million:.1,cache_write_usd_per_million:2.5,output_usd_per_million:10}
 const config:Record<string,string>={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_ANON_KEY:'offline-public',SUPABASE_SERVICE_ROLE_KEY:'offline-service',CONTEXT_CHAT_PAID_EXECUTION_ENABLED:'true',ANKA_OPENAI_OFFLINE_POLICY:'offline-only',N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([{...price,model_id:'gpt-4.1'}]),N6_OPENAI_APPROVED_MODELS_PRICING_JSON:JSON.stringify([price])}
 try{
  Deno.env.get=name=>config[name]
  globalThis.fetch=async(input,init)=>{
   const url=new URL(input instanceof Request?input.url:String(input));if(url.origin!=='http://127.0.0.1:54321')throw Error('Remote forbidden')
   const path=url.pathname,args=init?.body?JSON.parse(String(init.body)):{};calls.push({path,args});let data:unknown
   if(path==='/auth/v1/user')data={id}
   else if(path.endsWith('/organization_memberships'))data={status:'active',member_kind:'team',role:'system_owner'}
   else if(path.endsWith('/department_chat_messages')){
    const row={id,conversation_id:id,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed',sequence:1,body:'help',client_request_id:id}
    data=url.searchParams.has('id')?row:[row]
   }
   else if(path.endsWith('/department_chat_conversations'))data={id,organization_id:id,owner_id:id,context_kind:'project_team',project_id:id,state:'active'}
   else if(path.endsWith('/projects'))data={id,organization_id:id,name:'Synthetic Project',archived_at:null}
   else if(path.endsWith('/engagements'))data=[]
   else if(path.endsWith('/context_chat_organization_models'))data={id,organization_id:id,connector_connection_id:id,model_id:'gpt-6.1-sol',revoked_at:null}
   else if(path.endsWith('/integration_connections'))data={id,organization_id:id,provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_OFFLINE_POLICY'}
   else if(path.endsWith('/project_document_message_sources'))data=[]
   else if(path.endsWith('/append_context_chat_audited_reply'))return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}})
   else if(path.endsWith('/recover_context_chat_completed_run'))data={status:'no_run'}
   else if(path.endsWith('/read_project_chat_spend_policy'))data={mode}
   else if(path.endsWith('/read_project_chat_allowance'))data={status:'available',cap_microusd:1000000,remaining_microusd:1000000,historical_costs_unresolved:true,expires_at:new Date(Date.now()+3600000).toISOString()}
   else if(path.endsWith('/reserve_context_chat_budget'))data={status:'reserved',reservation_id:id}
   else if(path.endsWith('/claim_context_chat_dispatch'))data={status:'already_claimed',must_not_submit:true,claim_id:id}
   else throw Error('Unexpected '+path)
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
  }
  const response=await handleRequest(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,model_configuration_id:id,dispatch_request_id:id})}),(()=>{providers++;throw Error('No provider')}) as typeof fetch,{get:name=>config[name]})
  const result=await response.json()
  assertEquals(response.status,409,JSON.stringify({result,calls}));assertEquals(result.must_not_submit,true)
  const reservedCost=calls.find(call=>call.path.endsWith('/reserve_context_chat_budget'))?.args.p_max_cost_microusd
  assertEquals(mode==='usage_only'?reservedCost>20695&&reservedCost<80480:reservedCost===80480,true)
  assertEquals(calls.find(call=>call.path.endsWith('/read_project_chat_allowance'))?.args.p_cost,mode==='usage_only'?undefined:80480)
  assertEquals(providers,0)
 }finally{await new Promise(r=>setTimeout(r,20));globalThis.fetch=oldFetch;Deno.env.get=oldGet;GoTrueClient.prototype.startAutoRefresh=oldRefresh}
})

Deno.test('read-only recovery reports point-in-time no-submission observation versus unknown and never reserves or dispatches',async()=>{
 const id='11111111-1111-4111-8111-111111111111'
 const oldFetch=globalThis.fetch,oldGet=Deno.env.get,oldRefresh=GoTrueClient.prototype.startAutoRefresh
 GoTrueClient.prototype.startAutoRefresh=async()=>{}
 let proof='no_submission_recorded',providers=0;const calls:string[]=[]
 const config:Record<string,string>={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_ANON_KEY:'offline-public',SUPABASE_SERVICE_ROLE_KEY:'offline-service'}
 try{
  Deno.env.get=name=>config[name]
  globalThis.fetch=async(input)=>{
   const url=new URL(input instanceof Request?input.url:String(input));if(url.origin!=='http://127.0.0.1:54321')throw Error('Remote forbidden')
   const path=url.pathname;calls.push(path);let data:unknown
   if(path==='/auth/v1/user')data={id}
   else if(path.endsWith('/organization_memberships'))data={status:'active',member_kind:'team',role:'system_owner'}
   else if(path.endsWith('/department_chat_messages'))data={id,conversation_id:id,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed'}
   else if(path.endsWith('/department_chat_conversations'))data={id,organization_id:id,owner_id:id,context_kind:'organization',state:'active'}
   else if(path.endsWith('/append_context_chat_audited_reply'))return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}})
   else if(path.endsWith('/recover_context_chat_completed_run'))data={status:'no_run',submission_status:proof}
   else if(path.endsWith('/get_ai_spend_guard_readiness'))data={spend_readiness_status:'prior_cycle_reconciliation_required',reconciliation_sources:['design_media']}
   else throw Error('Unexpected '+path)
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
  }
  for(const candidate of ['no_submission_recorded','unverified']){
   proof=candidate
   const response=await handleRequest(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,recover_only:true})}),(()=>{providers++;throw Error('No provider')}) as typeof fetch,{get:name=>config[name]})
   assertEquals(response.status,409)
   const result=await response.json();assertEquals(result.must_not_submit,true);assertEquals(result.status,candidate==='no_submission_recorded'?'no_submission_recorded':'not_settled')
   assertEquals('reservation_id' in result,false)
  }
  assertEquals(providers,0);assertEquals(calls.some(path=>/reserve_|claim_|reconcile_/.test(path)),false)
 }finally{await new Promise(r=>setTimeout(r,20));globalThis.fetch=oldFetch;Deno.env.get=oldGet;GoTrueClient.prototype.startAutoRefresh=oldRefresh}
})

Deno.test('paid switch denies new submissions while the handler never calls a provider without auth', async () => {
  let calls = 0
  const result = await handleRequest(new Request('https://example.test/run', { method: 'POST' }),
    () => { calls += 1; throw new Error('provider must not run') },
    { get: () => undefined })
  assertEquals(result.status, 401)
  assertEquals(calls, 0)
  assertEquals((await result.json()).error, 'Authentication required')
  assertThrows(() => requirePrivateChatPaidExecution({ get: () => undefined }))
})

const organizationId = '11111111-1111-4111-8111-111111111111'
const projectId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'

Deno.test('canonical records enter only an explicit OpenAI prompt with allowlisted fields and no IDs', () => {
  assertEquals(requireOpenAiCanonicalContextChoice(undefined, 'openai'), false)
  assertEquals(requireOpenAiCanonicalContextChoice(true, 'openai'), true)
  assertThrows(() => requireOpenAiCanonicalContextChoice(true, 'anthropic'))
  assertThrows(() => requireOpenAiCanonicalContextChoice(true, 'google_gemini'))
  const snapshot = canonicalOpenAiContext(
    { id: organizationId, name: 'Anka', settings: { secret: 'never-send' } },
    { id: projectId, name: 'Website', description: 'Current brief',
      status: 'active', health: 'at_risk', scope_statement: 'Launch scope',
      exclusions: 'No paid media', private_notes: 'never-send' })
  const prompt = JSON.parse(buildPrivateConversationPrompt([
    { id: userId, role: 'user', status: 'completed', body: 'What next?' },
  ], userId, { context_kind: 'project_team', project_id: projectId,
    department_id: null }, snapshot))
  assertEquals(prompt.canonical_context, { organization_name: 'Anka', project: {
    name: 'Website', description: 'Current brief', status: 'active',
    health: 'at_risk', scope: 'Launch scope', exclusions: 'No paid media',
  } })
  assertEquals(JSON.stringify(prompt).includes(projectId), false)
  assertEquals(JSON.stringify(prompt).includes(organizationId), false)
  assertEquals(JSON.stringify(prompt).includes('never-send'), false)
})

Deno.test('bounded work summary stays opt-in and respects organization versus selected-project scope', () => {
  const summary = { scope: 'selected_project', as_of: '2026-09-25T00:00:00Z',
    coverage: { visible_projects_scanned: 1, projects_included: 1,
      counts_describe_recent_visible_samples_only: true },
    projects: [{ id: projectId, name: 'Website', status: 'active', health: 'at_risk',
      sample: { project_tasks: 1, engagement_work_items: 0,
        project_task_statuses: { blocked: 1 } },
      project_tasks: [{ id: userId, title: 'Fix launch', status: 'blocked',
        due: '2026-09-28', assignee: 'Jamie Example' }],
      engagement_work_items: [],
      review_states_in_recent_visible_version_sample: {} }],
  }
  const rows = [{ id: userId, role: 'user', status: 'completed', body: 'What is blocked?' }]
  const projectScope = { context_kind: 'project_team', project_id: projectId,
    department_id: null }
  const withoutOptIn = JSON.parse(buildPrivateConversationPrompt(rows, userId, projectScope))
  assertEquals(withoutOptIn.canonical_context, undefined)
  const projectContext = canonicalOpenAiContext({ name: 'Anka' },
    { name: 'Website', status: 'active' }, summary)
  const withOptIn = JSON.parse(buildPrivateConversationPrompt(rows, userId,
    projectScope, projectContext))
  assertEquals(withOptIn.canonical_context.work_summary.scope, 'selected_project')
  assertEquals(withOptIn.canonical_context.work_summary.projects[0].project_tasks[0].title,
    'Fix launch')
  assertEquals(JSON.stringify(withOptIn).includes(projectId), false)
  assertEquals(JSON.stringify(withOptIn).includes(userId), false)
  const orgContext = canonicalOpenAiContext({ name: 'Anka' }, null,
    { ...summary, scope: 'current_organization_visible_project_sample' })
  const orgPrompt = JSON.parse(buildPrivateConversationPrompt(rows, userId,
    { context_kind: 'organization', project_id: null, department_id: null }, orgContext))
  assertEquals(orgPrompt.canonical_context.project, undefined)
  assertEquals(orgPrompt.canonical_context.work_summary.scope,
    'current_organization_visible_project_sample')
  assertThrows(() => requireOpenAiCanonicalContextChoice(true, 'anthropic'))
  assertThrows(() => requireOpenAiCanonicalContextChoice(true, 'google_gemini'))
})

function accessAdmin(tables: Record<string, Record<string, unknown>[]>) {
  return {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      const query = {
        select(_columns: string) { return query },
        eq(column: string, value: unknown) {
          filters.push(row => row[column] === value)
          return query
        },
        is(column: string, value: unknown) {
          filters.push(row => row[column] === value)
          return query
        },
        async maybeSingle() {
          return { data: (tables[table] || []).find(row => filters.every(match => match(row))) || null,
            error: null }
        },
      }
      return query
    },
  }
}

Deno.test('private reply scope rechecks active project and current department authority', async () => {
  const organization = { context_kind: 'organization', project_id: null, department_id: null }
  const project = { context_kind: 'project_team', project_id: projectId, department_id: null }
  const department = { context_kind: 'department_private', project_id: null, department_id: 'design' }
  const membership = { role: 'contributor', department_id: 'content' }
  const admin = accessAdmin({
    projects: [{ id: projectId, organization_id: organizationId, archived_at: null }],
    organization_department_memberships: [
      { id: projectId, organization_id: organizationId, user_id: userId,
        department_id: 'design', status: 'active' },
    ],
  })
  await requirePrivateConversationAccess(admin as never, organization, membership, organizationId, userId)
  await requirePrivateConversationAccess(admin as never, project, membership, organizationId, userId)
  await requirePrivateConversationAccess(admin as never, department, membership, organizationId, userId)
  await assertRejects(() => requirePrivateConversationAccess(
    accessAdmin({ projects: [{ id: projectId, organization_id: organizationId,
      archived_at: '2026-09-23T00:00:00Z' }] }) as never,
    project, membership, organizationId, userId))
  await assertRejects(() => requirePrivateConversationAccess(
    accessAdmin({ organization_department_memberships: [
      { id: projectId, organization_id: organizationId, user_id: userId,
        department_id: 'design', status: 'revoked' },
    ] }) as never, department, membership, organizationId, userId))
  await requirePrivateConversationAccess(
    accessAdmin({}) as never, department,
    { role: 'operations_admin', department_id: null }, organizationId, userId)
  await requirePrivateConversationAccess(
    accessAdmin({}) as never, department,
    { role: 'contributor', department_id: 'design' }, organizationId, userId)
})

Deno.test('context handler uses supplemental pricing before reservation and replay never dispatches', async () => {
 const id = '11111111-1111-4111-8111-111111111111'
 const originalFetch = globalThis.fetch; const originalGet = Deno.env.get
 const originalRefresh = GoTrueClient.prototype.startAutoRefresh
 GoTrueClient.prototype.startAutoRefresh = async () => {}
 const row = { provider: 'openai', model_id: 'gpt-6-luna', verified_at: new Date().toISOString(), source_url: 'https://developers.openai.com/api/docs/pricing', input_usd_per_million: 1, cached_input_usd_per_million: 1, cache_write_usd_per_million: 1, output_usd_per_million: 1 }
 const config: Record<string,string> = { SUPABASE_URL:'http://127.0.0.1:54321', SUPABASE_ANON_KEY:'offline-public', SUPABASE_SERVICE_ROLE_KEY:'offline-service', CONTEXT_CHAT_PAID_EXECUTION_ENABLED:'true', ANKA_OPENAI_TEST:'offline-key', N6_OPENAI_MODEL_PRICING_JSON: JSON.stringify([{...row,model_id:'gpt-4.1'}]) }
 let reservations=0; let providers=0
 const message={id,conversation_id:id,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed',sequence:1,body:'Hello'}
 try {
  Deno.env.get = name => config[name]
  globalThis.fetch = async (input) => {
   const url = new URL(input instanceof Request ? input.url : String(input)); let data: unknown
   if(url.origin !== 'http://127.0.0.1:54321') throw new Error('Remote forbidden')
   const path=url.pathname
   if(path==='/auth/v1/user') data={id}
   else if(path.endsWith('/organization_memberships')) data={status:'active',member_kind:'team',role:'system_owner'}
   else if(path.endsWith('/department_chat_messages')) data=url.searchParams.has('limit')?[message]:message
   else if(path.endsWith('/department_chat_conversations')) data={id,organization_id:id,owner_id:id,context_kind:'organization',project_id:null,department_id:null,state:'active'}
   else if(path.endsWith('/context_chat_organization_models')) data={id,organization_id:id,connector_connection_id:id,model_id:row.model_id,revoked_at:null}
   else if(path.endsWith('/integration_connections')) data={id,organization_id:id,provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_TEST'}
   else if(path.endsWith('/append_context_chat_audited_reply')) return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}})
   else if(path.endsWith('/recover_context_chat_completed_run')) data={status:'no_run'}
   else if(path.endsWith('/reserve_context_chat_budget')) { reservations++; data={status:'reserved'} }
   else if(path.endsWith('/claim_context_chat_dispatch')) data={must_not_submit:true}
   else throw new Error('Unexpected '+path)
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
  }
  for(const valid of [false,true]) {
   config.N6_OPENAI_APPROVED_MODELS_PRICING_JSON=valid?JSON.stringify([row]):'{'
   const response=await handleRequest(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,model_configuration_id:id,dispatch_request_id:id})}), (async()=>{providers++;throw new Error('No provider')}) as typeof fetch, {get:name=>config[name]})
   const body=await response.json()
   if(valid) assertEquals(body.status,'already_claimed')
   else assertEquals(String(body.error).includes('supplemental pricing is invalid'),true)
  }
  assertEquals(reservations,1); assertEquals(providers,0)
 } finally { await new Promise(resolve => setTimeout(resolve, 20)); globalThis.fetch=originalFetch; Deno.env.get=originalGet; GoTrueClient.prototype.startAutoRefresh=originalRefresh }
})

Deno.test('private Design saves a validated draft and recovers without another provider call',async()=>{
 const id='11111111-1111-4111-8111-111111111111'
 const oldFetch=globalThis.fetch,oldGet=Deno.env.get,oldRefresh=GoTrueClient.prototype.startAutoRefresh
 GoTrueClient.prototype.startAutoRefresh=async()=>{}
 const rate={provider:'openai',model_id:'verified',verified_at:new Date().toISOString(),source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,cached_input_usd_per_million:1,cache_write_usd_per_million:null,output_usd_per_million:1}
 const config:Record<string,string>={SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_ANON_KEY:'offline-public',SUPABASE_SERVICE_ROLE_KEY:'offline-service',CONTEXT_CHAT_PAID_EXECUTION_ENABLED:'true',ANKA_OPENAI_TEST:'offline-key',N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([rate])}
 const binding={creative_brief_id:null,expected_revision:0,visibility:'private',engagement_id:null,brand_id:null,engagement_service_id:null,content:{title:'Poster',output_type:'image',media_references:[]},source_version_ids:[]}
 const identity={organization_id:id,actor_id:id,conversation_id:id,message_id:id,request_id:id}
 const message={id,conversation_id:id,organization_id:id,owner_id:id,author_id:id,role:'user',status:'completed',sequence:1,body:'The objective is to introduce our service.'}
 let receipt:any=null,run:any=null,settled=false,providers=0,versions=0
 try{
  Deno.env.get=name=>config[name]
  globalThis.fetch=async(input,init)=>{
   const url=new URL(input instanceof Request?input.url:String(input));if(url.origin!=='http://127.0.0.1:54321')throw Error('Remote forbidden')
   const path=url.pathname;const args=init?.body?JSON.parse(String(init.body)):{};let data:any
   if(path==='/auth/v1/user')data={id}
   else if(path.endsWith('/organization_memberships'))data={status:'active',member_kind:'team',role:'system_owner'}
   else if(path.endsWith('/department_chat_messages'))data=url.searchParams.has('limit')?[message]:message
   else if(path.endsWith('/department_chat_conversations'))data={id,organization_id:id,owner_id:id,context_kind:'department_private',project_id:null,department_id:'design',state:'active'}
   else if(path.endsWith('/read_design_private_attachments')){assertEquals(args,{p_org:id,p_conversation:id,p_actor:id});data=[{id:'source',status:'ready',expected_sha256:'hash',verified_mime:'application/pdf',extraction_kind:'pdf_text',ai_use_allowed:true,extracted_text:'Reference excerpt'}]}
   else if(path.endsWith('/design_private_message_sources')){assertEquals(url.searchParams.get('owner_id'),'eq.'+id);assertEquals(url.searchParams.get('message_id'),'eq.'+id);data=[{attachment_id:'source',source_sha256:'hash',source_mime:'application/pdf',extraction_kind:'pdf_text',extraction_revision:1,classification:'internal',ai_use_allowed:true,position:1}]}
   else if(path.endsWith('/context_chat_organization_models'))data={id,organization_id:id,connector_connection_id:id,model_id:'verified',revoked_at:null}
   else if(path.endsWith('/integration_connections'))data={id,organization_id:id,provider:'openai',status:'verified',archived_at:null,secret_name:'ANKA_OPENAI_TEST'}
   else if(path.endsWith('/append_context_chat_audited_reply')){
    if(!settled)return new Response(JSON.stringify({message:'No audit'}),{status:400,headers:{'content-type':'application/json'}})
    data={id,body:run.output_text}
   }else if(path.endsWith('/recover_context_chat_completed_run'))data={status:'no_run'}
   else if(path.endsWith('/begin_design_chat_brief_turn')){receipt={...identity,binding:args.p_binding,status:'pending'};data=receipt}
   else if(path.endsWith('/recover_design_chat_brief_turn'))data=receipt
   else if(path.endsWith('/finalize_design_chat_brief_turn')){
    assertEquals(settled,true)
    if(receipt.status==='pending'){versions++;receipt={...receipt,status:'saved',result:{brief:{id},version:{id,content:args.p_result.content}}}}
    data=receipt
   }else if(path.endsWith('/reserve_context_chat_budget'))data={status:'reserved'}
   else if(path.endsWith('/claim_context_chat_dispatch'))data={status:'claimed',claim_id:id,model_configuration_id:id}
   else if(path.endsWith('/ai_runs')){if(init?.method==='POST'){run=args;data={id}}else data={context_manifest:run.context_manifest}}
   else if(path.endsWith('/reconcile_context_chat_budget')){assertEquals(args.p_outcome,'settled');settled=true;data={status:'settled'}}
   else throw Error('Unexpected '+path)
   return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}})
  }
  const fetcher=(async(_input,init)=>{assertEquals(String(init?.body).includes('Reference excerpt'),true);providers++;return new Response(JSON.stringify({id:'response',status:'completed',model:'verified',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({assistant_text:'I updated the objective.',questions:['Who is the audience?'],patch:{objective:'Introduce our service'}})}]}],usage:{input_tokens:7,output_tokens:3}}))}) as typeof fetch
  const request=(body:any)=>new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer offline'},body:JSON.stringify({organization_id:id,message_id:id,...body})})
  const first=await (await handleRequest(request({model_configuration_id:id,dispatch_request_id:id,design_brief:binding}),fetcher,{get:name=>config[name]})).json()
  assertEquals(first.status,'completed',JSON.stringify(first));assertEquals(first.design_brief.status,'saved');assertEquals(run.context_manifest.attachment_sources[0].attachment_id,'source');assertEquals(run.output_text,'I updated the objective.\n\nWho is the audience?')
  const recovered=await (await handleRequest(request({recover_only:true}),fetcher,{get:name=>config[name]})).json()
  assertEquals(recovered.design_brief.status,'saved');assertEquals(providers,1);assertEquals(versions,1)
 }finally{await new Promise(r=>setTimeout(r,20));globalThis.fetch=oldFetch;Deno.env.get=oldGet;GoTrueClient.prototype.startAutoRefresh=oldRefresh}
})
