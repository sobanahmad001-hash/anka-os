import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {dayKey} from '../data/teamQueue.js'
import {calendarDate,calendarEvents,deliveryEvents,deliveryStatus,mediaKind,shiftWeek,weekDays} from '../data/teamViews.js'
import './teamViews.css'

const dateFormat=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric'})
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'})
const zone=clock.resolvedOptions().timeZone
const format=day=>day?dateFormat.format(calendarDate(day)):'No date'

function EventCard({event,select}) {
  const {row,delivery,type,at}=event
  const label=delivery?deliveryStatus(delivery.state):type
  const tone=delivery?.state==='delivered'?'published'
    :label==='Check delivery'||label==='Failed'||(row.late && event.day===row.target)?'warning'
    :type==='Work due'?'work':'target'
  return <button type="button" className="tv-event" data-tone={tone} onClick={()=>select(row.key)}>
    <span>{label}{at&&(delivery?.state==='delivered'?' · Planned ':' · ')+clock.format(at)}</span>
    <strong>{row.card.title}</strong>
    <small>{row.project.project_name}{row.card.channel&&" · "+row.card.channel}{delivery?.destination&&' · '+delivery.destination}</small>
    {!delivery&&<small>{row.status}</small>}
  </button>
}

function Calendar({rows,select,calendar={},setCalendar}) {
  const today=dayKey()
  const days=weekDays(calendar.start||today)
  const agenda=calendar.agenda
  const channels=[...new Set(rows.map(r=>r.card.channel||r.kind))].sort()
  const channel=channels.includes(calendar.channel)?calendar.channel:''
  const events=calendarEvents(channel?rows.filter(r=>(r.card.channel||r.kind)===channel):rows)
  const byDay=new Map()
  for(const event of events) {
    if(!byDay.has(event.day)) byDay.set(event.day,[])
    byDay.get(event.day).push(event)
  }
  const dates=agenda ? [...byDay.keys()] : days
  const empty=!dates.some(date=>byDay.has(date))
  const showWeek=day=>setCalendar({...calendar,agenda:false,start:day})
  return <section className="tv-calendar workspace-card" aria-label="Work and publication dates">
    <div className="tv-tools">
      <select aria-label="Activity channel" value={channel} onChange={e=>setCalendar({...calendar,channel:e.target.value})}>
        <option value="">All channels</option>{channels.map(c=><option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}
      </select>
      <h2 aria-live="polite">{agenda?'All dates':dateFormat.formatRange(calendarDate(days[0]),calendarDate(days[6]))}</h2>
      {!agenda&&<div>
        <button type="button" aria-label="Previous week" onClick={()=>showWeek(shiftWeek(days[0],-1))}>‹</button>
        <button type="button" onClick={()=>showWeek(today)}>Today</button>
        <button type="button" aria-label="Next week" onClick={()=>showWeek(shiftWeek(days[0],1))}>›</button>
      </div>}
      <div>
        <button type="button" aria-pressed={!agenda} onClick={()=>showWeek(days[0])}>Week</button>
        <button type="button" aria-pressed={!!agenda} onClick={()=>setCalendar({...calendar,agenda:true})}>Agenda</button>
      </div>
    </div>
    <p className="tv-note">Work deadlines and publication targets are separate. Delivery times use {zone}.</p>
    {empty&&<div className="tv-empty">Nothing dated this week. <button type="button" onClick={()=>setCalendar({...calendar,agenda:true})}>See all dates and undated work</button></div>}
    <div className={agenda?'tv-agenda':'tv-week'}>
      {dates.map(day=><section key={day} aria-current={day===today?'date':undefined}>
        <h3>{day?calendarDate(day).toLocaleDateString(undefined,agenda
          ?{weekday:'short',day:'numeric',month:'short',year:'numeric'}
          :{weekday:'short',day:'numeric'}):'Undated'}</h3>
        <div>{byDay.get(day)?.map(event=><EventCard key={event.key} event={event} select={select}/>)}</div>
      </section>)}
    </div>
    {!agenda&&!empty&&byDay.has('')&&<div className="tv-empty"><button type="button" onClick={()=>setCalendar({...calendar,agenda:true})}>View {byDay.get('').length} undated in agenda</button></div>}
  </section>
}

function AssetTile({row,select}) {
  const {project,card,design,kind,sourceId}=row
  const node=useRef(null)
  const [media,show]=useState(null)
  const [failed,fail]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    const projectId=project.project_id
    async function read() {
      const request=design
        ? supabase.rpc('design_card_workspace',{p_project:projectId,p_kind:card.kind,p_card:card.id})
        : supabase.rpc('project_role_work',{p_project:projectId,p_action:'read',p_kind:kind,p_source:sourceId})
      const {data,error}=await request.abortSignal(abort.signal)
      if(abort.signal.aborted) return
      const saved=design?data?.version:data?.design
      if(error || !saved || String(saved.number)!==String(card.design_number)) throw Error('Reopen work')
      const type=mediaKind(design?{...saved,desktop:data.desktop,mobile:data.mobile}:saved)
      if(type!=='Image' && type!=='Video') {show({type});return}
      const result=await supabase.storage.from('work-card-files').createSignedUrl(saved.file_path,60)
      if(result.error || !result.data?.signedUrl) throw Error('No preview')
      if(!abort.signal.aborted) show({type,url:result.data.signedUrl})
    }
    const load=()=>read().catch(()=>{if(!abort.signal.aborted) fail(true)})
    let observer
    if(typeof IntersectionObserver==='undefined') load()
    else {
      observer=new IntersectionObserver(entries=>{
        if(entries.some(e=>e.isIntersecting)){
          observer.disconnect()
          if(!abort.signal.aborted) load()
        }
      })
      observer.observe(node.current)
    }
    return ()=>{abort.abort();observer?.disconnect()}
  },[project.project_id,card.kind,card.id,card.design_number,design,kind,sourceId])
  const state=card.approved?'Approved':card.changes||card.change_target?'Changes requested':
    card.design_status==='ready_for_internal_review'?'In review':row.status
  return <button ref={node} type="button" className="tv-asset workspace-card" onClick={()=>select(row.key)}>
    <span className="tv-preview">
      {failed?<small>Open work to inspect</small>:media?.url?
        media.type==='Image'?<img alt="" src={media.url} onError={()=>fail(true)}/>:
          <video muted playsInline preload="metadata" aria-hidden="true" src={media.url+'#t=0.1'} onError={()=>fail(true)}/>:
        <span className="tv-format">{media?.type||'Loading…'}</span>}
      <span>v{card.design_number}{media?.url&&' · '+media.type}</span>
    </span>
    <span className="tv-meta">
      <small>{project.project_name} · {kind==='page'?'Website':row.calendar?'Campaign':'Design'}</small>
      <strong>{card.title}</strong>
      <span className="tw-state" data-tone={card.approved?'success':row.changesDue?'warning':undefined}>{state}</span>
    </span>
  </button>
}

