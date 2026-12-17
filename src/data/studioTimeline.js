import {aspects,color,isCopy,isSound,validStudio,validEnvelope} from '../../supabase/functions/_shared/reelStudio.js'

export const reelRequest='Create an editable reel for this assignment from its approved brand, copy and my instructions. Return only one JSON object with this exact structure: {"reel":1,"title":"...","duration":30,"aspect":"9:16","accent":"#086357","background":"#14262A","shots":[{"visual":"specific shot direction","caption":"short on-screen line","seconds":5}],"cta":"...","music":"music direction","voice":"short voiceover script"}. Use 1-8 sequential shots lasting 1-10 seconds each, total equal to duration (1-60 seconds). Use 9:16, 16:9 or 1:1. Keep text fields under 200 characters. Leave music, voice or CTA empty if unwanted. Never invent offers. Do not claim to have generated media.'
export function readReelPlan(answer){
 if(typeof answer!=='string'||answer.length>16000)return null
 try{
  const doc=JSON.parse(answer.slice(answer.indexOf('{'),answer.lastIndexOf('}')+1))
  const short=s=>typeof s==='string'&&s.length<=300
  if(doc.reel!==1||!aspects.includes(doc.aspect)||!short(doc.title)||!doc.title.trim()||doc.title.length>180||
    !Array.isArray(doc.shots)||doc.shots.length<1||doc.shots.length>8||
    !doc.shots.every(s=>short(s.visual)&&s.visual.trim()&&short(s.caption)&&Number.isFinite(s.seconds)&&s.seconds>=1&&s.seconds<=10)||
    ![doc.cta,doc.music,doc.voice].every(short))return null
  const total=doc.shots.reduce((n,s)=>n+s.seconds,0)
  if(!Number.isFinite(doc.duration)||Math.abs(doc.duration-total)>.01||total>60)return null
  return {title:doc.title,aspect:doc.aspect,duration:total,shots:doc.shots.map(({visual,seconds,caption})=>({visual,seconds,caption})),cta:doc.cta,music:doc.music,voice:doc.voice,accent:color(doc.accent)?doc.accent:'#116450',background:color(doc.background)?doc.background:'#102329'}
 }catch{return null}
}
export function editRequest(scope){
 let entry
 try{entry=JSON.parse(sessionStorage.getItem('anka.reels.1/'+scope))}catch{ /* no draft */ }
 if(!entry||!validEnvelope(entry.frames)||!entry.token)throw Error('Open Layer studio in this assignment and select a layer first.')
 const doc=entry.frames[0].studio,l=doc.layers[entry.index]
 if(!l)throw Error('Choose a layer to refine.')
 const {ref:_,...fields}=l
 return 'Refine the selected reel layer using my instructions. Reply only as JSON {"edit":1,"token":"'+entry.token+'","index":'+entry.index+',"changes":{}}. Include only changed fields from the following object except kind. Keep the timeline within 0–'+doc.duration+' seconds. Motion choices are none, rise, slide, fade and zoom. Coordinates, volume and opacity are percentages. Current layer (reference only) '+JSON.stringify(fields)
}
export function readEdit(answer){
 try{
  const v=JSON.parse(answer.slice(answer.indexOf('{'),answer.lastIndexOf('}')+1))
  if(v.edit!==1||typeof v.token!=='string'||!Number.isInteger(v.index)||v.index<0||v.index>=24||
    !v.changes||!Object.keys(v.changes).length||!Object.keys(v.changes).every(k=>'from to trim x y size x2 y2 size2 volume opacity animation mask fit text color fill'.split(' ').includes(k)))return null
  return {token:v.token,index:v.index,changes:v.changes}
 }catch{return null}
}
export function applyEdit(doc,token,proposal){
 const {index,changes}=proposal
 if(token!==proposal.token||!doc.layers[index]||!readEdit(JSON.stringify({...proposal,edit:1})))throw Error('This layer changed. Request a fresh edit.')
 const next={...doc,layers:doc.layers.map((l,i)=>i===index?{...l,...changes}:l)}
 const refs=[...new Set(doc.layers.map(l=>l.ref).filter(r=>r&&!r.startsWith('file:')))]
 if(!validStudio(next,refs))throw Error('This edit exceeds layer limits. Adjust the request and retry.')
 return next
}
export const labels={media:'Visual',logo:'Logo',text:'Headline',cta:'CTA',music:'Music',voice:'Voiceover'}
export function layer(kind,to,patch={}){
 const base={kind,from:0,to,trim:0,x:50,y:50,size:100,volume:kind==='music'?20:kind==='media'?0:100,opacity:100,animation:'none',mask:'none',fit:'cover',text:'',ref:'',color:'#ffffff',fill:'none'}
 const presets={logo:{x:82,y:11,size:19,fit:'contain'},text:{y:65,size:7,text:'Your headline',animation:'rise'},cta:{y:82,size:5,text:'Get in touch',fill:'#116450',animation:'fade',from:Math.max(0,to-4)},music:{animation:'fade'}}
 const l={...base,...presets[kind],...patch}
 return {x2:l.x,y2:l.y,size2:l.size,...l}
}
export function fromPlan(plan){
 let clock=0
 const shots=[],headlines=[]
 for(const shot of plan.shots){
  const from=clock
  clock+=shot.seconds
  shots.push(layer('media',clock,{from,text:shot.visual,animation:'zoom'}))
  if(shot.caption)headlines.push(layer('text',clock,{from,text:shot.caption,fill:plan.background}))
 }
 const layers=[...shots,...headlines,layer('logo',clock,{text:'Brand mark'})]
 if(plan.cta)layers.push(layer('cta',clock,{text:plan.cta,fill:plan.accent}))
 if(plan.music)layers.push(layer('music',clock,{text:plan.music}))
 if(plan.voice)layers.push(layer('voice',clock,{text:plan.voice}))
 return {version:1,aspect:plan.aspect,duration:clock,background:plan.background,layers}
}
export function inventory(doc,originals){
 const sources=[]
 for(const ref of new Set(doc.layers.map(l=>l.ref).filter(ref=>ref&&!ref.startsWith('file:')))){
  const o=originals.find(item=>item.id===ref&&!item.local)
  if(!o)throw Error('Reopen the original project assets or replace unavailable layers.')
  sources.push({job_id:o.job_id,output_id:o.id,checksum:o.checksum,aspect:doc.aspect,audio:'silent',fit:'contain',caption:'',duration_ms:1000,start_ms:0})
 }
 const frames=[{studio:doc,sources}]
 if(!validEnvelope(frames))throw Error('Check layer timing, settings and source limits before saving.')
 return frames
}
export const sourceKey=o=>o.local?'file:'+o.checksum:o.id
export function openStudio(frames,originals){
 if(!validEnvelope(frames))throw Error('This timeline cannot be opened. Check the version and its source list.')
 for(const f of frames[0].sources){
  if(!originals.some(o=>!o.local&&o.id===f.output_id&&o.job_id===f.job_id&&o.checksum===f.checksum))throw Error('An original changed or is unavailable in this project.')
 }
 return frames[0].studio
}
export function readyForExport(doc,originals){
 if(!validStudio(doc,inventory(doc,originals)[0].sources.map(f=>f.output_id)))throw Error('Invalid layer settings.')
 if(!doc.layers.some(l=>!isSound(l.kind)))throw Error('Add a visible layer.')
 for(const [i,l] of doc.layers.entries()){
  if(isCopy(l.kind)){if(!l.text.trim())throw Error('Enter text on layer '+(i+1));continue}
  const o=originals.find(row=>sourceKey(row)===l.ref)
  if(!o||isSound(l.kind)!==o.mime_type.startsWith('audio/'))throw Error('Choose a source for layer '+(i+1)+' or remove it before export.')
 }
 return true
}
export function pose(l,t){
 const elapsed=t-l.from,duration=l.to-l.from
 if(elapsed<0||t>=l.to)return null
 const p=elapsed/duration, ease=p*p*(3-2*p)
 const incoming=Math.min(1,elapsed/Math.min(.48,duration*.35)),outgoing=Math.min(1,(l.to-t)/Math.min(.4,duration*.35))
 const fade=l.animation==='fade'?Math.min(incoming,outgoing):['slide','rise'].includes(l.animation)?incoming:1
 return {x:l.x+(l.x2-l.x)*ease-(l.animation==='slide'?(1-incoming)*25:0),
 y:l.y+(l.y2-l.y)*ease+(l.animation==='rise'?(1-incoming)*9:0),
 size:(l.size+(l.size2-l.size)*ease)*(l.animation==='zoom'?1+.12*ease:1),
 alpha:l.opacity/100*fade,volume:l.volume/100*(l.animation==='fade'?fade:1),time:elapsed+l.trim}
}
export function shiftLayer(l,from,duration){
 const span=l.to-l.from
 from=Math.max(0,Math.min(duration-span,from))
 return {...l,from,to:Math.min(duration,from+span)}
}
export function resizeStudio(doc,duration){
 if(!Number.isFinite(duration)||duration<1||duration>60)throw Error('Choose 1–60 seconds.')
 const ratio=duration/doc.duration
 return {...doc,duration,layers:doc.layers.map(l=>({...l,from:Math.min(duration-.1,l.from*ratio),to:Math.min(duration,Math.max(l.from*ratio+.1,l.to*ratio))}))}
}
