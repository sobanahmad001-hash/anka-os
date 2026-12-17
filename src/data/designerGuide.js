import {figmaSource} from './creativePreview.js'
import {steps} from './sphereProduction.js'

const guidance=[
 'The project manager saves the goals and discovery answers.',
 'The manager confirms services, assignments and deadlines.',
 'Check the chosen positioning and creative direction before preparing the identity.',
 'Review logo variants, colours, type and usage rules in the approved brand frames.',
 'The team confirms the sitemap and search intent. Use the approved copy for each page.',
 'Design the homepage and reference layouts first. Reuse approved components on other pages.',
 'Managers check page batches against current designs, responsive layouts and SEO.',
 'An authorized publisher handles release. Report any visual differences to the team.'
]

export function designProject(project){
 const p=project.design_progress
 const active=project.intake==='active'
 const website=p?.website??project.designs.some(x=>x.source_kind==='page')
 const last=website?7:3
 const list=['Discovery',...Array.from({length:last},(_,i)=>'M'+(i+1)+' · '+steps[i+1])]
 const approved=p?.approved??(active?1:0)
 const known=!!p||!active
 return list.map((label,i)=>({label,detail:guidance[i],
  status:i===0?project.intake==='discovery'?'Next':'Complete':
   i<=approved?'Complete':!known?'Unconfirmed':i===approved+1&&project.intake!=='discovery'?'Next':'Waiting'}))
}

export function designJourney(row,evidence){
 const c=row.card,page=row.kind==='page',closed=row.done||c.approved&&!row.dependency&&!c.changes
 const current=evidence?.project===row.project.project_id&&evidence?.kind===c.kind&&evidence?.id===c.id&&
  evidence.copy===c.copy_number&&evidence.design===c.design_number?evidence:null
 const waiting=row.dependency?.title||current?.blocked&&'Waiting for an approved brief'
 const stale=current?.stale
 const feedback=c.changes||row.changesDue
 const sent=!stale&&!feedback&&['ready_for_internal_review','ready_for_client_review','client_reviewing','client_approved','delivered_published'].includes(c.design_status)
 const saved=!!c.design_number&&!stale
 const linked=current?current.linked:saved&&sent
 const instructions=page?'Compare the desktop and mobile frames. Check copy, components, CTA, crops and spacing.':'Check dimensions, usage rights, typography and the final export against the brief.'
 const stages=[
  ['Brief & prerequisites',!waiting&&!stale,'Brief',waiting||'Review approved wording, creative direction and the latest instructions.'],
  [page?'Desktop & mobile frames':'Artwork & source',linked,'Work',page?'Link both frames from Figma. Use Media to plan or generate assets.':'Attach the artwork or its Figma source. Check formats for every placement.'],
  ['Save design version',saved&&!current?.dirty,'Work','Check the preview and save the current design with a note about your changes.'],
  ['Submit for review',sent,'Submit',instructions+' Choose an eligible reviewer and confirm submission.'],
  ['Manager decision',false,'Feedback','Wait for a decision. Check feedback before revising the saved version.']
 ]
 const cancelled=c.status==='cancelled'
 let found=false
 const items=stages.map(([label,done,area,detail])=>{
   const complete=!cancelled&&(closed||done&&!waiting&&!stale)
   const next=!found&&!complete&&!cancelled
   if(next)found=true
   return {label,area,detail,status:cancelled?'Cancelled':complete?'Complete':next?'Next':'Waiting'}
 })
 const next=items.find(x=>x.status==='Next')
 let action=next?.label||row.status,reason=next?.detail||'Check the final version in your assignment.',area=next?.area||'Work',owner='You'
 if(cancelled||closed){action=cancelled?'Cancelled':'Design complete';owner='Team';area='Brief'}
 else if(waiting){action='Waiting for '+(row.dependency?.owner||'the team');reason=waiting;owner=row.dependency?.owner||'Team';area='Brief'}
 else if(stale){action='Updated copy';reason='Compare the new copy with the existing design. Save a new version before submitting.';area='Work'}
 else if(sent){action='Awaiting review';reason='Your design is with the reviewer. Check feedback or continue another assignment.';owner='Reviewer';area='Feedback'}
 else if(current?.dirty){action='Unsaved design changes';reason='Review the edits and save a new version before submitting.';area='Work'}
 else if(feedback){action='Changes requested';reason='Read the reviewer’s feedback, revise the design and save a new version.';area='Work'}
 else if(current?.missingReviewer){action='Reviewer needed';reason='Ask the project manager to assign an eligible reviewer.';area='Feedback';owner='Manager'}
 else if(!c.design_number&&!current?.linked){action='Start with the brief';reason=instructions;area='Brief'}
 else if(area==='Submit'&&current&&!current.canSubmit){action='Check saved version';reason='Verify ownership, attachments and the saved copy version before submitting.';area='Work'}
 return {items,action,area,owner,reason,waiting,stale,sent,closed,instructions}
}

