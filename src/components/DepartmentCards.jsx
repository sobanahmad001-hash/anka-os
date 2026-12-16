import {useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {departmentCards,departments,cardDestination} from '../data/departmentCards.js'
import {workItems} from '../data/workItemsRepository.js'
import {EMPTY_WORK_ITEM,workItemSaveInput} from '../data/workItems.js'
import WorkCardAssets from './WorkCardAssets.jsx'
import './departmentCards.css'

const specialistViews={
 'Brand foundation':'tab=work&workView=pipeline&pipelineService=branding&brandView=foundation',
 'Site structure':'tab=website-work&websiteView=structure',
 'Keyword research':'tab=website-work&websiteView=keywords',
 'Page design':'tab=website-work&websiteView=design-queue',
 'Brand guidelines':'tab=branding-work&designBranch=guidelines',
 'Mood board':'tab=branding-work&brandView=mood-board',
 'Logo suite':'tab=branding-work&brandView=logo-suite',
}
function specialist(project,title){
 const query=Object.hasOwn(specialistViews,title)&&specialistViews[title]
 return query?<Link className="workspace-button" to={'/sphere/workspace/projects/'+project.id+'?'+query}>Open {title.toLowerCase()}</Link>:null
}

export default function DepartmentCards({track,workspace,rows,onRefresh}){
  const {project,engagement}=workspace
  const [busy,setBusy]=useState(''),[notice,setNotice]=useState('')
  const lock=useRef(false)
  const {records,starters,active}=departmentCards(track,rows,workspace.services)
  const dept=departments[track]
  async function create(title){
    if(lock.current)return
    lock.current=true
    setBusy(title);setNotice('')
    try{
      const existing=await workItems.list(project.organization_id,engagement.id)
      if(!existing.some(w=>w.department_id===dept.id&&w.title.trim().toLowerCase()===title.toLowerCase())){
        await workItems.save(workItemSaveInput({...EMPTY_WORK_ITEM,title,department_id:dept.id},engagement.id,{organizationId:project.organization_id}))
      }
      onRefresh()
    }catch(e){
      setNotice('Could not confirm this card. Refresh Work before trying again. '+e.message)
    }finally{lock.current=false;setBusy('')}
  }
  return <section className="department-cards" aria-label={dept.name+' work cards'}>
    <header><h3>Work cards</h3><span>{records.length} saved · {active?'Active service':'Service inactive'}</span></header>
    {notice&&<p role="alert">{notice}</p>}
    <div className="department-grid">
      {records.map(r=><article key={r.key}>
        <small>{r.page?'Website page':'Work'} · {(r.workStatus||r.status||'Recorded').replaceAll('_',' ')}</small>
        <Link className="department-title" to={cardDestination(project.id,r.key)}>{r.title}</Link>
        <p>{r.page?r.page.path:[r.owner||'Unassigned',r.day||'No deadline'].join(' · ')}</p>
        <nav>{!r.page&&specialist(project,r.title)}<Link to={r.href}>{r.page?'Manage page':'Manage card'}</Link>
          <Link to={cardDestination(project.id,r.key,true)}>Open in Workshop</Link></nav>
        {track==='marketing'&&/^(content calendar|social media calendar|email marketing)$/i.test(r.title)&&<Link className="workspace-button" to={'/sphere/workspace/projects/'+project.id+'?tab=marketing-work&pipelineService=marketing&marketingView=calendar&calendarChannel='+(r.title.toLowerCase().startsWith('social')?'social':r.title.toLowerCase().startsWith('email')?'email':'all')}>Open calendar</Link>}
        <WorkCardAssets project={project} cardKey={r.key}/>
      </article>)}
      {starters.map(([title])=><article key={title} className="department-starter">
        <small>{active?'Available to start':'Inactive · planning only'}</small>
        <strong>{title}</strong>
        {specialist(project,title) || (engagement?.id&&!project.archived_at?<button className="workspace-button" type="button" disabled={!!busy} onClick={()=>create(title)}>{busy===title?'Adding…':'Add work card'}</button>:<span>Project setup required</span>)}
      </article>)}
    </div>
    {!!starters.length&&<p>Adding a card starts an unassigned task. It does not activate a service or approve work.</p>}
  </section>
}
