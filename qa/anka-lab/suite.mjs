// Runs both in Node and in the downloadable offline lab. The caller owns the disposable engine.
export const cases = {
  success:'Save an unapproved first draft and reject duplicate work',
  disabled:'Refuse a disabled model connection',
  cap:'Stop before dispatch if the allowance is too small',
  revoked:'Skip work after manager access is revoked',
  stale:'Protect an assignment changed in flight',
  invalid:'Reject malformed output without a second attempt',
  timeout:'Keep an uncertain charge on hold without a retry'
}
const model='gpt-6-luna'
const ref='aaaaaaaaaaaaaaaaaaaa'
const mockDraft={
  copy:'Learn one simple fold, then turn it into a small paper bird. Our beginner workshop is for adults who are curious about paper craft. Materials are provided. Request the workshop outline to see what you’ll make.',
  cta:'Request the workshop outline',keywords:'paper folding for beginners',
  seo_title:'',seo_description:'',
  instructions:'Photograph a folded bird beside a single creased sheet on a pale wooden table.',
  gaps:'Confirm how people can request an outline.'
}
function check(condition,message) { if(!condition) throw Error(message) }
export async function rehearse({db,handle,scenario,mode,provider}) {
  const query=async (sql,args=[]) => (await db.query(sql,args)).rows[0]
  const cap=mode==='cap'?1:1000000
  check(Object.hasOwn(cases,mode),'Unknown scenario')
  check(!provider||mode==='success','Provider disabled for exception paths')
  await db.exec('savepoint rehearsal;')
  try{
    await query("select set_config('fixture.lab_cap',$1,true)",[String(cap)])
    await db.exec(scenario)
    const tick=async()=> (await query('select private.sphere_prepare_tick($1) n',[ref])).n
    if(mode==='revoked'){
      await db.exec("update auth.users set raw_app_meta_data='{}' where id=md5('mm_manager')::uuid")
      check(await tick()===0 && (await query('select count(*) n from net.requests')).n===0,'Revocation failed')
      return {state:'skipped',attempts:0}
    }
    check(await tick()===1 && await tick()===0,'Duplicate scheduler request')
    const {payload}=await query('select payload from net.requests')
    check(Object.keys(payload).sort().join(',')==='job,token','Unexpected outbound data')
    const settings={
      SUPABASE_URL:'https://lab.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-no-access',
      CONTEXT_CHAT_PAID_EXECUTION_ENABLED:mode==='disabled'?'false':'true',
      ANKA_OPENAI_TEST:'simulated-key',
      N6_OPENAI_MODEL_PRICING_JSON:JSON.stringify([provider?.pricing||{
        provider:'openai',model_id:model,verified_at:new Date(Date.now()-1000).toISOString(),
        source_url:'https://developers.openai.com/api/docs/pricing',input_usd_per_million:1,
        cached_input_usd_per_million:1,cache_write_usd_per_million:1,output_usd_per_million:1
      }])
    }
    let attempts=0, denial=null
    const allow=async (url,opt)=>{
      const data=JSON.parse(opt.body)
      if(url==='https://lab.invalid/rest/v1/rpc/sphere_prep_worker'){
        const {p_job,p_token,p_action,p_input}=data
        check(p_job===payload.job&&p_token===payload.token,'Unexpected job identity')
        const row=await query('select public.sphere_prep_worker($1,$2,$3,$4) result',[p_job,p_token,p_action,JSON.stringify(p_input)])
        return Response.json(row.result)
      }
      check(url==='https://api.openai.com/v1/responses' && opt.method==='POST','Unsupported destination')
      check(++attempts===1 && data.model===model && data.store===false && data.tools?.length===0 && data.max_output_tokens===1024,'Unexpected provider operation')
      const input=JSON.parse(data.input)
      check(input.project==='Juniper Fold'&&input.title==='Introduction to paper folding'&&input.brief.includes('small paper bird')&&input.brand.includes('fictional paper craft studio'),'Invalid fixture context')
      const claim=await query('select ceiling,state from private.sphere_prep_jobs where id=$1',[payload.job])
      check(claim.state==='claimed' && Number(claim.ceiling)>0 && Number(claim.ceiling)<=cap,'Missing bounded claim')
      if(provider)return provider.submit(data)
      if(mode==='stale')await db.exec("update private.team_work_plan set revision=revision+1 where source_id=(select source_id from private.sphere_prep_jobs limit 1)")
      return Response.json({id:'test-response',model,status:'completed',service_tier:'default',
        output:[{type:'message',content:[{type:'output_text',text:mode==='invalid'?'not-json':JSON.stringify(mockDraft)}]}],
        usage:{input_tokens:600,output_tokens:240,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}}})
    }
    const transport=async (url,opt)=>{
      if(mode==='timeout'&&url==='https://api.openai.com/v1/responses'){
        await allow(url,opt)
        throw Error('Simulated timeout after claim')
      }
      try{return await allow(url,opt)}catch(err){denial=err;throw err}
    }
    const invoke=async()=>handle(new Request('https://worker.invalid',{method:'POST',body:JSON.stringify(payload)}),k=>settings[k],transport)
    await invoke()
    if(denial)throw denial
    const replay=await invoke()
    if(denial)throw denial
    check(replay.status===204&&await tick()===0,'Unexpected redelivery')
    check((await query('select count(*) n from private.sphere_prep_jobs')).n===1,'Second assignment started')
    const row=await query(`select j.state,j.cost,j.ceiling,v.version,b.ready,b.approved_version,v.body,b.detail,j.checks
      from private.sphere_prep_jobs j
      left join private.work_content_versions v on v.id=j.version_id and v.project_id=j.project_id
      left join private.project_work_briefs b on b.project_id=j.project_id and b.source_id=j.source_id and b.version_id=v.id`)
    const expected={success:'saved',disabled:'blocked',cap:'blocked',stale:'stale',invalid:'invalid',timeout:'unknown'}
    check(row.state===expected[mode],'Unexpected state for '+mode+': '+row.state)
    check(attempts===(row.state==='blocked'?0:1),'Unexpected provider attempts')
    if(row.state==='saved'){
      check(row.version===1&&row.ready===false&&row.approved_version===null&&row.body?.trim()&&row.cost!==null&&Number(row.cost)<=cap,'Draft or metering mismatch')
      if(!provider)check(row.body===mockDraft.copy&&row.detail.instructions===mockDraft.instructions&&row.checks.length===1,'Review details missing')
    }else check(row.version===null,'Unexpected draft')
    if(mode==='timeout')check(row.cost===null&&row.ceiling>0,'Uncertain charge not reserved')
    return {state:row.state,attempts,version:row.version,body:row.body,checks:row.checks,amount:row.cost,details:row.detail}
  }finally{
    await db.exec('rollback to rehearsal; release savepoint rehearsal;')
  }
}
export async function runLab({db,handle,bootstrap,tests,scenario,report,provider,section='all'}){
  const exec=async list=>{for(const part of list)await db.exec(part.replace(/^\\set .*$/gm,''))}
  try{
    await exec(bootstrap)
    if(!provider&&section!=='drafts')for(const t of tests){
      await exec(t.statements)
      report(t.name,{state:'passed'})
    }
    if(section!=='database')for(const mode of provider?['success']:Object.keys(cases)){
      const result=await rehearse({db,handle,scenario,mode,provider})
      report('draft/'+mode,result)
    }
    await db.exec('rollback;')
    check((await db.query("select to_regclass('private.sphere_prep_jobs') is null empty")).rows[0].empty,'Fixture cleanup failed')
  } finally {await db.close()}
}
