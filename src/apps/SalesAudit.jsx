import ContactAuditRun from './ContactAuditRun.jsx'
import {auditBrief,playbooks} from '../data/salesAudit.js'

function publicUrl(value) {
  try {
    const url = new URL(value)
    if (['http:','https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { return null }
}

export default function SalesAudit({industry, contact, activities, tasks, notes, onIndustry, research, onResult}) {
  const details = contact?.details || {}
  const website = publicUrl(details.company_website)
  const source = publicUrl(details.company_source_url)
  const query = [details.company_name,contact?.name,details.city,details.state].filter(Boolean).join(' ')
  const brief = industry && auditBrief(industry,contact,notes,activities,tasks,research)
  return <section className="sales-audit" aria-label="Pre-call audit">
    <label>Pre-call audit<select value={industry} onChange={e=>onIndustry(e.target.value)}>
      <option value="">Choose industry</option>
      {Object.keys(playbooks).map(name=><option key={name}>{name}</option>)}
    </select></label>
    {brief && <>
      <h3>{brief.title}</h3>
      {contact&&<ContactAuditRun key={contact.id+industry} contact={contact} industry={industry} onResult={onResult}/>}
      <h4>Research on file</h4>
      {research?.sourceType==='pasted'&&<p>Agent-supplied listing · Verify against the original.</p>}
      {research?.site&&<a href={publicUrl(research.site)} target="_blank" rel="noreferrer">{research.site}</a>}
      {research?.identities?.map((item,i)=><p key={i}><b>{item.kind.replaceAll('_',' ')} · {item.value}</b><br/>“{item.quote}” <a href={publicUrl(item.url)} target="_blank" rel="noreferrer">{item.date} ↗</a></p>)}
      {research&&!research.identities?.some(item=>item.kind==='owner')&&<p>Owner unconfirmed. Ask who handles this decision.</p>}
      {website && <a href={website} target="_blank" rel="noreferrer">Company website ↗</a>}
      {details.company_evidence && <p>CRM · {details.company_evidence}</p>}
      {source && <p><a href={source} target="_blank" rel="noreferrer">Recorded source ↗</a> {details.company_verified_at}</p>}
      {notes && <p>Your notes · {notes}</p>}
      {brief.last && <p>Last activity · {brief.last.summary}</p>}
      {brief.next && <p>Next · {brief.next.title} {brief.next.due_at && new Date(brief.next.due_at).toLocaleString()}</p>}
      {research?.evidence?.map((e,i)=><p key={i}>{e.role==='strength'?'Strength':'Observation'} · “{e.text}” {publicUrl(e.url)&&<a href={publicUrl(e.url)} target="_blank" rel="noreferrer">{e.date} ↗</a>}</p>)}
      {!details.company_evidence && !notes && !research?.evidence?.length && <p>No company evidence yet. Check the sources below and paste findings into Call notes.</p>}
      {query && <p><a href={'https://www.google.com/search?q='+encodeURIComponent(query)} target="_blank" rel="noreferrer">Find public sources ↗</a> · <a href={'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query)} target="_blank" rel="noreferrer">Check local profile ↗</a></p>}
      <details><summary>Research checklist</summary><ol>{brief.checks.map(item=><li key={item}>{item}</li>)}</ol></details>
      <h4>Open the call</h4><p>{brief.opener}</p>
      <h4>Questions to test</h4>
      {brief.topics.map(topic=><div key={topic.title}><b>{topic.title}</b><p>{topic.question}</p><small>{topic.offer}</small></div>)}
      {research?.question&&<p>{research.question}</p>}
      <h4>Listen for</h4><p>{research?.listen || brief.listen}</p>
      <h4>Ask for the appointment</h4><p>{brief.close}</p>
    </>}
  </section>
}
