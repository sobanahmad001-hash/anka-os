const clean=(s,max=200)=>typeof s==='string'?s.replace(/https?:\/\/\S+|\S+@\S+\.\S+/gi,'').replace(/[*_#]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max).replace(/[\ud800-\udbff]$/,''):''
const sectionName=s=>clean(s,90)
const scene=(section,body)=>({section,body,kind:/\b(video|reel|motion|clip)\b/i.test(section)?'video':'image'})
export function planVisuals({page,brief,card}){
  const lines=[brief?.approved?brief.copy:'',page?.brief,brief?.approved?brief.detail?.instructions:'']
    .filter(x=>typeof x==='string').join('\n').split(/\n+/).map(x=>x.trim()).filter(Boolean)
  const title=clean(page?.title||card?.title,95)
  const sections=[]
  for(let i=0;i<lines.length&&sections.length<12;i++){
    const match=lines[i].match(/^(?:#{1,5}\s+|\*{2}|(?:section\s+)?\d+[.):\-]\s*|(?:h[1-4]|section(?:\s+\d+)?)\s*[:–-]\s*)(.+)|^(.{3,62}):(?:\s+(.*))?$/i)
    if(!match)continue
    const label=sectionName(match[1]||match[2])
    if(!label||/^(faq|frequently asked|privacy|legal|footer|seo|meta |keywords|navigation|alt text|header|cta button)/i.test(label))continue
    if(!sections.some(row=>row.section.toLowerCase()===label.toLowerCase())){
      const next=lines[i+1]||''
      const body=clean(match[3]||(!/^(?:#|\*\*|h[1-4]:)/i.test(next)?next:''),200)
      sections.push(scene(label,body))
    }
  }
  if(!page&&!sections.length)return [scene('Campaign image',title),scene('Social video',title)]
  if(!sections.length){
    const paragraphs=lines.map(x=>clean(x)).filter(x=>x.length>24)
    return [scene('Hero',paragraphs[0]||title),scene('Service detail',paragraphs[1]||title),
      scene('Closing image',paragraphs.at(-1)||title)]
  }
  if(!/hero|banner|intro/i.test(sections[0].section))sections.unshift(scene('Hero',title))
  return sections.slice(0,12)
}

export const visualRequest='Plan visuals for this assignment from approved copy, project guidance and the brief. Cover only sections that benefit from media. Keep lighting, location, palette and subject treatment coherent. Return ONLY JSON {"visuals":[{"section":"Hero","kind":"image","aspect":"16:9","body":"one concrete scene with subject, action, setting and framing"}]}. Up to 12 sections. Use image or video (5 seconds). Use 16:9 or 9:16, also 1:1 for images. Keep section names under 90 characters and each body under 400. No invented facts, text overlays, URLs or private details.'
export function parseVisuals(text){
  if(typeof text!=='string'||text.length>30000)return null
  let rows
  try{rows=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'')).visuals}catch{return null}
  if(!Array.isArray(rows)||!rows.length||rows.length>12)return null
  const plan=[]
  for(const item of rows){
    const section=sectionName(item?.section),body=clean(item?.body,400)
    if(!section||!body||!['image','video'].includes(item.kind)||
      !['16:9','9:16',...(item.kind==='image'?['1:1']:[])].includes(item.aspect)||
      plan.some(r=>r.section.toLowerCase()===section.toLowerCase()))return null
    plan.push({section,body,kind:item.kind,aspect:item.aspect})
  }
  return plan
}

export function visualPrompt({page,brand,card,brief,entry,kind,aspect,direction}){
  const scene=clean(entry.body,400)
  const purpose=/hero|banner|intro/i.test(entry.section)?'Establish the setting in a wide environmental view.':
    /process|step|how|service|detail/i.test(entry.section)?'Show one specific step in progress, framed close enough to see the detail.':
    /team|about|people/i.test(entry.section)?'Show a candid interaction at work in the same location.':
    /closing|result|contact|cta/i.test(entry.section)?'Show the finished result with calm negative space for the page call to action.':
    'Use a distinct viewpoint that illustrates this section.'
  const format=aspect==='9:16'?'Portrait framing, subject near the centre, clear top and bottom margins.':
    aspect==='1:1'?'Square composition, keep the subject inside the central safe area.':
    'Landscape framing, leave space on the left for copy and keep the subject clear of crop edges.'
  return [
    (kind==='video'?'Five-second continuous shot with one subtle camera movement':'Editorial photograph')+' · '+aspect,
    [clean(page?.title||card?.title,120),sectionName(entry.section)].filter(Boolean).join(' / '),
    scene,purpose,format,
    clean(direction,260)||'Use consistent natural light, restrained colour grading and realistic materials across this series.',
    brand?.guide&&'Brand guidance — '+clean(brand.guide,440),
    brief?.approved&&brief.detail?.instructions&&'Art direction — '+clean(brief.detail.instructions,210),
    'Keep recurring people, setting and palette consistent with any supplied reference. No overlaid text, invented badges, watermarks or logos.'
  ].filter(Boolean).join('\n').slice(0,2000).replace(/[\ud800-\udbff]$/,'')
}

export function matchesPlacement(label,card){
  return !!label&&!!card&&label.card===card.id&&label.kind===card.kind
}
export function groupJobs(jobs,placements,card,filter,search){
  const groups=new Map(), term=search.trim().toLowerCase()
  for(const job of jobs){
    const label=placements[job.id]
    if(filter==='current'&&!matchesPlacement(label,card))continue
    if(filter==='loose'&&label)continue
    if(term&&![label?.title,label?.section,job.prompt,job.kind].some(s=>s?.toLowerCase().includes(term)))continue
    const key=label?JSON.stringify([label.kind,label.card,label.section]):'loose'
    if(!groups.has(key))groups.set(key,{key,label,jobs:[]})
    groups.get(key).jobs.push(job)
  }
  return [...groups.values()]
}
export async function mediaIndex(client,project){
  const {data,error}=await client.rpc('workshop_visuals',{p_project:project})
  if(error||!data?.placements||!Array.isArray(data.approved))throw Error('Media labels and approved website files are unavailable. Refresh media to retry.')
  return data
}
export async function labelMedia(client,project,card,section,ids){
  const {data,error}=await client.rpc('workshop_visuals',{p_project:project,p_action:'place',
    p_input:{card:card.id,kind:card.kind,section:section.trim(),...ids}})
  if(error||!data?.saved)throw Error('Could not save the section. Refresh the assignment and try again.')
}
export async function approvedFile(client,project,row,signal){
  const get=async()=>{
    const index=await mediaIndex(client,project)
    signal.throwIfAborted()
    const found=index.approved.find(a=>a.id===row.id&&a.version===row.version&&a.path===row.path&&a.digest===row.digest&&a.type===row.type)
    if(!found||!found.path.startsWith(project+'/'))throw Error('This website file needs a fresh approval.')
  }
  await get()
  const {data,error}=await client.storage.from('work-card-files').download(row.path)
  if(error||!data||data.size>50*1024*1024||!data.size)throw Error('Could not open this approved file.')
  const hash=await crypto.subtle.digest('SHA-256',await data.arrayBuffer())
  if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==row.digest)throw Error('Website file changed. Request a new review.')
  await get()
  return new File([data],row.name,{type:row.type})
}
