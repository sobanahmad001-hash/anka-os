export const departments = {
  branding: {name:'Branding & Design', id:'design', stages:[
    ['Brand foundation','brand_statement'], ['Mood board','mood_board'], ['Logo suite','logo_suite'],
    ['Colors & typography','color_type'], ['Photography & imagery','brand_imagery'],
    ['Icons & graphics','brand_graphics'], ['Brand guidelines','visual_identity_guide']
  ]},
  website: {name:'Website', id:'development', stages:[
    ['Site structure','structure'], ['Keyword research','keywords'], ['Page design','designs'],
    ['Website development','pages'], ['On-page and technical SEO','seo'], ['Publishing and indexation','publish']
  ]},
  marketing: {name:'Marketing', id:'marketing', stages:[
    ['Marketing strategy','overview'], ['Content calendar','calendar'], ['Social media calendar','calendar'],
    ['Email marketing','calendar'], ['Paid campaigns','campaigns']
  ]}
}

export function departmentCards(track,rows,services=[]){
  const dept=departments[track]
  const active=services.some(s=>s.status==='active'&&s.service_catalog?.is_active!==false&&
    (s.service_catalog?.department_id===dept.id||track==='website'&&['web','website'].includes(s.service_catalog?.department_id)))
  const records=[...new Map(rows.filter(r=>r.evidencePhase?r.evidencePhase.startsWith(track+'.'):r.group===dept.name).map(r=>[r.key,r])).values()]
  const starters=dept.stages.filter(([title,kind])=>!records.some(r=>!r.page&&(
    r.brandKind===kind||r.title.trim().toLowerCase()===title.toLowerCase()||
    (kind==='brand_statement'&&r.evidencePhase==='branding.positioning')||
    (kind==='visual_identity_guide'&&r.title==='Visual identity guide')
  )))
  return {records,starters,active}
}

export function cardDestination(projectId,key,workshop=false){
  const [kind,id]=key.split(':')
  const query=workshop?{tab:'project-chat',cardKind:kind,cardId:id}:
    {tab:'work',workView:'pipeline',pipelineCard:key,...(kind==='page'?{websiteView:'pages',pageArea:'content'}:{})}
  return '/sphere/workspace/projects/'+projectId+'?'+new URLSearchParams(query)
}
