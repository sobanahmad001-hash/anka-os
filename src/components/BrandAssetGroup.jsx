import {CardReviewImages,PipelineBrandPreviews} from './BrandAssetPreview.jsx'
import {useState} from 'react'
import {Link} from 'react-router-dom'
import BrandWorksheet from './BrandWorksheet.jsx'
import VisualIdentityCard from './VisualIdentityCard.jsx'
import WorkCardAssets from './WorkCardAssets.jsx'

export default function BrandAssetGroup({group,workspace,services,cards,actorId,signal,onRefresh}){
 const [chosen,setChosen]=useState(''),[serviceId,setServiceId]=useState('')
 const [revision,setRevision]=useState(0)
 const matches=cards?.filter(c=>c.brand_kind===group.key)||[]
 const card=matches.find(c=>c.work_item_id===chosen)||(matches.length===1?matches[0]:null)
 const design=services.filter(s=>s.service_catalog?.department_id==='design')
 const service=design.find(s=>s.id===serviceId)||(design.length===1?design[0]:null)
 if(!cards)return <p role="status">Loading branding cards…</p>
 if(!matches.length)return <section>
 {design.length>1&&<label>Design service <select value={serviceId} onChange={e=>setServiceId(e.target.value)}><option value="">Choose a service</option>{design.map(s=><option key={s.id} value={s.id}>{s.service_catalog.name}</option>)}</select></label>}
 {service?<VisualIdentityCard kind={group} workspace={workspace} service={service} actorId={actorId} onRefresh={onRefresh}/>:!design.length&&<Link to="?tab=services">Select a Design service to add this card</Link>}
 </section>
 const sourceIds=[...new Set([
  ...workspace.engagementWorkItems.filter(w=>w.pipeline_evidence_phase_key==='branding.positioning').map(w=>w.id),
  ...cards.filter(c=>['brand_statement','mood_board','logo_suite',...(group.key==='visual_identity_guide'?['color_type','brand_imagery','brand_graphics']:[])].includes(c.brand_kind)).map(c=>c.work_item_id)
 ])]
 return <section>{matches.length>1&&<label>Work card <select value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Choose card</option>{matches.map(c=><option key={c.work_item_id} value={c.work_item_id}>{workspace.deliverables.find(d=>d.id===c.deliverable_id)?.title||c.deliverable_id}</option>)}</select></label>}
 {card&&<>{['brand_imagery','brand_graphics'].includes(group.key)&&<CardReviewImages key={card.work_item_id} project={workspace.project} workItemId={card.work_item_id} revision={revision}/>}<BrandWorksheet key={card.work_item_id} project={workspace.project} cardKey={'engagement_work_item:'+card.work_item_id} kind={group.key} actorId={actorId} signal={signal} sourceIds={sourceIds}/>
 {group.key==='brand_imagery'&&<PipelineBrandPreviews key={card.work_item_id} project={workspace.project} workItemId={card.work_item_id}/>}
 <WorkCardAssets category="brand" onAttached={()=>setRevision(n=>n+1)} project={workspace.project} cardKey={'engagement_work_item:'+card.work_item_id}/>
 <Link to={'?tab=branding-work&deliverable='+encodeURIComponent(card.deliverable_id)}>Open card versions and review</Link></>}</section>
}
