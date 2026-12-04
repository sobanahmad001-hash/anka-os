import AutomaticBoardReturn from './AutomaticBoardReturn.jsx'
import {approvedBoardId,boardApproval,downloadBoardPlugin} from '../data/approvedBoardHandoff.js'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {projectSharedChat} from '../data/projectSharedChatRepository.js'
import {supabase} from '../lib/supabase.js'
import ProjectSharedAiAction from './ProjectSharedAiAction.jsx'
import {aiStudy,moodStudyPrompt,approvedVision,visionId,pilotProject,moodCard,foundationCard,approvedPositioning,initialStudy,encodeStudy,readStudy} from '../data/brandingMoodStudy.js'

function Preview({study}) {
 const [stone,timber,shade]=study.colors
 const fields=[
  `linear-gradient(90deg,${stone} 0 27%,transparent 27% 73%,${stone} 73%),linear-gradient(135deg,${shade} 30%,${timber} 30% 55%,${stone} 55%)`,
  `repeating-linear-gradient(105deg,${timber} 0 7%,${shade} 7% 9%,${stone} 9% 14%)`,
  `radial-gradient(ellipse at 50% 88%,${timber} 0 24%,transparent 25%),linear-gradient(90deg,${shade} 0 25%,${stone} 25% 80%,${timber} 80%)`,
 ]
 return <figure className="my-4"><h4 className="text-xl">{study.title}</h4><p>{study.direction}</p><div style={{display:'grid',gap:12,gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,150px),1fr))'}}>{study.panels.map((caption,i)=><div key={i}><div aria-hidden="true" style={{aspectRatio:'4 / 3',background:fields[i]}}/><p>{caption}</p></div>)}</div><figcaption>{study.aiSource && <span>Based on Branding AI reply {study.aiSource.reply} · </span>}Draft v{study.version} · Architectural color and material studies · {study.colors.join(' / ')}</figcaption></figure>
}
export default function BrandingMoodStudy({project,actorId,records,editor=false,signal}) {
 const [history,setHistory]=useState(null),[error,setError]=useState(''),[edit,setEdit]=useState(null),[refresh,setRefresh]=useState(0)
 const [replies,setReplies]=useState([])
 const [approved,setApproved]=useState(false)
 const [vision,setVision]=useState(null)
 const recoveryKey=['anka-mood-board',project.organization_id,project.id,actorId].join(':')
 const pending=useRef(null),lock=useRef(false)
 const scope={projectId:project.id,organizationId:project.organization_id,channel:'branding'}
 useEffect(()=>{
  let active=true
  async function load(){
   const {data:source,error:failure}=await supabase.rpc('work_content_version',{p_org:project.organization_id,p_project:project.id,p_id:visionId})
   if(failure)throw failure
   if(active)setVision(source?.id===visionId&&source.version===1&&source.body===approvedVision?source:null)
   const studies=[],answers=[];let cursor,foundApproval=false
   do{
    const page=await projectSharedChat.read(scope,{signal,cursor})
    if(!active)return
    foundApproval ||= page.messages.some(r=>r.project_id===project.id && r.organization_id===project.organization_id && r.channel==='branding' && r.role==='user' && r.author_id===project.owner_id && r.body===boardApproval)
    answers.push(...page.messages.filter(row=>row.evidence?.action==='ai_reply'));studies.push(...page.messages.map(row=>readStudy(row,project)).filter(Boolean))
    cursor=page.has_older?page.cursor:null
   }while(cursor)
   setApproved(foundApproval);setReplies(answers);setHistory(studies.sort((a,b)=>b.version-a.version));setError('')
  }
  load().catch(e=>{if(active)setError(e.message)})
  return()=>{active=false}
 },[project.id,project.organization_id,project.owner_id,refresh,signal])
 const latest=history?.[0]
 const handoff=approved&&history?.find(s=>s.id===approvedBoardId&&s.version===4&&s.title==='The measured threshold'&&s.colors.join('/')==='#F2F3EF/#20364C/#90999B')
 const candidate=replies.map(answer=>aiStudy(answer,project,latest)).find(Boolean)
 const source=records?.find(r=>r.id===foundationCard&&r.project_id===project.id&&r.organization_id===project.organization_id)
 const current=vision&&source?.description?.trim()===approvedPositioning
 async function save(event){
  event.preventDefault();if(lock.current||!current||actorId!==project.owner_id)return
  lock.current=true
  try{
   const request=pending.current||JSON.parse(sessionStorage.getItem(recoveryKey)||'null')||{id:crypto.randomUUID(),body:encodeStudy(edit,latest?.id||null,(latest?.version||0)+1)}
   sessionStorage.setItem(recoveryKey,JSON.stringify(request));pending.current=request
   const board=readStudy({...request,project_id:project.id,organization_id:project.organization_id,role:'user',author_id:actorId,channel:'branding'},project)
   if(!board)throw Error('Check the title, direction and panel captions before saving.')
   const {data:receipt,error:saveError}=await supabase.rpc('save_hybrid_work_draft',{p_org:project.organization_id,p_project:project.id,p_card_kind:'engagement_work_item',p_card_id:moodCard,p_request:request.id,p_title:'Branding chat mood board',p_body:request.body,p_previous:board.parent})
   if(saveError)throw saveError
   if(receipt?.version_id!==request.id||receipt.card_id!==moodCard)throw Error('Could not verify the saved proposal version.')
   await projectSharedChat.send(scope,request,{signal})
   sessionStorage.removeItem(recoveryKey);pending.current=null;setEdit(null);setHistory(null);setRefresh(n=>n+1)
  }catch(e){setError(e.message)}finally{lock.current=false}
 }
 if(project.id!==pilotProject)return null
 return <section className="workspace-card p-4" aria-label="Mood board proposal"><h3>Mood board proposal</h3>
 {error&&<p role="alert">{error}</p>}
 {editor&&current&&handoff&&actorId===project.owner_id&&<details><summary>Approved v4 · Editable Figma handoff</summary><p>Download the plugin code. In Figma Desktop open the <a href="https://www.figma.com/design/uiZQzLFrbzCC4CLIAWFUKz/?node-id=32-2">Private Atlas design</a>. Under Plugins → Development → New plugin, create a Run once plugin. Replace its code.js with the download and run it in that file. Copy link to selection and attach it to this Mood board card.</p><button onClick={()=>downloadBoardPlugin(handoff)}>Download approved v4 plugin code</button></details>}
 {editor&&current&&handoff&&actorId===project.owner_id&&<AutomaticBoardReturn project={project} study={handoff}/>}
 {latest&&<Preview study={latest}/>}
 {history?.length>1&&<details><summary>Earlier proposals</summary>{history.slice(1).map(s=><Preview key={s.id} study={s}/>)}</details>}
 {editor&&<><p>Positioning · {current?approvedPositioning:'Exact foundation wording unavailable.'}</p><p>Founder-approved vision v1 · {vision?.body||'Exact vision version unavailable.'}</p>
 {history&&current&&actorId===project.owner_id&&!edit&&<button className="workspace-button" onClick={()=>setEdit(structuredClone(latest||initialStudy))}>{latest?'Revise mood board':'Compose mood board'}</button>}
 {history&&current&&actorId===project.owner_id&&latest&&!edit&&<>
 <ProjectSharedAiAction key={latest.id} scope={scope} actorId={actorId} signal={signal} initialPrompt={moodStudyPrompt(latest)} requestKey={'mood-study-'+latest.id} requestLabel="Ask for an AI palette and material proposal for this exact draft." onAnswer={async answer=>{setRefresh(n=>n+1);if(!aiStudy(answer,project,latest))setError('The response did not match this board version and palette format. The original reply is available in chat.')}}/>
 {candidate&&<button className="workspace-button" onClick={()=>setEdit(structuredClone(candidate))}>Review AI visual revision</button>}</>}
 {edit&&<form onSubmit={save}><label>Board title<input required maxLength={100} value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})}/></label><label>Creative direction<textarea required maxLength={600} value={edit.direction} onChange={e=>setEdit({...edit,direction:e.target.value})}/></label>{edit.panels.map((caption,i)=><div key={i}><label>Panel {i+1}<input required maxLength={100} value={caption} onChange={e=>setEdit({...edit,panels:edit.panels.map((v,j)=>j===i?e.target.value:v)})}/></label><label>Color {i+1}<input type="text" required pattern="#[0-9a-fA-F]{6}" maxLength={7} placeholder="#RRGGBB" value={edit.colors[i]} onChange={e=>setEdit({...edit,colors:edit.colors.map((v,j)=>j===i?e.target.value:v)})}/></label></div>)}<Preview study={{...edit,version:(latest?.version||0)+1}}/><button className="workspace-button">Save draft for review</button></form>}</>}
 {!editor&&<Link to={`/sphere/workspace/projects/${project.id}?tab=project-chat&channel=branding&cardKind=engagement_work_item&cardId=${moodCard}`}>Open mood board in Branding chat</Link>}
 </section>
}
