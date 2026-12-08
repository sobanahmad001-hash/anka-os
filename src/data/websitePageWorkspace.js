export const pageAreas = {brand:'Brand context',keywords:'Keywords',content:'Content',design:'Page design',onpage:'On-page SEO',technical:'Technical SEO',wordpress:'WordPress & live verification'}
export function pageWorkspacePath(projectId,pageId,area='content') {
 const params=new URLSearchParams({tab:'work',workView:'pipeline',pipelineService:area==='design'?'branding':'website',websiteView:area==='design'?'designs':'pages',pipelineCard:'page:'+pageId,pageArea:area})
 if(area==='design'){params.set('designBranch','pages');params.set('returnWebsitePage',pageId)}
 return '/sphere/workspace/projects/'+projectId+'?'+params
}
export function keywordMapGroups(pages,tree) {
 const nodes=new Map([...(tree?.groups||[]).map(g=>[g.key,g.label]),...pages.map(p=>[p.id,p.title||p.path])])
 const groups=new Map()
 for(const page of pages){const parent=tree?.placements?.[page.id]||'';const label=parent?(nodes.get(parent)||'Parent unavailable'):'Website root';if(!groups.has(parent))groups.set(parent,{id:parent,label,pages:[]});groups.get(parent).pages.push(page)}
 return [...groups.values()]
}