export function designStatus(project,rows,active,evidence){
 const stages=designProject(project)
 const next=stages.find(x=>x.status==='Next')
 const counts={ready:rows.filter(r=>r.actionable).length,waiting:rows.filter(r=>r.dependency&&!r.done).length}
 const context=active?designJourney(active,evidence):null
 const summary=['Designer · Project Work',next?.label||'Check current assignments',
  counts.ready+' actionable, '+counts.waiting+' blocked',
  context&&[context.action,context.reason,'Next owner · '+context.owner].join('. '),
  'Use only assigned work. Manager decisions and publication are separate.'].filter(Boolean).join('. ')
 return {stages,next,counts,context,summary}
}

const normal=s=>s.toLowerCase().replace(/[^\p{N}\p{L}]+/gu,' ').trim()
function requested(rows,q){
 const words=' '+normal(q)+' '
 const matches=rows.filter(r=>{
  const title=normal(r.card.title.replace(/^design\s*·\s*/i,'').split('|')[0])
  return !!title&&words.includes(' '+title+' ')
 })
 return matches.length===1?matches[0]:null
}
function link(text){
 const url=figmaSource(text)?.original
 if(!url||url.length>2000||!/^\/(design|file)\/[\w-]+/.test(new URL(url).pathname))return null
 return url
}

// Local suggestions may populate a draft only after the designer checks it.
export function designIntent(input,rows,active){
 const q=input.trim()
 if(!q||/\b(?:never|undo|delete|cancel|don['’]t|do not|publish|approve|reassign)\b/i.test(q))return null
 const matched=requested(rows,q)
 const row=matched||active
 const key=row?.key
 if(/^(?:please\s+)?(?:attach|link|use|add)\b/i.test(q)&&/https:\/\//i.test(q)){
  if(!active||matched&&matched!==active||active.dependency||active.done)return {area:'Progress',key}
  const urls=q.match(/https:\/\/\S+/gi)||[]
  if(urls.length===1&&active.kind!=='page'&&link(urls[0]))return {area:'Work',key,patch:{figma:link(urls[0])}}
  const desktop=link(q.match(/\bdesktop\s*:?\s*(https:\/\/\S+)/i)?.[1])
  const mobile=link(q.match(/\bmobile\s*:?\s*(https:\/\/\S+)/i)?.[1])
  if(active.kind==='page'&&urls.length===2&&desktop&&mobile){
   const frame=u=>new URL(u).searchParams.get('node-id')?.replace('-',':')
   if([desktop,mobile].every(u=>/^\d+:\d+$/.test(frame(u)))&&frame(desktop)!==frame(mobile)&&
     new URL(desktop).pathname.split('/')[2]===new URL(mobile).pathname.split('/')[2])
      return {area:'Work',key,patch:{desktop,mobile}}
  }
  return {area:'Work',key}
 }
 if(/\b(?:why|what(?:'s|’s| is)? next|next step|what (?:can|should|do) i|stuck|block(?:ed|ing|ers?)|waiting|pipeline|progress|where are we|due|status|ready to work)\b/i.test(q))return {area:'Progress',key}
 if(/^(?:(?:please|can you|could you|let['’]s|i want to)\s+)*(?:open|show|view|check|review|take me to|go to|start|submit|send for review|revise|continue|prepare for review)\b/i.test(q)){
  const area=/\b(?:feedback|discussion|comments|changes requested)\b/i.test(q)?'Feedback':
   /\b(?:brief|copy|guidelines|brand|instructions)\b/i.test(q)?'Brief':
   /\b(?:media|video|images?|reels?|assets?)\b/i.test(q)?'Media':
   /\b(?:submit|submission|send for review|prepare for review)\b/i.test(q)?'Submit':
   /\b(?:figma|frames?|revision|revise|design|editor|preview)\b/i.test(q)?'Work':matched?'Brief':null
  if(area)return {area,key}
 }
 return null
}
