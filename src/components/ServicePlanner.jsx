import {createTemplates} from '../data/sphereProduction.js'
import {useState} from 'react'
import {addStarter,checkPlan,nextPeriod,preparePeriod,removeItem,starters} from '../data/managerSetup.js'

function automaticOwner(source){
  return source.writers.find(w=>w.id===source.default_writer)?.name||'Shared managers'
}

function Staff({staff,roster,save}) {
  const [person,choose]=useState('')
  const [roles,change]=useState([])
  const selected=staff.find(m=>m.id===person)
  const current=roster.find(r=>r.email===selected?.email)?.lanes||[]
  return <details className="ms-panel">
    <summary>Optional team changes · {roster.length} contributors</summary>
    <p>Choose an eligible contributor. Existing roles are preserved here. Manage removals in Team.</p>
    {!staff.length?<p>Ask an administrator to provision a dedicated contributor, then refresh the project.</p>:
      <div className="ms-fields">
        <label>Team member<select value={person} onChange={e=>{choose(e.target.value);change([])}}>
          <option value="">Choose contributor</option>
          {staff.map(m=><option key={m.id} value={m.id}>{m.name||m.email}</option>)}
        </select></label>
        {selected&&<div className="ms-row">
          {['content','design','marketing'].map(role=><label key={role} className="ms-check">
            <input type="checkbox" checked={current.includes(role)||roles.includes(role)}
              disabled={current.includes(role)||(role==='design'&&!selected.design)}
              onChange={e=>change(e.target.checked?[...roles,role]:roles.filter(r=>r!==role))}/>
            {{content:'Content',design:'Design',marketing:'Marketing'}[role]}</label>)}
          <button type="button" className="workspace-button" disabled={!roles.some(r=>!current.includes(r))}
            onClick={()=>{if(window.confirm('Grant these project roles to '+selected.email+'?'))save(selected.email,[...new Set([...current,...roles])])}}>Apply roles</button>
        </div>}
      </div>}
  </details>
}

