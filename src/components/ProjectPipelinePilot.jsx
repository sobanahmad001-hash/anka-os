import {MARKETING_CALENDARS, calendarChannel} from '../data/projectMarketingWorkspace.js'
import BrandGuidelines from './BrandGuidelines.jsx'
import BrandApplicationGuidelines from './BrandApplicationGuidelines.jsx'
import {groupFor} from '../data/brandAssetGroups.js'
import ProjectBrandFoundationStart from './ProjectBrandFoundationStart.jsx'
import ProjectWorkHandoff from './ProjectWorkHandoff.jsx'
import {PipelineBrandPreviews} from './BrandAssetPreview.jsx'
import {useEffect,useId,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase.js'
import {createProjectStagePlanRepository} from '../data/projectStagePlanRepository.js'
import {PROJECT_STAGE_PHASES} from '../data/projectStagePlan.js'
import {groupPipelineCards,recordedNextAction} from '../data/projectWorkPipeline.js'
import {websiteView,websiteEntries,websiteDestination} from '../data/websiteWorkspaceNavigation.js'
import WebsiteInventoryViews from './WebsiteInventoryViews.jsx'
import WorkCardAssets from './WorkCardAssets.jsx'
import WebsitePageDesign from './WebsitePageDesign.jsx'
import PageSeoDetails from './PageSeoDetails.jsx'
import PipelineEvidenceEditor from './PipelineEvidenceEditor.jsx'
import './projectPipelinePilot.css'

const services={branding:'Branding & Design',website:'Website',marketing:'Marketing'}
const guidelineLabels = {
 guidelines:'General brand guidelines',
 'website-guidelines':'Website brand guidelines',
 'marketing-guidelines':'Marketing brand guidelines',
}
const repository=createProjectStagePlanRepository(supabase)
const status=value=>({done:'Done',in_progress:'In progress',not_started:'Not started',blocked:'Blocked',in_review:'In review'}[value]||value||'Status unavailable')
const selectedServices=params=>{
 const chosen=(params.get('pipelineServices')||Object.keys(services).join(',')).split(',')
 const valid=Object.keys(services).filter(key=>chosen.includes(key))
 return valid.length?valid:Object.keys(services)
}

function ProjectWorkNavigation({children,currentLabel,locationKey,heading}) {
 const [expandedLocation,setExpandedLocation]=useState(null)
 const open=expandedLocation===locationKey
 const menuId=useId()
 const toggle=useRef(null)
 useEffect(()=>{
  if(expandedLocation!==null&&expandedLocation!==locationKey){
   setExpandedLocation(null)
   if(toggle.current?.getClientRects().length)heading.current?.focus()
  }
 },[locationKey,expandedLocation,heading])
 function handleKey(event){
  if(event.key==='Escape'&&open&&toggle.current?.getClientRects().length){
   event.preventDefault()
   setExpandedLocation(null)
   toggle.current.focus()
  }
 }
 return <nav aria-label="Project work tree" onKeyDown={handleKey}>
  <button ref={toggle} type="button" className="pipeline-tree-toggle" aria-controls={menuId}
   aria-expanded={open} onClick={()=>setExpandedLocation(open?null:locationKey)}>
   <span>Project menu</span><strong>{currentLabel}</strong><span aria-hidden="true" className="pipeline-tree-chevron"/>
  </button>
  <div id={menuId} className="pipeline-tree-destinations" data-expanded={open}>{children}</div>
 </nav>
}

// This pilot arranges existing records only. Applying the preview changes the URL,
// never service activation, stage mappings, cards, approvals or plan versions.
export default function ProjectPipelinePilot({workspace,rows,error,searchParams,setSearchParams,onRefresh,onOpenSetup,section="work",sectionContent,onSection,allowLeaving,DepartmentBoard,stageRepository=repository}){
 const [result,setResult]=useState(null),[refresh,setRefresh]=useState(0),[screen,setScreen]=useState('pipeline'),[choices,setChoices]=useState(()=>selectedServices(searchParams))
 const heading=useRef(null)
 const [showDepartmentBoard,setShowDepartmentBoard]=useState(false)
 const {project,engagement}=workspace
 useEffect(()=>{
  const controller=new AbortController();setResult(null)
  if(engagement?.id)stageRepository.read({organizationId:project.organization_id,projectId:project.id,engagementId:engagement.id},{signal:controller.signal}).then(header=>{if(!controller.signal.aborted)setResult({header})}).catch(cause=>{if(!controller.signal.aborted)setResult({error:cause.message})})
  return()=>controller.abort()
 },[stageRepository,project.organization_id,project.id,engagement?.id,refresh])
 const selected=selectedServices(searchParams)
 const brandRoute=section==='branding-work'||section==='project-chat'&&searchParams.get('channel')==='branding'
 const website=section==='project-chat'?null:websiteView(section,searchParams)
 const branch=searchParams.get('designBranch')
 const creativeLibrary=section==='branding-work'&&branch==='marketing'
 const guideline=section==='branding-work'&&Object.hasOwn(guidelineLabels,branch)?branch:null
 const track=section==='marketing-work'||creativeLibrary?'marketing':website?'website':brandRoute?'branding':selected.includes(searchParams.get('pipelineService'))?searchParams.get('pipelineService'):selected.includes('website')?'website':selected[0]
 const unique=[...new Map((rows||[]).map(row=>[row.key,row])).values()]
 const {byPhase,byService}=groupPipelineCards(unique)
 const pages=unique.filter(row=>row.key.startsWith('page:'))
 const passed=pages.filter(row=>row.manualSeoReview?.passed&&row.schemaReview?.status==='passed').length
 const card=section==='work' && unique.find(row=>row.key===searchParams.get('pipelineCard'))
 const records=new Map((workspace.engagementWorkItems||[]).map(row=>['engagement_work_item:'+row.id,row]))
 const reviewRows=unique.filter(row=>choices.some(key=>row.evidencePhase?.startsWith(key+'.')||row.group===services[key])&&!row.key.startsWith('page:'))
 const ready=Boolean(rows)&&!error&&!result?.error&&Boolean(result?.header)
 function navigate(values){const next=new URLSearchParams(searchParams);for(const [key,value] of Object.entries(values)){if(value===null)next.delete(key);else next.set(key,value)}setSearchParams(next);}
 function show(next){setScreen(next);requestAnimationFrame(()=>heading.current?.focus())}
 function openCard(row){navigate({brandView:null,pipelineCard:row.key});requestAnimationFrame(()=>heading.current?.focus())}
 function visitMarketing(view='overview',channel=null) {
  if (allowLeaving && !allowLeaving()) return
  navigate({tab:'marketing-work',workView:'pipeline',pipelineService:'marketing',marketingView:view,
    calendarChannel:channel,marketingCampaign:null,pipelineCard:null,websiteView:null,designBranch:null,
    brandView:null,channel:null,source:null,fromPage:null,fromActivityKind:null,fromActivity:null,creativeSource:null,creativeService:null})
  show('pipeline')
 }
 const calendarOpen = section === 'marketing-work' && searchParams.get('marketingView') === 'calendar'
 function visitWebsite(view,extra={}){
  if(allowLeaving&&!allowLeaving())return
  navigate({...websiteDestination(view),...extra});show('pipeline')
 }
 const fromPageCard = website === 'designs' && card?.page?.id && searchParams.get('returnWebsitePage') === card.page.id
 function back(){
  if(fromPageCard){visitWebsite('pages',{tab:'work',pipelineCard:card.key,pageArea:searchParams.get('returnPageArea')||'content'});return}
  if(card?.key.startsWith('page:')&&searchParams.get('websiteView')){visitWebsite(['structure','keywords','designs'].includes(website)?website:'pages');return}navigate({pipelineCard:null});requestAnimationFrame(()=>heading.current?.focus())}
 function rowView(row){return <li key={row.key}><button type="button" className="pipeline-pilot-row" onClick={()=>openCard(row)}><strong>{row.title}</strong><span className={row.workStatus==='done'||row.status==='done'?'pipeline-pilot-done':''}>{row.key.startsWith('page:')?'Page':status(row.workStatus||row.status)}</span></button></li>}
 const phase=PROJECT_STAGE_PHASES.find(p=>p.key===card?.evidencePhase)
 const record=card&&records.get(card.key)
 const destinations=[['dashboard','Dashboard'],['project-chat','Workshop'],['work','Work'],['outputs','Assets'],['overview','Settings']]
 const external=section!=='work'
 const destination=['services','resources'].includes(section)?'overview':section
 function returnToWork(values){
  if(external&&allowLeaving&&!allowLeaving())return
  navigate({brandView:null,...values,tab:'work',workView:'pipeline'})
  show('pipeline')
 }
 const moodBoards=unique.filter(row=>row.brandKind==='mood_board')
 const moodBoard=moodBoards.find(row=>row.deliverableId===searchParams.get('deliverable'))||(moodBoards.length===1?moodBoards[0]:null)
 const logoView=section==='branding-work'&&searchParams.get('brandView')==='logo-suite'
 const assetGroup=section==='branding-work'&&groupFor(searchParams.get('brandView'))
 const moodView=section==='branding-work'&&!guideline&&!creativeLibrary&&!logoView&&!assetGroup
 function openBranding(view){
  if(allowLeaving&&!allowLeaving())return
  const board=['project','logo'].includes(view) ? null : moodBoard
  navigate({guideView:null,websiteView:null,pipelineCard:null,fromPage:null,fromActivityKind:null,fromActivity:null,creativeSource:null,creativeService:null,
   designBranch:Object.hasOwn(guidelineLabels,view)||view==='marketing'?view:null,tab:view==='project'||view==='chat'?'project-chat':'branding-work',workView:'pipeline',
   pipelineService:view==='project'?track:view==='marketing'?'marketing':'branding',brandView:groupFor(view)?view:view==='logo'?'logo-suite':view==='mood'?'mood-board':null,
   deliverable:view==='mood'?board?.deliverableId||null:null,channel:view==='project'||view==='chat'?'project':null,
   cardKind:view==='chat'&&board?'engagement_work_item':null,cardId:view==='chat'&&board?board.key.slice('engagement_work_item:'.length):null})
  show('pipeline')
 }
 const foundationView=section==='work'&&searchParams.get('brandView')==='foundation'
 const workOpen=['work','website-work','marketing-work','branding-work'].includes(section)&&website!=='connectors'
 const currentDestination=workOpen?'work':website==='connectors'?'overview':destination
 const menuLabel=workOpen&&!(section==='work'&&!card&&!searchParams.get('pipelineService'))?services[track]:destinations.find(([id])=>id===currentDestination)?.[1]
 const board=DepartmentBoard&&rows&&!error?<DepartmentBoard key={project.id+track} track={track} rows={unique} workspace={workspace} onRefresh={onRefresh}/>:null; const serviceTree=<ProjectWorkNavigation currentLabel={menuLabel} locationKey={section+'?'+searchParams} heading={heading}>{destinations.map(([id,title])=><div key={id}>
  <button type="button" aria-current={currentDestination===id?'page':undefined} onClick={()=>id==='project-chat'?openBranding('project'):id==='work'?returnToWork({pipelineCard:null,websiteView:null,designBranch:null,channel:null}):onSection?.(id)}>{title}</button>
  {id==='work'&&workOpen&&<div className="pipeline-tree-children">{selected.map(key=>{
  const active=track===key
  const stages=PROJECT_STAGE_PHASES.filter(p=>p.track===key)
  const other=(byService.get(services[key])||[]).filter(row=>!row.key.startsWith('page:'))
  function branch(label,items){if(!items.length)return null
   return <details key={label} className="pipeline-tree-branch"><summary>{label} <small>{items.length}</small></summary>
    <ul>{items.map(row=><li key={row.key}><button type="button" aria-current={card?.key===row.key?'page':undefined} onClick={()=>returnToWork({pipelineCard:row.key})}>{row.title}</button></li>)}</ul></details>
  }
  return <div key={key}><button className="pipeline-tree-service" type="button" aria-pressed={active} onClick={()=>key==='branding'?openBranding('guidelines'):key==='website'?visitWebsite('structure'):visitMarketing()}>{services[key]}</button>
   {active&&<div className="pipeline-tree-children">{key==='branding'&&<div className="brand-tree-links">{Object.entries(guidelineLabels).map(([id,label])=>
    <button type="button" key={id} aria-current={guideline===id?'page':undefined} onClick={()=>openBranding(id)}>{label}</button>)}</div>}
    {key==='website'&&<div className="brand-tree-links">{websiteEntries.filter(([id])=>!['chat','connectors'].includes(id)).map(([id,label])=><button type="button" key={id} aria-current={(website==='inventory'?'pages':website==='designs'?'design-queue':website)===id?'page':undefined} onClick={()=>visitWebsite(id)}>{label}</button>)}</div>}{key==='marketing' && <div className="brand-tree-links">
     <button type="button" aria-current={!creativeLibrary&&searchParams.get('marketingView')==='campaigns'?'page':undefined} onClick={()=>visitMarketing('campaigns')}>Campaigns</button>
     <button type="button" aria-current={calendarOpen?'page':undefined} aria-expanded={calendarOpen} onClick={() => visitMarketing('calendar','all')}>Calendar</button>
     {calendarOpen && <div className="pipeline-tree-children">{MARKETING_CALENDARS.map(([id, title]) =>
       <button type="button" key={id} aria-current={calendarChannel(searchParams.get('calendarChannel')) === id ? 'page' : undefined}
         onClick={() => visitMarketing('calendar',id)}>{title}</button>
     )}</div>}
     <button type="button" aria-current={creativeLibrary?'page':undefined} onClick={()=>openBranding('marketing')}>Marketing creatives</button>
     <button type="button" aria-current={!creativeLibrary&&searchParams.get('marketingView')==='results'?'page':undefined} onClick={()=>visitMarketing('results')}>Results</button>
   </div>}{key==='marketing'&&stages.map(p=>branch(p.label,byPhase.get(p.key)||[]))}
    {key==='marketing'&&branch('Other service cards',other)}
    {!DepartmentBoard&&key!=='website'&&!unique.some(row=>row.group===services[key]||row.evidencePhase?.startsWith(key+'.'))&&rows&&<small>No cards yet</small>}</div>}
  </div>
 })}</div>}</div>)}</ProjectWorkNavigation>
 return <section className="pipeline-pilot" aria-label="Work and Pipeline pilot">
  <div className="pipeline-pilot-top"><strong>ANKA OS</strong><span>Project workspace</span></div>
  <div className="pipeline-pilot-content">
   <p className="pipeline-pilot-crumb">{external?project.name:card&&website==='designs'?'Website / Page design':card?`${services[phase?.track]||card.group} / ${phase?.label||'Work'}`:screen==='services'?'Project setup':screen==='review'?'Project setup / Review':'Projects / Work'}</p>
   <header><h2 tabIndex={-1} ref={heading}>{foundationView?'Brand foundation':assetGroup?assetGroup.label:logoView?'Logo suite':moodView?'Mood board':guideline?guidelineLabels[guideline]:creativeLibrary?'Marketing creatives':card?card.title:website==='designs'?'Page design':website?(websiteEntries.find(([id])=>id===(website==='inventory'?'pages':website))?.[1]):section==='marketing-work'?'Marketing':external?destinations.find(([id])=>id===destination)?.[1]:screen==='services'?'Choose services':screen==='review'?'Review your plan':project.name}</h2>{!external&&screen==='pipeline'&&!card&&<button type="button" disabled={!ready} onClick={()=>{setChoices(selected);show('services')}}>Choose services to show</button>}</header>
   {error&&<p role="alert">{error}</p>}{result?.error&&<p role="alert">{result.error}</p>}
   {!engagement?.id?<p>No linked engagement.</p>:!result&&<p role="status">Loading saved plan…</p>}{!rows&&!error&&<p role="status">Loading project cards…</p>}
   {searchParams.get('pipelineCard')&&!card&&rows&&<p role="status">This card is unavailable in the current project. <button onClick={back}>Back to pipeline</button></p>}
   {external?<div className="pipeline-pilot-layout">{serviceTree}<div className="pipeline-project-panel">
    {website==='structure'&&<button type="button" className="workflow-guide-link" onClick={()=>openBranding('website-guidelines')}>View website brand guidelines</button>}
    {website==='design-queue'&&<button type="button" className="workflow-guide-link" onClick={()=>visitWebsite('designs')}>Open website designs</button>}
    {section==='marketing-work'&&(!searchParams.get('marketingView')||searchParams.get('marketingView')==='overview')&&<button type="button" className="workflow-guide-link" onClick={()=>openBranding('marketing-guidelines')}>View marketing brand guidelines</button>}
    {guideline==='guidelines'?<BrandGuidelines rows={unique} project={project} records={records}/>:
     guideline?<BrandApplicationGuidelines key={project.id+guideline} project={project} rows={rows} error={error} kind={guideline==='website-guidelines'?'website':'marketing'}/>:
     ['structure','keywords','pages','designs','design-queue','onpage','technical','wordpress'].includes(website)?<WebsiteInventoryViews view={website} workspace={workspace} pages={pages.map(row=>row.page).filter(Boolean)} loading={!rows&&!error} error={error} onOpenPage={id=>visitWebsite(website,{tab:'work',pipelineCard:'page:'+id})} onManageInventory={()=>visitWebsite('pages',{websiteInventory:'manage'})}/>:sectionContent}
    {board&&(website==='structure'||guideline==='guidelines'||section==='marketing-work'&&(!searchParams.get('marketingView')||searchParams.get('marketingView')==='overview'))&&<details className="handoff-existing"><summary>{services[track]} work cards</summary>{board}</details>}
   </div></div>:foundationView?<div className="pipeline-pilot-layout">{serviceTree}<article className="pipeline-pilot-stages"><ProjectBrandFoundationStart workspace={workspace} rows={rows} error={error} preferredKey={card?.key} onRefresh={onRefresh} onSetup={onOpenSetup}/></article></div>:card&&website==='designs'?<div className="pipeline-pilot-layout">{serviceTree}<article className="pipeline-pilot-stages">
    <button type="button" onClick={back}>{fromPageCard?'Back to page card':'Back to page designs'}</button>
    {card.page?<WebsitePageDesign key={card.key+':'+(searchParams.get('contentVersion')||'')} project={project} page={card.page} designOnly/>:<p>Page design unavailable.</p>}
   </article></div>:card?<div className="pipeline-pilot-layout">{serviceTree}<article className="pipeline-pilot-detail pipeline-pilot-stages">
    <span className={card.workStatus==='done'||card.status==='done'?'pipeline-pilot-badge pipeline-pilot-done':'pipeline-pilot-badge'}>{status(card.workStatus||card.status)}</span>
    {card.group==='Branding & Design' && record && <PipelineBrandPreviews key={project.organization_id+':'+project.id+':'+record.id} project={project} workItemId={record.id}/>}
    <h3>Approval and evidence</h3><p>Recorded Work status: {status(card.workStatus||card.status)}. Card completion and output approval are separate.</p>
    {record?.description&&<details><summary>Recorded card evidence</summary><p className="pipeline-pilot-evidence">{record.description}</p></details>}
    {card.manualSeoReview&&<p>Manual SEO review: {card.manualSeoReview.passed?'Passed':'Review required'} · {card.manualSeoReview.date}</p>}{card.key.startsWith('page:')&&<p>Schema/breadcrumb {card.schemaReview?.status||'pending'}</p>}
    {card.key.startsWith('page:')&&<PageSeoDetails project={project} pageId={card.key.slice(5)} initialArea={searchParams.get('pageArea')||'content'}/>}
    {!card.key.startsWith('page:')&&<WorkCardAssets key={card.key} project={project} cardKey={card.key}/>}
    <Link to={card.href} state={{from:location.pathname+'?'+searchParams.toString()}}>Open original record and approval history</Link>
    {!card.key.startsWith('page:')&&<><h3>Next action</h3><p>{card.nextAction||recordedNextAction(record?.description)||'No next action recorded. Review the original card before continuing.'}</p></>}
    <button type="button" className="pipeline-pilot-primary" onClick={back}>{card.key.startsWith('page:')&&searchParams.get('websiteView')?(website==='designs'?'Back to page designs':website==='structure'?'Back to product structure':'Back to web pages'):'Back to pipeline'}</button>
   </article></div>:screen==='services'?<>
    <p className="pipeline-pilot-subtitle">Each service includes its standard stages.</p><p>Choose services to show in this preview. Saved project scope stays unchanged.</p>
    <fieldset className="pipeline-pilot-choices"><legend className="sr-only">Services in the preview</legend>{Object.entries(services).map(([key,name])=><label key={key}><input type="checkbox" checked={choices.includes(key)} onChange={event=>setChoices(old=>event.target.checked?[...old,key]:old.filter(x=>x!==key))}/><strong>{name}</strong></label>)}</fieldset>
    <footer><button onClick={()=>show('pipeline')}>Cancel</button><button className="pipeline-pilot-primary" disabled={!choices.length||!ready} onClick={()=>show('review')}>Review plan</button></footer>
   </>:screen==='review'?<>
    <p className="pipeline-pilot-subtitle">Reuse these existing cards in the selected stages.</p>
    <ul className="pipeline-pilot-review">{reviewRows.map(row=><li key={row.key}><strong>{row.title}</strong><span>{PROJECT_STAGE_PHASES.find(p=>p.key===row.evidencePhase)?.label||row.group}</span><span className={row.workStatus==='done'||row.status==='done'?'pipeline-pilot-done':''}>{status(row.workStatus||row.status)}</span></li>)}</ul>
    {!reviewRows.length&&<p>No existing cards in these services.</p>}<p>Applies this preview only. Existing card IDs, approvals and history are retained.</p>
    <footer><button onClick={()=>show('services')}>Back</button><button className="pipeline-pilot-primary" disabled={!ready} onClick={()=>{navigate({pipelineServices:choices.join(','),pipelineService:choices.includes(track)?track:choices[0],pipelineCard:null});show('pipeline')}}>Apply preview</button></footer>
   </>:<>
    <div className="pipeline-pilot-layout">{serviceTree}
     <div className="pipeline-pilot-stages">
      {rows&&!error&&<ProjectWorkHandoff workspace={workspace} rows={unique} selectedServices={selected} params={searchParams} onSelect={(key,value)=>navigate({[key]:value})}/>}
      <details className="handoff-existing" onToggle={event=>setShowDepartmentBoard(event.currentTarget.open)}><summary>{services[track]} work cards and stage evidence</summary>{showDepartmentBoard&&board}
      {PROJECT_STAGE_PHASES.filter(p=>p.track===track).map(p=>{
       const cards=byPhase.get(p.key)||[]
       if(!cards.length&&!(p.key==='website.seo_review'&&pages.length))return null
       return <section className="pipeline-pilot-stage" key={p.key}><h4>{p.label}</h4>{cards.length>0&&<ul>{cards.map(rowView)}</ul>}{p.key==='website.seo_review'&&<details><summary><strong>Page SEO reviews</strong><span className={passed===pages.length?'pipeline-pilot-done':''}>{passed}/{pages.length} passed</span></summary><p>Recorded manual sign-offs, not automated verification or execution approval.</p><ul>{pages.map(row=><li key={row.key}><button className="pipeline-pilot-row" onClick={()=>openCard(row)}>{row.title}<span>{row.manualSeoReview?.passed&&row.schemaReview?.status==='passed'?'Passed · '+row.manualSeoReview.date:'Schema/breadcrumb '+(row.schemaReview?.status||'pending')}</span></button></li>)}</ul></details>}</section>
      })}
      {!board&&(byService.get(services[track])||[]).filter(row=>!row.key.startsWith('page:')).length>0&&<section className="pipeline-pilot-stage"><h4>Other service cards</h4><ul>{byService.get(services[track]).filter(row=>!row.key.startsWith('page:')).map(rowView)}</ul></section>}
      {!board&&!unique.some(row=>row.evidencePhase?.startsWith(track+'.')||row.group===services[track])&&rows&&<p>No recorded cards.</p>}
      </details>
     </div></div>
    <details className="pipeline-pilot-advanced"><summary>Saved plan and evidence settings</summary><p>{result?.header?.plan_version?'Saved plan v'+result.header.plan_version:'No saved plan yet'}. Work status and execution mapping remain separate.</p><button onClick={()=>{setRefresh(n=>n+1);onRefresh?.()}}>Refresh saved records</button>{result?.header?.can_manage&&<><button onClick={onOpenSetup}>Manage saved project scope</button><PipelineEvidenceEditor workspace={workspace} rows={rows} onRefresh={onRefresh}/></>}{result?.header&&!result.header.can_manage&&<p>Read-only project access. Preview controls do not change saved records.</p>}</details>
   </>}
  </div>
 </section>
}
