import {useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {directionWorksheet} from '../data/brandDirections.js'

export function Palette({text}){
 const colors=text?.match(/#[\da-f]{6}\b/gi)||[]
 return colors.length>0&&<div aria-label="Palette preview" style={{display:'flex',gap:4}}>{colors.map((c,i)=><span key={i} title={c} style={{background:c,height:32,flex:1,border:'1px solid #888'}}/>)}</div>
}

export function DirectionPreview({title,colors,type}){
 if(colors.length!==3||!colors.every(c=>/^#[\da-f]{6}$/i.test(c)))return null
 const rgb=colors[0].slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
 const ink=(rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722)>0.179?'#111':'#fff'
 return <figure className="brand-direction-preview" style={{backgroundColor:colors[0],color:ink,borderColor:colors[1]}}>
  <strong style={{fontFamily:/sans|grotesk/i.test(type)?'system-ui, sans-serif':'Georgia, serif'}}>{title}</strong>
  <span aria-hidden="true" style={{backgroundColor:colors[2],borderColor:colors[1]}}/>
 </figure>
}

export default function BrandDirections({directions,scope,selectedId,replyId}){
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const lock=useRef(false)
 async function choose(d){
  if(lock.current)return
  lock.current=true;setBusy(true)
  try{
   let query=supabase.from('brand_deliverable_cards').select('work_item_id').eq('organization_id',scope.organizationId).eq('project_id',scope.projectId).eq('brand_kind','mood_board')
   const cards=await query
   if(cards.error)throw cards.error
   const card=cards.data.find(c=>c.work_item_id===selectedId)||(cards.data.length===1?cards.data[0]:null)
   if(!card)throw Error('Open or create the intended Mood board card in Branding, then return to chat.')
   const project={p_org:scope.organizationId,p_project:scope.projectId}
   const binding={...project,p_card_kind:'engagement_work_item',p_card_id:card.work_item_id}
   const title='Mood board worksheet', body=JSON.stringify(directionWorksheet(d))
   const list=await supabase.rpc('list_work_card_assets',{...binding,p_search:'',p_offset:0})
   if(list.error)throw list.error
   const versions=list.data.attached.filter(a=>a.kind==='content'&&a.label.startsWith(title+' · draft v')).sort((a,b)=>Number(b.label.split(' · draft v').pop())-Number(a.label.split(' · draft v').pop()))
   const previous=versions[0]?.id||null
   const reopen=async id=>{const r=await supabase.rpc('work_content_version',{...project,p_id:id});if(r.error)throw r.error;return r.data?.body}
   if(previous&&await reopen(previous)===body){setStatus('This direction is already on the Mood board card.');return}
   const key=['anka:direction',scope.organizationId,scope.projectId,card.work_item_id,replyId,d.title,previous].join(':')
   const id=sessionStorage.getItem(key)||crypto.randomUUID()
   sessionStorage.setItem(key,id)
   const saved=await supabase.rpc('save_hybrid_work_draft',{...binding,p_title:title,p_previous:previous,p_request:id,p_body:body})
   if(saved.error)throw saved.error
   if(saved.data?.card_id!==card.work_item_id||saved.data?.version_id!==id||await reopen(id)!==body)throw Error('Could not verify the saved direction. Retry this choice.')
   setStatus('Saved and reopened on the Mood board card.')
  }catch(e){setStatus(e.message)}finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Mood board directions">{directions.map(d=><article key={d.title}><DirectionPreview title={d.title} colors={d.palette} type={d.typography}/><Palette text={d.palette.join(' ')}/><p>{d.direction}</p><p>{d.images}</p><p>{d.typography} {d.logo}</p><p>{d.example}</p><button disabled={busy} onClick={()=>choose(d)}>Use {d.title}</button></article>)}<p role="status">{status}</p></section>
}
