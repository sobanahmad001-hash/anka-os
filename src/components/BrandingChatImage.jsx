import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import MoodboardImageWorkspace from './MoodboardImageWorkspace.jsx'

export default function BrandingChatImage({workspace,actorId,reply}) {
  const {project,engagement}=workspace
  const [cards,setCards]=useState([]),[target,setTarget]=useState(''),[error,setError]=useState('')
  const kind=reply.kind==='logo_suite'?'logo_suite':'mood_board'
  const label=kind==='logo_suite'?'Logo suite':'Mood board'
  useEffect(()=>{
    let active=true
    setCards([]);setTarget('');setError('')
    supabase.from('brand_deliverable_cards').select('work_item_id,engagement_service_id,brand_kind')
      .eq('organization_id',project.organization_id).eq('project_id',project.id).eq('brand_kind',kind)
      .then(({data,error})=>{
        if(!active)return
        if(error)setError(error.message)
        else if(!data.length)setError('Create a '+label+' card under Branding & Design first.')
        else{setCards(data);if(data.length===1)setTarget(data[0].work_item_id)}
      })
    return ()=>{active=false}
  },[project.id,project.organization_id,kind,label])
  if(!engagement || engagement.project_id!==project.id)return <p role="status">Connect this project to its engagement to create images.</p>
  const card=cards.find(row=>row.work_item_id===target)
  return <>{cards.length>1&&<label>Destination card <select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose a card</option>{cards.map(row=><option value={row.work_item_id} key={row.work_item_id}>{workspace.engagementWorkItems?.find(item=>item.id===row.work_item_id)?.title||label+' '+row.work_item_id}</option>)}</select></label>}
    {card?<MoodboardImageWorkspace key={card.work_item_id} project={project} engagement={engagement} actorId={actorId} card={card} cards={workspace.engagementWorkItems} chatSource={reply}/>:<p role="status">{error||(!cards.length?'Opening '+label+'…':'Choose where to save the image.')}</p>}</>
}
