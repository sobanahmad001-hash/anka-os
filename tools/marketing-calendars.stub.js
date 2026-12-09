const scope=p=>({organization_id:'org',project_id:p,engagement_id:'eng-'+p})
const fresh=p=>({...scope(p),can_write:true,activities:[],campaigns:[]})
export const read=p=>JSON.parse(sessionStorage.getItem('fixture-calendar:'+p)||'null')||fresh(p)
const save=(p,s)=>sessionStorage.setItem('fixture-calendar:'+p,JSON.stringify(s))
const response=data=>({data,error:null})
window.fixture={loseNext:false,read,readonly:false,aiCalls:0}
export const loadMarketingConnectionReadiness=async()=>[]
export const createMarketingCalendarRepository=()=>({load:async engagement=>({timezone:'UTC',owners:[],channels:[],statuses:[],entries:read(engagement.project_id).activities.map(a=>({id:a.record_kind+':'+a.record_id,recordKind:a.record_kind,recordId:a.record_id,rowVersion:a.row_version,title:a.title,plannedDate:a.publish_date,endDate:a.publish_date,channels:[],engagementId:engagement.id,ownerId:'',ownerLabel:'Unassigned',calendarState:'planned',href:'/work/'+a.record_id,creativeLinks:a.channel==='social'?[{id:'retained-version',href:'/creative/retained-version'}]:[]}))})})
export const integrations={listModelAllowlist:async()=>({connections:[{organization_level:true,status:'verified',provider:'openai',context_model_configurations:[{id:'fixture-model',model_id:'gpt-6.1-sol'}]}]})}
export const createProjectSharedAi=()=>async(context,request)=>{window.fixture.aiCalls++;if(!request.body.includes('Owner request:'))throw Error('Calendar prompt missing');return {...scope(context.projectId),project_id:context.projectId,channel:'marketing',body:JSON.stringify({activities:[{key:'chat-email',title:'Listing email',channel:'email',platform:'',publish_date:'2026-11-03',campaign_id:'',record_kind:'engagement_work_item',record_id:''}]}),evidence:{action:'ai_reply',request_id:request.id,input:{}}}}
export const supabase={rpc:async(name,args)=>{if(name!=='marketing_activity_state')throw Error('Unexpected RPC '+name);return response({...read(args.p_project),can_write:!window.fixture.readonly})},functions:{invoke:async(name,{body})=>{
 if(name!=='work-items')throw Error('Unexpected provider invocation')
 const p=body.projectId,s=read(p),receiptKey='fixture-receipt:'+body.requestId,prior=sessionStorage.getItem(receiptKey)
 if(prior)return response({data:JSON.parse(prior)})
 let result
 if(body.action==='marketing_calendar_campaign'){let c=s.campaigns.find(c=>c.id===body.input.id);if(!c){c={id:crypto.randomUUID()};s.campaigns.push(c)}Object.assign(c,body.input,{updated_at:new Date().toISOString(),closed_at:body.input.status==='completed'?new Date().toISOString():null});result={...scope(p),request_id:body.requestId,campaign:c}}
 else if(body.action==='marketing_activity_batch'){const ids=[];for(const row of body.rows){let a=s.activities.find(a=>a.record_id===row.record_id);if(!a){if(s.activities.some(a=>a.key===row.key))throw Error('Duplicate key');a={record_id:crypto.randomUUID(),row_version:0,metadata_version:0,status:'not_started'};s.activities.push(a)}const id=a.record_id;Object.assign(a,row,{record_id:id,row_version:a.row_version+1,metadata_version:a.metadata_version+1});ids.push({record_kind:a.record_kind,record_id:id})}result={...scope(p),request_id:body.requestId,rows:ids}}
 else throw Error('Unexpected write')
 save(p,s);sessionStorage.setItem(receiptKey,JSON.stringify(result));if(window.fixture.loseNext){window.fixture.loseNext=false;return {error:Error('Response lost after commit')}}return response({data:result})
 }}}
