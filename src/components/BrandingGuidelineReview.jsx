import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {brandSections} from '../data/brandWorkspace.js'

const title='Brand foundation worksheet'
export default function BrandingGuidelineReview({proposal,workspace,actorId,replyId}){
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const lock=useRef(false)
 async function apply(){
  if(lock.current)return
  lock.current=true;setBusy(true);setStatus('')
  try{
   const project=workspace.project,scope={p_org:project.organization_id,p_project:project.id}
   const records=await supabase.from('brand_deliverable_cards').select('work_item_id').eq('organization_id',scope.p_org).eq('project_id',scope.p_project).eq('brand_kind','brand_statement')
   if(records.error)throw records.error
   const ids=[...new Set([...records.data.map(row=>row.work_item_id),...(workspace.engagementWorkItems||[]).filter(row=>row.pipeline_evidence_phase_key==='branding.positioning').map(row=>row.id)])]
   if(ids.length>1)throw Error('Choose the intended foundation card in the saved guide before applying these fields.')
   let kind='engagement_work_item',id=ids[0]
   if(!id){
    kind='project_task'
    // A stable project-scoped key makes two simultaneous first saves reuse one task.
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('anka:brand-foundation:'+project.organization_id+':'+project.id)))
    digest[6]=(digest[6]&15)|128;digest[8]=(digest[8]&63)|128
    const hex=Array.from(digest.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('')
    id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
    const lookup=()=>supabase.from('tasks').select('id,title,archived_at').eq('organization_id',scope.p_org).eq('project_id',scope.p_project).eq('id',id).maybeSingle()
    let row=await lookup();if(row.error)throw row.error
    if(!row.data){
     const created=await supabase.from('tasks').insert({id,organization_id:scope.p_org,project_id:scope.p_project,title:'Brand foundation',description:'Brand foundation worksheet from Branding chat.',user_id:actorId,created_by:actorId,status:'backlog',priority:'medium',visibility:'internal_only'})
     if(created.error&&created.error.code!=='23505')throw created.error
     row=await lookup()
    }
    if(row.error||row.data?.id!==id||row.data.archived_at||row.data.title!=='Brand foundation')throw Error('The project foundation card could not be verified.')
   }
   const binding={...scope,p_card_kind:kind,p_card_id:id}
   const list=await supabase.rpc('list_work_card_assets',{...binding,p_search:'',p_offset:0})
   if(list.error)throw list.error
   const versions=list.data.attached.filter(a=>a.kind==='content'&&a.label.startsWith(title+' · draft v')).sort((a,b)=>Number(b.label.split(' · draft v').pop())-Number(a.label.split(' · draft v').pop()))
   const previous=versions[0]?.id||null
   async function read(version){const r=await supabase.rpc('work_content_version',{...scope,p_id:version});if(r.error||r.data?.id!==version)throw Error('Could not reopen the foundation version.');return r.data.body}
   const current=previous?JSON.parse(await read(previous)):{'Offer and positioning':(workspace.engagementWorkItems||[]).find(w=>w.id===id)?.description||''}
   const merged={...current}
   for(const [field] of brandSections.foundation)merged[field]=current[field]?.trim()?current[field]:proposal.fields[field]?.value||''
   if(previous&&Object.keys(proposal.fields).every(k=>current[k]?.trim())){setStatus('Existing foundation fields are already filled.');return}
   const body=JSON.stringify(merged),key=['anka:guideline',scope.p_org,scope.p_project,actorId,id,previous,replyId].join(':')
   const request=sessionStorage.getItem(key)||crypto.randomUUID();sessionStorage.setItem(key,request)
   const saved=await supabase.rpc('save_hybrid_work_draft',{...binding,p_title:title,p_previous:previous,p_request:request,p_body:body})
   if(saved.error)throw saved.error
   if(saved.data?.card_id!==id||saved.data.version_id!==request||await read(request)!==body)throw Error('Could not verify the saved worksheet version.')
   setStatus('Saved and reopened foundation draft '+request+'.')
  }catch(e){setStatus(e.message)}finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Review brand guidelines"><h3>Proposed brand guidelines</h3><p>Source: {proposal.source}</p>{proposal.question&&<p>{proposal.question}</p>}<dl>{Object.entries(proposal.fields).map(([key,field])=><div key={key}><dt>{key}</dt><dd>{field.value}<blockquote>{field.quote}</blockquote></dd></div>)}</dl><button type="button" disabled={busy} onClick={apply}>Apply to empty foundation fields</button><p role="status">{status}</p></section>
}
