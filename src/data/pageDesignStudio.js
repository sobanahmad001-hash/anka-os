import {updateWebsiteDesignSection} from '../../supabase/functions/_shared/websiteDesignVersions.js'

export function sectionAlternative(proposal,key,style) {
 const plan=proposal.layout.sections.find(s=>s.source_key===key)
 if(!plan)throw Error('Select an existing section')
 const centered=style==='centered'
 if(!['centered','editorial','contrast'].includes(style))throw Error('Unknown alternative')
 return {surface:style==='contrast'?'ink':plan.surface,
  desktop:{...plan.desktop,alignment:centered?'center':'left'},
  mobile:{...plan.mobile,alignment:centered?'center':'left'},
  effects:{sticky:false,hover:'none',reveal:false,...plan.effects,hero:centered?'centered':'split'}}
}
export function previewAlternative(proposal,key,style){return updateWebsiteDesignSection(proposal,key,sectionAlternative(proposal,key,style))}
export function pageDesignBrief(proposal,page){
 const brief=proposal.brief||{}
 const values=[['Audience',brief.audience],['Goal',brief.objective],['Conversion',brief.conversion_goal],['Primary CTA',proposal.content.sections.find(s=>s.action?.label)?.action?.label],['Keywords',(page.targets||[]).map(t=>t.query).filter(Boolean).join(', ')]]
 return {values,gaps:[...values.filter(([,value])=>!value).map(([label])=>label+' not recorded'),...(brief.evidence_gaps||[])]}
}

export function proposeChildPages(text,pages,selectedParent){
 const request=text.trim()
 const named=request.match(/\bunder\s+([^:;\n]+?)(?=\s*[:;]|$)/i)?.[1]?.trim()
 const matches=named?pages.filter(p=>[p.title,p.path].some(v=>v?.toLowerCase()===named.toLowerCase())||p.title?.toLowerCase().startsWith(named.toLowerCase()+' ')):[]
 const parent=named?(matches.length===1?matches[0]:null):pages.find(p=>p.id===selectedParent)
 if(!parent)throw Error('Choose one existing parent or name it exactly after “under”.')
 const namedChildren=request.split(/[:;\n]/).slice(1).join(',').split(/,|\s+and\s+/i).map(s=>s.trim()).filter(Boolean)
 const countText=request.match(/\b(\d+|one|two|three|four|five)\s+(?:child(?:ren)?|pages?)\b/i)?.[1]?.toLowerCase()
 const count=Number(countText)||({one:1,two:2,three:3,four:4,five:5}[countText])||namedChildren.length
 if(!count||count>5)throw Error('Request one to five child pages, with optional titles after a colon.')
 if(namedChildren.length&&namedChildren.length!==count)throw Error('The requested count and supplied child titles differ.')
 const defaults=['Overview','Process','Frequently asked questions','Resources','Next steps']
 const children=(namedChildren.length?namedChildren:defaults.slice(0,count)).map(title=>{
  const slug=title.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
  if(!slug||slug.length>100)throw Error('Supply a short title with a usable URL slug.')
  const path=parent.path.replace(/\/$/,'')+'/'+slug
  return {title,slug,path,conflict:pages.some(p=>p.path.replace(/\/$/,'').toLowerCase()===path.toLowerCase())}
 })
 if(new Set(children.map(c=>c.path)).size!==children.length)throw Error('Child slugs must be unique.')
 return {parent,children,generatedTitles:!namedChildren.length}
}
