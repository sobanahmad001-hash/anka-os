// Recover the first canonical card before attempting another creation. No AI submission occurs here.
export async function ensureMoodboardCard({client, project, service, workstream, storage=globalThis.sessionStorage}) {
  const key=`anka:moodboard-card:${project.organization_id}:${project.id}:${service.id}`
  async function existing(){
    const {data,error}=await client.from('brand_deliverable_cards').select('deliverable_id,work_item_id')
      .eq('organization_id',project.organization_id).eq('project_id',project.id)
      .eq('engagement_service_id',service.id).eq('brand_kind','mood_board')
    if(error)throw error
    if(data.length>1)throw Error('More than one Mood board exists. Choose the intended card in Branding.')
    return data[0]||null
  }
  const prior=await existing()
  if(prior)return prior
  let id=storage.getItem(key)
  if(!id){id=crypto.randomUUID();storage.setItem(key,id)}
  if(!/^[a-f0-9-]{36}$/i.test(id)||storage.getItem(key)!==id)throw Error('Card recovery storage is unavailable. Nothing was created.')
  const result=await client.functions.invoke('work-items',{body:{action:'save_brand_deliverable_card',organizationId:project.organization_id,
    projectId:project.id,serviceId:service.id,deliverableId:id,expectedRevision:null,
    plan:{brandKind:'mood_board',title:'Mood board',workstream,stage:'brief',brief:'Prepare the project mood board.',next:'Set the image brief.'}}})
  // A response can be lost after commit, or another tab may have created the same card.
  const saved=await existing()
  if(saved)return saved
  if(result.error)throw result.error
  throw Error('Card save could not be verified. Retry to recover the existing card.')
}
