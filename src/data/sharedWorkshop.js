export const workshopStandards='Project Work holds assignments and decisions. Use the latest approved brief and both current Figma frames. Team comments are suggestions. Publication needs separate authorization.'
// Commands only come from the signed-in person's composer. The destinations
// own validation, permissions, exact-version checks and the final interaction.
const commands=[
 ['Library',/^(?:the )?(?:project )?(?:assets|files|library) (?:on|in) (.{1,120})$/i],
 ['Library',/^(?:the |project |my )?(?:library|assets?|files?|documents?|images?|videos?|brand guidelines)(?: for (.{1,120}))?$/i],
 ['Inbox',/^(?:my )?(?:inbox|mentions|notifications|unread messages)$/i],
 ['Projects',/^(?:all )?(?:project work|projects|team work|deliverables)(?: for (.{1,120}))?$/i],
 ['My Work',/^(?:my work|my assignments|my tasks|priorities|my day)$/i],
 ['Discussion',/^(?:team discussion|discussion|comments?|feedback|reply|mention someone)$/i],
 ['Activity',/^(?:history|version history|activity|decisions|changes)$/i],
 ['Brief',/^(?:(?:the|my|project) )?(?:brief|references|figma frames|frames|guidelines)$/i],
 ['Calendar',/^(?:the )?(?:content )?calendar$/i],
 ['WordPress',/^(?:prepare |create |build )?(?:a )?(?:private )?(?:wordpress|staging)(?: draft)?$/i],
 ['Save',/^save (?:my |the )?(?:draft|copy|work)$/i],
 ['Changes',/^(?:request changes|return for revision|request revisions)$/i],
 ['Submit',/^(?:submit(?: (?:copy|design|for review))?|send for review)$/i],
 ['Approve',/^(?:approve(?: (?:this |the )?(?:copy|design|version))?|review submission)$/i],
 ['SEO',/^(?:seo|keywords|metadata|search intent|seo fields)$/i],
 ['Preview',/^(?:preview|mobile preview|desktop preview|preview page|page preview)$/i],
 ['Work',/^(?:editor|copy|edit copy|edit draft|edit design|my design)$/i],
 ['Media',/^(?:media|generate images?|generate videos?|image generator|visual studio)$/i],
 ['Assign',/^(?:assign|assign work|assign writer|assign designer|assignment)$/i],
 ['Create',/^(?:new|create|add) (?:a )?(?:post|activity|deliverable|task|work item)$/i],
]
export function workshopCommand(input){
 if(!input||/[\r\n]/.test(input)||input.length>180)return null
 const value=input.trim().replace(/^(?:can you |could you )?(?:please )?/i,'').replace(/^(?:please )?(?:show(?: me)?|find|open|go to|view|browse|get) /i,'').replace(/[.!?]$/,'')
 for(const [action,pattern] of commands){
  const match=value.match(pattern)
  if(match)return {action,query:match[1]||''}
 }
 return null
}
export function groupHolds(rows){
 const groups=new Map()
 for(const row of rows){
  const title=row.dependency?.title
  if(!title||row.done||row.legacy||row.inventory)continue
  const key=[row.project.project_id,title.match(/^M\d+\b/i)?.[0]||row.card?.depends_id||title].join('/')
  if(!groups.has(key))groups.set(key,{key,title,rows:[]})
  groups.get(key).rows.push(row)
 }
 return [...groups.values()]
}
export function matchSource(rows,id,item){
 return rows.find(r=>r.project.project_id===id&&r.kind===item.kind&&r.sourceId===item.id&&!r.legacy&&!r.direct)
}
export function shelfItems(items,view,term,filter){
 const query=term.trim().toLowerCase()
 return items.filter(x=>{
  if(view==='Inbox'&&!x.unread)return false
  if(filter==='Mentions'&&!x.mentions)return false
  if(filter==='Files'&&!x.files?.length&&!x.design?.filename)return false
  if(filter==='Design'&&!x.design&&!x.frames?.desktop)return false
  if(filter==='Website'&&x.kind!=='page')return false
  if(filter==='Content'&&!x.copy)return false
  if(filter==='Campaigns'&&!x.channel)return false
  if(filter==='Brand'&&x.kind!=='guideline_general'&&!/brand|guideline|identity/i.test(x.title))return false
  return !query||[x.title,x.writer,x.designer,x.channel,x.design?.filename,x.copy?.keywords,x.copy?.seo_title,x.excerpt,
    ...x.files?.map(f=>f.name)||[]].some(s=>String(s??'').toLowerCase().includes(query))
 }).sort((a,b)=>view==='Inbox'?b.mentions-a.mentions||b.unread-a.unread:0)
}
export function figmaUrl(link){
 try{
  const url=new URL(link)
  if(url.protocol==='https:'&&['www.figma.com','figma.com'].includes(url.hostname)&&!url.username&&!url.password)return url.href
 }catch{/* No valid preview reference. */}
}
