import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase'
import {auditDraft,evidenceStatus,prepareBrief,researchReply,sourceLines,suggestPlaybook} from '../data/salesResearch'

const labels={generic:'General business',real_estate:'Real estate',hvac:'HVAC operations, warranty and dispatch'}
const blankEvidence=()=>({role:'observation',text:'',url:'',date:new Date().toISOString().slice(0,10)})
async function saveEntry(company,kind,body,id=crypto.randomUUID()){
 const {error}=await supabase.rpc('sales_research_save',{request_id:id,company,entry_kind:kind,body})
 if(error)throw Error(error.message)
 return id
}
async function provider(company,mode,params={}){
 const {data,error}=await supabase.functions.invoke('sales-research',{body:{company,mode,...params}})
 if(error)throw Error(data?.error||error.message)
 if(data?.error)throw Error(data.error+(data.status==='charge_unknown'?' · Charge unknown; the reservation remains counted.':''))
 return data
}
export default function SalesResearch({org,userId,access,selected,onClose}){
 const [companies,setCompanies]=useState([]),[notes,setNotes]=useState([]),[active,setActive]=useState(''),[batch,setBatch]=useState([]),[busy,setBusy]=useState(false),[status,setStatus]=useState('')
 useEffect(()=>{
  let alive=true
  async function resolve(){
   const ids=[...new Set(selected.map(r=>r.id))]
   const sources=selected.filter(r=>r.kind==='contact').map(r=>r.id)
   const links=sources.length?await supabase.from('sales_relations').select('record_id,related_id').eq('relation','company').in('record_id',sources):{data:[]}
   if(links.error)throw links.error
   const candidates=[...new Set([...selected.filter(r=>r.kind==='company').map(r=>r.id),...links.data.map(r=>r.related_id)])]
   const issues=selected.filter(r=>r.kind==='contact'&&!links.data.some(l=>l.record_id===r.id)).map(r=>r.name+' · link a company on the contact first.')
   let rows=[]
   if(candidates.length){
    let q=supabase.from('sales_records').select('*').eq('organization_id',org).eq('kind','company').eq('archived',false).in('id',candidates)
    if(access!=='admin')q=q.eq('owner_id',userId)
    const {data,error}=await q;if(error)throw error;rows=data||[]
   }
   if(candidates.length>rows.length)issues.push('Some linked companies are archived or outside your assignment.')
   if(alive){setCompanies(rows);setBatch(rows.map(r=>r.id));setActive(rows[0]?.id||'');setNotes(issues);setStatus(ids.length&&!rows.length?'No assigned company available.':'')}
  }
  resolve().catch(e=>{if(alive)setStatus(e.message)})
  return ()=>{alive=false}
 },[org,selected,userId,access])
 const [revision,refresh]=useState(0)
 const [tickets]=useState(()=>new Map())
 async function prepare(paid=false){
  setBusy(true);const report=[]
  for(const row of companies.filter(r=>batch.includes(r.id))){
   try{
    const {data,error}=await supabase.from('sales_research_entries').select('id,payload').eq('company_id',row.id).eq('kind','brief').order('created_at',{ascending:false}).limit(1)
    if(error)throw error
    if(!data.length)await saveEntry(row.id,'brief',prepareBrief(row))
    if(paid){
     if(data[0]?.payload?.match!=='confirmed'||!row.details?.website){report.push(row.name+' · confirm company identity and save its website first');continue}
     const fingerprint=JSON.stringify([row.id,row.details.website,data[0].id])
     if(!tickets.has(fingerprint))tickets.set(fingerprint,crypto.randomUUID())
     const response=await provider(row.id,'research',{request_id:tickets.get(fingerprint),confirmed_site:row.details.website,playbook:data[0].payload.playbook})
     report.push(row.name+' · '+response.status+(response.status==='complete'?' · open the company to review source matches':''))
     continue
    }
    report.push(row.name+(data.length?' · reopened existing brief':' · prepared; confirm identity and review evidence'))
   }catch(e){report.push(row.name+' · '+e.message)}
  }
  setStatus(report.join('\n'));refresh(v=>v+1);setBusy(false)
 }
 return <section className="sales-workspace mx-auto max-w-5xl space-y-4 p-4 md:p-8"><button onClick={onClose}>Back to Sales</button><h1 className="text-3xl font-semibold">Sales Research</h1>
 {notes.map(n=><p key={n}>{n}</p>)}{companies.length>0&&<><fieldset><legend>Selected companies</legend>{companies.map(r=><label key={r.id}><input type="checkbox" checked={batch.includes(r.id)} onChange={e=>setBatch(e.target.checked?[...batch,r.id]:batch.filter(id=>id!==r.id))}/>{r.name}</label>)}
 <button disabled={busy||!batch.length} onClick={()=>prepare()}>Prepare or reopen {batch.length} call brief{batch.length===1?'':'s'}</button><button disabled={busy||!batch.length} onClick={()=>prepare(true)}>Research confirmed companies · up to $0.25 each, $2 daily total</button></fieldset>
 <label>Company workspace<select value={active} onChange={e=>setActive(e.target.value)}>{companies.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label></>}
 {status&&<p role="status" className="whitespace-pre-wrap">{status}</p>}
 {companies.find(r=>r.id===active)&&<CompanyResearch key={active+':'+revision} company={companies.find(r=>r.id===active)}/>}</section>
}
function CompanyResearch({company}){
 const [history,setHistory]=useState([]),[runs,setRuns]=useState([]),[contacts,setContacts]=useState([]),[cap,setCap]=useState(null),[notice,setNotice]=useState(''),[pending,setPending]=useState(false),[loading,setLoading]=useState(true)
 const [brief,setBrief]=useState(()=>prepareBrief(company)),[question,setQuestion]=useState(''),[draft,setDraft]=useState(''),[appointment,setAppointment]=useState('')
 const [callId,setCallId]=useState(''),[ticket,setTicket]=useState(null)
 async function load(){
  const [h,r,c]=await Promise.all([
   supabase.from('sales_research_entries').select('*').eq('company_id',company.id).order('created_at',{ascending:false}).limit(100),
   supabase.from('sales_research_runs').select('id,mode,status,actual,reserved,result,created_at').eq('company_id',company.id).order('created_at',{ascending:false}).limit(25),
   supabase.from('sales_relations').select('contact:sales_records!record_id(id,name,kind)').eq('related_id',company.id).eq('relation','company')
  ])
  if(h.error||r.error||c.error)throw Error((h.error||r.error||c.error).message)
  setHistory(h.data);setRuns(r.data);setContacts(c.data.map(v=>v.contact).filter(v=>v?.kind==='contact'));return h.data
 }
 useEffect(()=>{load().then(h=>{const b=h.find(v=>v.kind==='brief');if(b)setBrief(b.payload);const a=h.find(v=>v.kind==='audit');if(a)setDraft(a.payload.draft)}).catch(e=>setNotice(e.message)).finally(()=>setLoading(false))
 provider(company.id,'capability').then(setCap).catch(e=>setCap({error:e.message}))
 },[company.id])
 async function act(fn){
  setPending(true);setNotice('')
  try{await fn();await load()}catch(e){setNotice(e.message)}finally{setPending(false)}
 }
 const latest=history.find(v=>v.kind==='brief'),calls=history.filter(v=>v.kind==='call'),call=calls.find(c=>c.id===callId)||calls[0]
 const patch=(key,value)=>setBrief(b=>({...b,[key]:value}))
 function evidence(i,key,val){setBrief(b=>({...b,evidence:b.evidence.map((e,j)=>i===j?{...e,[key]:val}:e)}))}
 async function ask(mode){
  const params={playbook:brief.playbook,confirmed_site:mode==='research'?company.details.website:'',question:mode==='question'?question:''}
  const key=JSON.stringify([mode,params]),request_id=ticket?.key===key?ticket.id:crypto.randomUUID()
  setTicket({key,id:request_id})
  const result=await provider(company.id,mode,{...params,request_id})
  if(result.status!=='complete')throw Error('Request '+result.status+'. Check the run history before starting a new request.')
  setTicket(null);setNotice('Saved provider result. Review the output below.')
 }
 function applyCandidates(run){
  const v=run.result
  setBrief(b=>({...b,evidence:v.evidence||[],hypothesis:v.hypothesis||'',question:v.question||b.question,listen:v.listen||b.listen}))
  setNotice('Candidates copied to the editor. Open each cited source and save only findings you verified.')
 }
 async function recordCall(e){
  e.preventDefault();const d=new FormData(e.currentTarget),form=e.currentTarget
  await act(async()=>{await saveEntry(company.id,'call',{at:new Date().toISOString(),outcome:d.get('outcome'),speaker:d.get('speaker'),answer:d.get('answer'),next:d.get('next'),due:new Date(d.get('due')).toISOString(),contact:d.get('contact')||''});form.reset();setNotice('Call and next task saved to the CRM.')})
 }
 if(loading)return <p>Loading company research…</p>
 return <fieldset disabled={pending} className="space-y-4"><legend className="text-xl">{company.name}</legend>
 {notice&&<p role="status" className="whitespace-pre-wrap">{notice}</p>}
 <p>{cap?.available?'OpenAI Sol enabled · maximum $0.25 per request and $2 per organization per UTC day.':cap?.error||'Checking provider availability…'}</p>
 <label>Playbook<select value={brief.playbook} onChange={e=>{const b=prepareBrief(company,e.target.value,brief.match,brief.evidence,brief.hypothesis);setBrief(b)}}>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>Company identity<select value={brief.match} onChange={e=>patch('match',e.target.value)}><option value="unconfirmed">Unconfirmed</option><option value="ambiguous">Ambiguous match</option><option value="confirmed">I confirmed this company and its website</option></select></label>
 <p>CRM website · {company.details.website||'Missing'}</p>
 <button disabled={!cap?.available||brief.match!=='confirmed'||!company.details.website} onClick={()=>act(()=>ask('research'))}>Research company sources</button>
 <h2>Call brief</h2><p>{evidenceStatus(brief)}</p>
 {brief.evidence.map((e,i)=><fieldset key={i}><legend>Finding {i+1}</legend><label>Use as<select value={e.role} onChange={v=>evidence(i,'role',v.target.value)}><option value="strength">Strength</option><option value="observation">Observation</option></select></label>
 <label>Verified observation<input value={e.text} onChange={v=>evidence(i,'text',v.target.value)}/></label><label>Source URL<input type="url" value={e.url} onChange={v=>evidence(i,'url',v.target.value)}/></label><label>Evidence date<input type="date" value={e.date} onChange={v=>evidence(i,'date',v.target.value)}/></label>{/^https?:\/\//i.test(e.url)&&<a href={e.url} target="_blank" rel="noreferrer">Review source</a>}<button onClick={()=>patch('evidence',brief.evidence.filter((_,j)=>j!==i))}>Remove finding</button></fieldset>)}
 <button disabled={brief.evidence.length>=3||brief.match!=='confirmed'} onClick={()=>patch('evidence',[...brief.evidence,{...blankEvidence(),role:brief.evidence.length?'observation':'strength'}])}>Add dated evidence</button>
 <label>Hypothesis to test<textarea value={brief.hypothesis} onChange={e=>patch('hypothesis',e.target.value)}/></label><label>Opener or question<textarea value={brief.question} onChange={e=>patch('question',e.target.value)}/></label><label>Listen for<textarea value={brief.listen} onChange={e=>patch('listen',e.target.value)}/></label>
 <button onClick={()=>act(async()=>{await saveEntry(company.id,'brief',brief);setNotice('Call brief saved.')})}>Save reviewed brief</button>
 <h2>Research chat</h2><label>Question about {company.name}<textarea value={question} onChange={e=>setQuestion(e.target.value)}/></label>
 <button disabled={!question.trim()||!cap?.available} onClick={()=>act(()=>ask('question'))}>Ask Sol about this company</button>
 <button disabled={!question.trim()} onClick={()=>act(async()=>{await saveEntry(company.id,'message',{question,answer:researchReply(question,latest?.payload||prepareBrief(company),call?.payload)});setQuestion('')})}>Look up in saved brief · free</button>
 {runs.map(run=><details key={run.id} open={run.id===runs[0]?.id}><summary>{run.mode} · {run.status} · {new Date(run.created_at).toLocaleString()}</summary><p>{run.actual==null?'Reserved up to $'+(run.reserved/1e6).toFixed(4):'Measured cost $'+(run.actual/1e6).toFixed(5)}</p>
 {run.result?.answer&&<p>{run.result.answer}</p>}{run.result?.error&&<p>{run.result.error}</p>}{(run.result?.sources||run.result?.evidence||[]).map((s,i)=><p key={i}>{s.text} <a target="_blank" rel="noreferrer" href={s.url}>{s.date} · Source {i+1}</a></p>)}
 {run.mode==='research'&&run.status==='complete'&&<button onClick={()=>applyCandidates(run)}>Review proposed brief</button>}</details>)}
 {history.filter(x=>x.kind==='message').map(x=><p key={x.id}><strong>{x.payload.question}</strong><br/>{x.payload.answer}</p>)}
 <h2>Call outcome</h2><form onSubmit={recordCall}><label>Linked contact<select name="contact"><option value="">Company only</option>{contacts.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label>Outcome<input required name="outcome"/></label><label>Who answered<input name="speaker"/></label><label>Actual prospect answer<textarea name="answer"/></label><label>Next action<input required name="next"/></label><label>Due<input name="due" type="datetime-local" required/></label><button>Log call and next action</button></form>
 {calls.length>0&&<label>Call for handoff and audit<select value={call?.id||''} onChange={e=>{setCallId(e.target.value);setDraft('')}}>{calls.map(c=><option key={c.id} value={c.id}>{c.payload.speaker||'No answer'} · {c.payload.outcome} · {c.created_at.slice(0,10)}</option>)}</select></label>}
 {call&&<p>Prospect-confirmed · {call.payload.speaker||'Unknown'} · {call.payload.answer||'No confirmed answer'}</p>}
 <h2>Founder appointment handoff</h2><label>Appointment details<input value={appointment} onChange={e=>setAppointment(e.target.value)}/></label>
 <button disabled={!latest||!call?.payload.answer||!appointment.trim()} onClick={()=>act(async()=>{await saveEntry(company.id,'handoff',{appointment,brief_id:latest.id,call_id:call.id});setAppointment('');setNotice('Founder handoff saved.')})}>Save founder handoff</button>
 {history.filter(x=>x.kind==='handoff').map(x=><details key={x.id}><summary>{x.payload.appointment}</summary><p>{x.payload.saved_call.speaker} · {x.payload.saved_call.answer}</p><p>Next · {x.payload.saved_call.next}</p><p className="whitespace-pre-wrap">{sourceLines(x.payload.saved_brief).join('\n')||'Insufficient public evidence'}</p><p>Hypothesis · {x.payload.saved_brief.hypothesis||'None'}</p></details>)}
 <h2>Client audit</h2><button disabled={!latest||!call?.payload.answer} onClick={()=>setDraft(auditDraft(latest.payload,call.payload))}>Prepare separate audit draft</button>
 {draft&&<><label>Review and edit client audit<textarea rows={14} value={draft} onChange={e=>setDraft(e.target.value)}/></label><button disabled={!latest||!call?.payload.answer} onClick={()=>act(async()=>{await saveEntry(company.id,'audit',{draft,brief_id:latest.id,call_id:call.id});setNotice('Audit saved for review.')})}>Save audit for review</button></>}
 {history.filter(x=>x.kind==='audit').map(x=><details key={x.id}><summary>Saved audit · {new Date(x.created_at).toLocaleString()}</summary><pre className="whitespace-pre-wrap">{x.payload.draft}</pre></details>)}
 </fieldset>
}
