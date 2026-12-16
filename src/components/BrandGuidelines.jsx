import DeliveryDesk from './DeliveryDesk.jsx'
import {useState} from 'react'
import DesignSourceAssignment from './DesignSourceAssignment.jsx'
import {Link} from 'react-router-dom'
import {assetGroups} from '../data/brandAssetGroups.js'
import BrandWorksheet from './BrandWorksheet.jsx'
import {PipelineBrandPreviews} from './BrandAssetPreview.jsx'
import WorkCardAssets from './WorkCardAssets.jsx'

const sections = [
  ['foundation','Brand foundation','brand_statement'],
  ['mood-board','Mood board','mood_board'],
  ['logo-suite','Logo suite','logo_suite'],
  ...assetGroups.filter(group=>group.key!=='visual_identity_guide').map(group=>[group.key,group.label,group.key]),
]

function GuidelineSection({section,rows,project,records}) {
  const [view,label,kind]=section
  const [open,setOpen]=useState(false)
  const matches=rows.filter(row=>row.brandKind===kind || (view==='foundation' && (row.evidencePhase==='branding.positioning'||row.key.startsWith('project_task:')&&row.title==='Brand foundation')))
  const editor=view==='foundation'
    ? '?tab=work&workView=pipeline&pipelineService=branding&brandView=foundation'
    : '?tab=branding-work&workView=pipeline&pipelineService=branding&brandView='+view
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open&&<div className="space-y-3 p-3">
      <DesignSourceAssignment projectId={project.id} kind={`guideline_${view}`} sourceId={project.id}/>
      {matches.map(row=><article key={row.key}>
        <Link to={row.href}>{row.title}</Link> <small>Work status · {row.workStatus||row.status||'Unrecorded'}</small>
        {view!=='logo-suite'&&<BrandWorksheet project={project} cardKey={row.key} kind={view==='mood-board'?'mood':view} positioning={records.get(row.key)?.description}/>}
        {row.key.startsWith('engagement_work_item:')&&<PipelineBrandPreviews project={project} workItemId={row.key.split(':')[1]}/>}
        <WorkCardAssets category="brand" project={project} cardKey={row.key}/>
        {row.deliverableId&&<Link to={'?tab=branding-work&deliverable='+encodeURIComponent(row.deliverableId)}>Versions and approval history</Link>}
        {!row.deliverableId&&<p>No deliverable is linked to this work card for version review.</p>}
      </article>)}
      <Link to={editor}>Open {label} editor</Link>
    </div>}
  </details>
}
export default function BrandGuidelines({rows,project,records}){
  return <section className="workspace-card space-y-3 p-4" aria-label="Saved brand guidelines">
    <h3>Saved brand guidelines</h3>
    <DeliveryDesk key={project.id} id={project.id} name={project.name} owner brandOnly/>
    <DesignSourceAssignment projectId={project.id} kind="guideline_general" sourceId={project.id}/>
    {sections.map(section=><GuidelineSection key={project.id+section[0]} section={section} rows={rows} project={project} records={records}/>)}
    <Link to="?tab=branding-work&workView=pipeline&pipelineService=branding&brandView=visual_identity_guide">Open visual identity guide and review</Link>
  </section>
}
