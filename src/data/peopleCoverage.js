export const fresh=(stamp,at)=>Boolean(stamp)&&Date.parse(at)-Date.parse(stamp)<1200000
export function coverage(data){
 const find=(source,target)=>data.links.find(l=>l.source===source&&l.kind==='account'&&l.target===target)
 return data.people.map(p=>{
  const hr=find('hrm',p.uid),dv=find('diversify',p.uid)
  const state=fresh(hr?.observed,data.at)?hr.state:null
  const manager=state?.manager&&data.links.find(l=>l.source==='hrm'&&l.remote===state.manager)
  const supervisor=manager&&data.people.find(x=>x.uid===manager.target)?.person
  const concerns=[]
  const active=p.sphereRole&&!['inactive','revoked','suspended','removed'].includes(p.sphereRole)
  const exit=state?.leaving||p.availability==='inactive'
  const dvStatus=fresh(dv?.observed,data.at)?dv.state?.status:null
  if(!hr?.remote)concerns.push('Verify HRM identity')
  else if(!state)concerns.push('Refresh HRM status before routing')
  if(exit){
   if(active)concerns.push('Review OS membership and project grants')
   if(p.salesRole&&p.salesRole!=='none')concerns.push('Verify Sales access removal')
   if(!dvStatus||dvStatus==='active')concerns.push('Confirm Diversify and repository access')
   if(state?.status!=='inactive')concerns.push('Check HRM access and last working date')
  }
  if(state?.joining==='open')concerns.push('Finish onboarding in HRM')
  if(p.availability==='check dates')concerns.push('Verify employment dates')
  if(exit||state?.away?.length||['away','partial','stale'].includes(p.availability)){
   if(p.sphere||p.planned)concerns.push('Review delivery cover')
   if(p.sales||p.meetings||p.contacts)concerns.push('Review calls, appointments and lead cover')
  }
  return {...p,hr,dv,state,supervisor,concerns,exit:Boolean(exit)}
 })
}
