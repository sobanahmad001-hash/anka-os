import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {inks,layouts,logoSvg,logoTitle,svgUrl,validConcept} from '../data/logoSuite.js'

async function currentArtwork(binding){
 const {data,error}=await supabase.rpc('list_work_card_assets',{...binding,p_offset:0,p_search:logoTitle})
 if(error)throw error
 const matches=data.attached.filter(x=>x.kind==='content'&&x.label.startsWith(logoTitle+' · draft v'))
 matches.sort((a,b)=>Number(b.label.split(' · draft v').pop())-Number(a.label.split(' · draft v').pop()))
 if(!matches.length)return null
 const id=matches[0].id
 const read=await supabase.rpc('work_content_version',{p_org:binding.p_org,p_project:binding.p_project,p_id:id})
 if(read.error||read.data?.id!==id)throw Error('Could not reopen the Logo suite artwork.')
 const value=JSON.parse(read.data.body)
 if(!validConcept(value.concept)||typeof value.name!=='string'||!value.name.trim()||value.name.length>80)throw Error('Unrecognized saved artwork.')
 return {id,value}
}
const bind=(project,card)=>({p_org:project.organization_id,p_project:project.id,p_card_kind:'engagement_work_item',p_card_id:card})
function LogoExport({art}){
 const [layout,setLayout]=useState('Horizontal'),[ink,setInk]=useState('Brand color'),[error,setError]=useState('')
 const svg=logoSvg(art.name,art.concept,layout,ink), url=svgUrl(svg)
 const file=[art.name,layout,ink].join('-').replace(/[^\p{L}\p{N}-]/gu,'-')
 async function png(){
  try{
   const image=new Image();image.src=url;await image.decode()
   const canvas=document.createElement('canvas');canvas.width=image.width*2;canvas.height=image.height*2
   canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
   const a=document.createElement('a');a.href=canvas.toDataURL('image/png');a.download=file+'.png';a.click()
  }catch{setError('PNG export failed. Retry or download the SVG.')}
 }
 return <section aria-label="Saved logo artwork"><h3>{art.name}</h3><p>{art.concept.title}</p>
 <label>Layout <select value={layout} onChange={e=>setLayout(e.target.value)}>{layouts.map(x=><option key={x}>{x}</option>)}</select></label>
 <label> Color <select value={ink} onChange={e=>setInk(e.target.value)}>{inks.map(x=><option key={x}>{x}</option>)}</select></label>
 <img className="logo-art-preview" style={{background:ink==='White'?'#252525':'#f4f4f4'}} src={url} alt={art.name+' '+layout+' logo'}/>
 <a download={file+'.svg'} href={url}>Download SVG</a> <button onClick={png}>Download transparent PNG</button>{error&&<p role="alert">{error}</p>}</section>
}
export function SavedLogoSuite({project,cardId}){
 const [art,setArt]=useState(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;currentArtwork(bind(project,cardId)).then(r=>{if(active)setArt(r?.value)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[project.id,project.organization_id,cardId])
 return art?<LogoExport art={art}/>:<p>{error||'Generate logo options in Branding chat, then save your preferred concept here.'}</p>
}
export function LogoChoices({project,concepts,name,replyId}){
 const [cards,setCards]=useState([]),[target,setTarget]=useState(''),[error,setError]=useState(''),[saved,setSaved]=useState(null),[busy,setBusy]=useState(false)
 const flight=useRef(false)
 useEffect(()=>{let active=true;supabase.from('brand_deliverable_cards').select('work_item_id,deliverable_id').eq('organization_id',project.organization_id).eq('project_id',project.id).eq('brand_kind','logo_suite').then(({data,error})=>{
  if(!active)return
  if(error){setError(error.message);return}
  setCards(data);if(data.length===1)setTarget(data[0].work_item_id)
 });return()=>{active=false}},[project.organization_id,project.id])
 async function save(concept){
  if(flight.current||!target)return
  flight.current=true;setBusy(true);setError('')
  try{
   const binding=bind(project,target),prior=await currentArtwork(binding)
   const value={name,concept,replyId},body=JSON.stringify(value)
   if(prior?.value.replyId!==replyId||prior.value.concept.title!==concept.title||prior.value.concept.path!==concept.path){
    const key=['anka:logo',project.id,target,replyId,concept.title,prior?.id||'first'].join(':')
    const id=sessionStorage.getItem(key)||crypto.randomUUID();sessionStorage.setItem(key,id)
    const result=await supabase.rpc('save_hybrid_work_draft',{...binding,p_previous:prior?.id||null,p_request:id,p_title:logoTitle,p_body:body})
    if(result.error)throw result.error
    if(result.data?.version_id!==id||result.data?.card_id!==target)throw Error('Logo save could not be confirmed.')
   }
   const actual=await currentArtwork(binding)
   if(JSON.stringify(actual?.value)!==body)throw Error('The card changed. Reopen it before choosing another concept.')
   setSaved(value)
  }catch(e){setError(e.message)}finally{flight.current=false;setBusy(false)}
 }
 return <section aria-label="Logo concepts"><h3>Logo options for {name}</h3>
 {cards.length>1&&<label>Logo suite card <select value={target} onChange={e=>{setTarget(e.target.value);setSaved(null)}}><option value="">Choose card</option>{cards.map(c=><option key={c.work_item_id} value={c.work_item_id}>{c.work_item_id}</option>)}</select></label>}
 {concepts.map(c=><article key={c.title}><h4>{c.title}</h4><img className="logo-art-preview" src={svgUrl(logoSvg(name,c))} alt={name+' header concept'}/><img width="16" height="16" src={svgUrl(logoSvg(name,c,'Mark'))} alt={c.title+' favicon at actual size'}/><p>{c.reason}</p><button disabled={!target||busy} onClick={()=>save(c)}>Save {c.title} to Logo suite</button></article>)}
 {!cards.length&&<a href={'?tab=branding-work&brandView=logo-suite&workView=pipeline&pipelineService=branding'}>Open Logo suite to create a card</a>}
 {saved&&<><p role="status">Saved and reopened on the Logo suite card.</p><LogoExport art={saved}/></>}{error&&<p role="alert">{error}</p>}</section>
}
