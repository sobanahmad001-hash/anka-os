export const MARKETING_CALENDARS = [
  ['all', 'Primary calendar'],
  ['content', 'Blogs & articles'],
  ['social', 'Social media'],
  ['email', 'Email'],
]

export function calendarChannel(value) {
  return MARKETING_CALENDARS.some(([id]) => id === value) ? value : 'all'
}

export const MARKETING_VIEWS=['overview','campaigns','calendar','results']
export function projectMarketingAccess(workspace){
 if(!workspace.engagement?.id)return {ready:false,message:'Set up a project engagement before planning Marketing work.'}
 const services=(workspace.services||[]).filter(s=>s.service_catalog?.department_id==='marketing'&&s.service_catalog?.is_active!==false)
 if(!services.some(s=>s.status==='active'))return {ready:false,message:services.some(s=>s.status==='planned')?'Marketing services are planned. Review and activate the agreed service to begin.':'No active Marketing service is set up for this project. Review its scope to choose the work you need.'}
 return {ready:true}
}
export function campaignMilestones(campaign,activities){
 const rows=[]
 if(campaign?.starts_on)rows.push({id:'start',date:campaign.starts_on,label:'Campaign starts'})
 for(const a of activities.filter(a=>a.campaign_id===campaign?.id)){
  if(a.draft_deadline)rows.push({id:a.record_id+':draft',date:a.draft_deadline,label:a.title+' · Draft due',card:a})
  if(a.publish_date)rows.push({id:a.record_id+':publish',date:a.publish_date,label:a.title+' · Planned publish / send',card:a})
 }
 if(campaign?.ends_on)rows.push({id:'end',date:campaign.ends_on,label:'Campaign ends'})
 return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))
}
export function marketingWorkSummary(activities){return {total:activities.length,scheduled:activities.filter(a=>a.publish_date).length,unscheduled:activities.filter(a=>!a.publish_date).length,outstanding:activities.filter(a=>!['done','completed','cancelled'].includes(a.status)).length}}