function Assignment({item,index,source,plan,edit,remove}) {
  const field=name=>({value:item[name]??'',onChange:e=>edit({[name]:e.target.value})})
  return <div className="ms-panel">
    <div className="ms-row">
      <h4>{index+1} · {starters[item.service].label}</h4>
      <button type="button" className="ms-link" onClick={remove}>Remove</button>
    </div>
    <div className="ms-fields">
      {item.type==='page'&&<>
        <label>Page inventory<select value={item.page_id||''} onChange={e=>{
          const page=source.pages.find(p=>p.id===e.target.value)
          edit({page_id:e.target.value,slug:'',title:page?.title||''})
        }}>
          <option value="">Create a new page</option>
          {source.pages.map(p=><option key={p.id} value={p.id} disabled={p.planned}>{p.title} · {p.slug}{p.planned?' · Already assigned':''}</option>)}
        </select></label>
        {!item.page_id&&<label>URL path<input required maxLength={120} placeholder="services/home-security" {...field('slug')}/></label>}
      </>}
      {item.type==='task'&&<label>Production stage<select {...field('gate')}>
        <option value="">After plan approval</option><option value="identity">Identity · after M2</option>
        <option value="research">Research · after M3 unless authorized early</option>
      </select></label>}
      <label>Assignment title<input required maxLength={160} readOnly={Boolean(item.page_id)} {...field('title')}/></label>
      <label>Work deadline<input type="date" required {...field('due')}/></label>
      {item.type==='activity'&&<>
        <label>Activity date<input type="date" min={item.due} required {...field('event_date')}/></label>
        {source.type==='internal'&&<span>Internal calendar only. Acceptance closes this work. There is no external release.</span>}
        <label>Channel<select {...field('channel')} onChange={e=>edit({channel:e.target.value,...(e.target.value==='email'?{needs_design:false}:{})})}><option value="social">Social</option><option value="content">Content</option>{source.type!=='internal'&&<option value="email">Email · plain text</option>}</select></label>
      </>}
      <label>Content &amp; marketing<select {...field('assignee')}>
        <option value="">Automatic · {automaticOwner(source)}</option>{source.writers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
      </select></label>
      {source.reviewers?.length>0&&<label>Review owner<select {...field('review_owner')}>
        <option value="">Me</option>{source.reviewers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
      </select></label>}
      <label>Priority<select {...field('priority')}>
        <option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option>
      </select></label>
      {index>0&&<label>Depends on<select value={item.depends_on??''} onChange={e=>edit({depends_on:e.target.value===''?'':Number(e.target.value)})}>
        <option value="">No dependency</option>
        {plan.items.slice(0,index).map((i,n)=><option value={n} key={n}>{n+1} · {i.title||'Untitled'}</option>)}
      </select></label>}
      <label className="ms-check"><input type="checkbox" disabled={item.channel==='email'} checked={item.needs_design} onChange={e=>edit({needs_design:e.target.checked})}/>Design required</label>
      {item.type==='activity'&&<details className="ms-wide">
        <summary>Destination and performance tracking</summary>
        <div className="ms-fields">
          <label>Intended destination<input maxLength={200} placeholder="Account or page name" {...field('destination')}/></label>
          <label>Conversion event<input maxLength={200} placeholder="Quote request" {...field('conversion_event')}/></label>
          <label>Campaign ID<input maxLength={160} {...field('campaign_id')}/></label>
          <label>Creative ID<input maxLength={160} {...field('creative_id')}/></label>
          <label>Public tracking link<input type="url" maxLength={1000} placeholder="https://…" {...field('tracking_link')}/></label>
          <label>Review date<input type="date" min={item.event_date} {...field('review_date')}/></label>
        </div>
        <p>Use public details only. These planning notes do not authorize a destination or connect analytics.</p>
      </details>}
      <label className="ms-wide">Brief and acceptance evidence<textarea rows={3} maxLength={4000} {...field('brief')}/></label>
    </div>
  </div>
}

export function PlanPreview({plan,source}) {
  const period=nextPeriod(plan)
  return <div className="ms-stack">
    <h3>{plan.items.length} {plan.items.length===1?'assignment':'assignments'} · {plan.timezone}</h3>
    <p className="ms-copy">{plan.objectives}</p>
    {plan.exclusions&&<p>Excluded · {plan.exclusions}</p>}
    {period&&<p>Current period · {plan.period_start} to {plan.period_end}<br/>
      {plan.renewal==='pause'?'Pause after this period':'Next period preview · '+period.start+' to '+period.end+' · '+period.count+' items, subject to review'}</p>}
    <ol>{plan.items.map((item,i)=><li className="ms-panel" key={i}>
      <h4>{i+1} · {item.title} · {item.priority}</h4>
      <p>{item.depends_on!==''&&item.depends_on!=null?'After item '+(item.depends_on+1)+' · ':''}
        {source.writers.find(w=>w.id===item.assignee)?.name||automaticOwner(source)} · Due {item.due}
        {item.event_date&&' · Activity '+item.event_date}</p>
      <p>{item.type==='page'?(item.page_id?'Use existing page':'Create page · '+item.slug)+' · Copy and SEO':'Prepare brief and copy'}
        {item.needs_design?' → Design':''} → Review by {source.reviewers?.find(m=>m.id===item.review_owner)?.name||'you'} → {item.type==='page'?'Implementation and QA':item.type==='activity'&&source.type!=='internal'&&item.channel==='social'?'Delivery checks':item.channel==='email'?'Sales approval and Reach delivery':'Acceptance'}</p>
      {item.gate&&<p>{item.gate==='identity'?'After M2 · brand direction':'Research · follows project order'}</p>}
      <p className="ms-copy">{item.brief}</p>
      {item.type==='activity'&&<p>{[item.destination,item.conversion_event,item.tracking_link,item.review_date].filter(Boolean).join(' · ')}</p>}
    </li>)}</ol>
    <p>Production approval is separate from publishing. A manager with destination access must confirm any release.</p>
  </div>
}

export default function ServicePlanner({project,plan,source,staff,roster,saveStaff,change,review}) {
  const [service,choose]=useState('website'),[paths,editPaths]=useState(''),[writer,assign]=useState('')
  const suggested=createTemplates(plan,source,service,paths,plan.period_start||project.start_date||new Date().toISOString().slice(0,10),writer)
  const [issue,warn]=useState('')
  const edit=update=>{change({...plan,...update});warn('')}
  const field=name=>({value:plan[name]||'',onChange:e=>edit({[name]:e.target.value})})
  const designers=roster.filter(r=>r.lanes.includes('design'))
  const retainer=source.type==='retainer'
  const previous=source.plans?.find(p=>p.request_id===source.periods?.[0]?.request_id)?.input
  const period=nextPeriod(previous)
  return <div className="ms-stack">
    <h3>Services and assignments</h3>
    <div className="ms-note">
      <strong>Automatic routing</strong>
      <p>Content &amp; marketing · {automaticOwner(source)}</p>
      <p>Design · {designers.length===1?designers[0].email.split('@')[0]+' receives each approved design brief':designers.length?'Choose a designer at handoff':'No eligible designer yet'}</p>
      {!source.default_writer&&<p>Any project manager can work on the same record. Once a stage is complete, everyone sees the next step.</p>}
    </div>
    {retainer&&period&&!plan.items.length&&<div className="ms-row ms-note">
      <p>{previous.renewal==='pause'?'Paused · ':''}Proposed period · {period.start} to {period.end} · {period.count} items</p>
      <button type="button" className="workspace-button" onClick={()=>change(preparePeriod(previous,source))}>Prepare next period</button>
    </div>}
    {saveStaff&&<Staff staff={staff} roster={roster} save={saveStaff}/>}
    <form className="ms-stack" onSubmit={e=>{e.preventDefault();const reason=checkPlan(plan,source);if(reason)warn(reason);else review()}}>
      <div className="ms-fields">
        <label>Objective and acceptance criteria<textarea rows={3} maxLength={4000} required {...field('objectives')}/></label>
        <label>Out of scope<textarea rows={3} maxLength={4000} {...field('exclusions')}/></label>
        <label>Time zone<input required list="ms-timezones" {...field('timezone')}/></label>
        <datalist id="ms-timezones">{['UTC',...(Intl.supportedValuesOf?.('timeZone')||[])].map(zone=><option key={zone} value={zone}/>)}</datalist>
        {retainer&&<>
          <label>Period starts<input type="date" required {...field('period_start')}/></label>
          <label>Period ends<input type="date" required min={plan.period_start} {...field('period_end')}/></label>
          <label>After this period<select {...field('renewal')}><option value="manual">Review next period</option><option value="pause">Pause</option></select></label>
        </>}
      </div>
      <details className="ms-panel">
        <summary>Generate a production plan from services</summary>
        <p>Existing URLs stay in Project Work. Add new deliverables here, then review owners and dates before applying.</p>
        <div className="ms-fields">
         <label>Service template<select value={service} onChange={e=>choose(e.target.value)}>{Object.entries(starters).map(([id,x])=><option key={id} value={id}>{x.label}</option>)}</select></label>
         <label>Proposed writer<select value={writer} onChange={e=>assign(e.target.value)}><option value="">Automatic · {automaticOwner(source)}</option>{source.writers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        </div>
        {service==='website'&&<label>New pages · one path and optional title per line<textarea rows={5} value={paths} onChange={e=>editPaths(e.target.value)} placeholder={'/ | Homepage\\n/services | Services\\n/contact | Contact'}/></label>}
        <p>{suggested.length} new items · {suggested.slice(0,4).map(i=>i.title).join(' · ')}</p>
        {suggested.length+plan.items.length>50&&<p>Split the plan into groups of at most 50.</p>}
        <button type="button" className="workspace-button" disabled={!suggested.length||suggested.length+plan.items.length>50||source.services?.find(x=>x.id===service)?.available===false}
          onClick={()=>{edit({items:[...plan.items,...suggested.map(i=>i.service==='creative'&&i.title==='Visual identity'?{...i,gate:'identity'}:i)]});editPaths('')}}>Add proposed work to review</button>
      </details>
      <div className="ms-services">{Object.entries(starters).map(([id,item])=>
        <button type="button" key={id} disabled={plan.items.length>=50||source.services?.find(s=>s.id===id)?.available===false} onClick={()=>{change(addStarter(plan,id,project));warn('')}}>
          <strong>+ {item.label}</strong><span>{source.services?.find(s=>s.id===id)?.available===false?'Setup required':source.services?.find(s=>s.id===id)?.scope_name||item.title||'Custom assignment'}</span>
        </button>)}</div>
      <p>Add a starter for each deliverable. Inventory stays outside production until you choose it.</p>
      {plan.items.map((item,i)=><Assignment key={i} {...{item,plan,source}} index={i}
        edit={update=>edit({items:plan.items.map((a,n)=>i===n?{...a,...update}:a)})}
        remove={()=>{change(removeItem(plan,i));warn('')}}/>)}
      {plan.items.some(i=>i.type==='activity'||i.type==='page')&&<p className="ms-note">Check publishing setup with the administrator before the first release. Planning does not grant destination access.</p>}
      {issue&&<p role="alert">{issue}</p>}
      <button className="workspace-button ms-main" disabled={!plan.items.length}>Review assignments</button>
    </form>
  </div>
}
