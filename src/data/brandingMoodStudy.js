export const pilotProject = 'a4556902-376b-4c5f-b1ca-f1b5a9fadb90'
export const moodCard = '797f0863-82fb-43e9-b01a-6dd9113d054f'
export const foundationCard = '6f3ec770-30c1-4d9b-a991-cf8b7f4d3517'
export const approvedPositioning = 'Raahbaan Estates is a private property advisory in Pakistan. We help buyers, sellers, and investors make informed decisions about premium residential property through local market knowledge, discreet representation, and advice tailored to their goals.'
export const visionId = '4594079a-82d6-4a23-8b83-26e9a8e338cd'
export const approvedVision = 'To make premium residential property decisions in Pakistan clearer and more confident through trusted local knowledge and discreet representation'
const prefix = 'Raahbaan mood board proposal\n'
export const initialStudy = {
  title: 'The private threshold',
  panels: ['Limestone entrance court', 'Filtered light through a timber screen', 'A quiet room for consultation'],
  colors: ['#E8DBC6','#8C6149','#35433A'],
  direction: 'Translate discreet representation into a sequence from street to courtyard to private conversation.',
}
export function encodeStudy(study, parent, version) {
  return prefix + JSON.stringify({card:moodCard, foundation:foundationCard, positioning:approvedPositioning,
    ...(study.aiSource?{aiSource:study.aiSource}:{}), vision:visionId, version, parent, title:study.title.trim(), panels:study.panels.map(x=>x.trim()), colors:study.colors, direction:study.direction.trim()})
}
export function readStudy(row, project) {
  if(project.id!==pilotProject || row.project_id!==project.id || row.organization_id!==project.organization_id ||
    row.channel!=='branding' || row.author_id!==project.owner_id || row.role!=='user' || !row.body?.startsWith(prefix)) return null
  try {
    const s=JSON.parse(row.body.slice(prefix.length))
    const words=(v,max)=>typeof v==='string' && v.trim().length>0 && v.length<=max
    if(s.card!==moodCard || s.foundation!==foundationCard || s.positioning!==approvedPositioning || s.vision!==visionId ||
       !Number.isSafeInteger(s.version)||s.version<1 || (s.version===1?s.parent!==null:!words(s.parent,64)) ||
       !words(s.title,100)||!words(s.direction,600)||!Array.isArray(s.panels)||s.panels.length!==3||!s.panels.every(x=>words(x,100))||
       !Array.isArray(s.colors)||s.colors.length!==3||!s.colors.every(x=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x))) return null
    return {...s,id:row.id}
  } catch { return null }
}

export function moodStudyPrompt(parent) {
  return [
    'Propose a distinct visual revision for the Raahbaan Mood board. Reply only with JSON.',
    'Founder-approved vision: '+approvedVision+'. Positioning: '+approvedPositioning,
    'Return type "mood_board", card "'+moodCard+'", vision "'+visionId+'", parent "'+parent.id+'", title (100 chars max), direction (600 max), panels (three short caption strings, each 100 max), colors (three distinct #RRGGBB strings).',
    'Current draft: '+parent.title+'. Current palette: '+parent.colors.join(', ')+'. Choose a different palette and concrete local material studies. The owner reviews before saving.'
  ].join('\n')
}

export function aiStudy(answer,project,parent) {
  if(!parent || answer.role!=='assistant'||answer.channel!=='branding'||answer.project_id!==project.id||
    answer.organization_id!==project.organization_id||answer.author_id!==project.owner_id||
    answer.evidence?.action!=='ai_reply'||!answer.evidence.ai_run_id||!answer.evidence.request_id)return null
  try {
    const data=JSON.parse(answer.body.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))
    if(data.type!=='mood_board'||data.card!==moodCard||data.parent!==parent.id||data.vision!==visionId||
      !Array.isArray(data.colors)||new Set(data.colors.map(c=>c.toLowerCase())).size!==3||
      data.colors.every((c,i)=>c.toLowerCase()===parent.colors[i].toLowerCase()))return null
    const aiSource={reply:answer.id,run:answer.evidence.ai_run_id,request:answer.evidence.request_id}
    return readStudy({...answer,role:'user',body:encodeStudy({...data,aiSource},parent.id,parent.version+1)},project)
  }catch{return null}
}