function Results({rows,select}) {
  const deliveries=deliveryEvents(rows).sort((a,b)=>(b.at?.getTime()||0)-(a.at?.getTime()||0))
  const published=deliveries.filter(x=>x.delivery.state==='delivered').length
  const scheduled=deliveries.filter(x=>x.delivery.state==='scheduled').length
  return <section className="tv-results workspace-card" aria-label="Publication results">
    <div className="tv-tools"><h2>Publication by destination</h2>
      <span>{published} published · {scheduled} scheduled · {deliveries.length-published-scheduled} other</span>
    </div>
    <p className="tv-note">Source · Team delivery records. Planned times use {zone}. Only confirmed deliveries count as published.</p>
    {deliveries.map(({row,delivery,day,at,key})=><button type="button" className="tv-delivery" key={key} onClick={()=>select(row.key)}>
      <span><small>{row.project.project_name}</small><strong>{row.card.title}</strong></span>
      <span>{delivery.destination||'Destination pending'}<small>Planned · {format(day)}{at&&' · '+clock.format(at)}</small></span>
      <span className="tw-state" data-tone={delivery.state==='delivered'?'success':['unknown','failed'].includes(delivery.state)?'warning':undefined}>{deliveryStatus(delivery.state)}</span>
    </button>)}
    <div className="tv-empty"><strong>Marketing performance</strong>
      <p>Reach, clicks and leads are unavailable in these delivery records.</p>
    </div>
  </section>
}

export default function TeamViews(props) {
  const {rows,view,select,actor}=props
  if(!rows.length) return <div className="workspace-card tv-empty" role="status">
    {{Calendar:'No matching calendar entries or deadlines.',Results:'No matching delivery records.',Assets:'No matching saved designs.'}[view]}
    {' '}Check the project and search filters.
  </div>
  if(view==='Calendar') return <Calendar {...props}/>
  if(view==='Results') return <Results {...props}/>
  if(view==='Assets') return <section className="tv-assets" aria-label="Design gallery">
    {rows.map(row=><AssetTile key={[actor,row.key,row.card.design_number,row.card.revision].join('/')} row={row} select={select}/>)}
  </section>
  return null
}
