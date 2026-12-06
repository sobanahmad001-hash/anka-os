import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {moodCard} from '../data/brandingMoodStudy.js'
import MoodboardImageWorkspace from './MoodboardImageWorkspace.jsx'

export default function BrandingChatImage({workspace,actorId,reply}) {
  const {project,engagement}=workspace
  const [card,setCard]=useState(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    supabase.from('brand_deliverable_cards').select('work_item_id,engagement_service_id')
      .eq('organization_id',project.organization_id).eq('project_id',project.id)
      .eq('work_item_id',moodCard).eq('brand_kind','mood_board').maybeSingle()
      .then(({data,error})=>{
        if(!active)return
        if(error||!data)setError('The project Mood board card could not be opened.')
        else setCard(data)
      })
    return ()=>{active=false}
  },[project.id,project.organization_id])
  if(!engagement || engagement.project_id!==project.id)return <p role="status">Connect this project to its engagement to create images.</p>
  if(!card)return <p role="status">{error||'Opening the project Mood board…'}</p>
  return <MoodboardImageWorkspace project={project} engagement={engagement} actorId={actorId} card={card}
    cards={workspace.engagementWorkItems} chatSource={reply}/>
}
