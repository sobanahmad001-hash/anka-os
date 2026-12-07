export const brandSections = {
  foundation: [
    ['Vision', 'What future should improve, and for whom?'],
    ['Mission', 'What does the brand do today to advance its vision?'],
    ['Priority audience', 'Who chooses you first, and what decision are they making?'],
    ['Location and market', 'Where is the customer, and where do you deliver?'],
    ['Offer and positioning', 'What outcome do you offer, and why would this audience choose you?'],
    ['Reasons to believe', 'Which examples or sources support that promise?'],
    ['Voice', 'Describe the tone and give a line of sample copy.'],
  ],
  mood: [
    ['Visual direction', 'Translate the approved vision into a concrete visual choice.'],
    ['Image references', 'Identify the images, their sources, and permitted uses.'],
    ['Palette', 'List colors by role and show a text and background pairing.'],
    ['Typography', 'Choose heading and body styles with a real copy sample.'],
    ['Logo and graphics', 'Identify the mark, backgrounds, icons, and graphic treatment.'],
    ['Website example', 'Describe or link one composition using real imagery, copy, and a call to action.'],
  ],
}
export const brandingGuidance = 'Act as the project’s brand strategist and art director. Work only on the brand foundation and mood board. For unrelated requests, briefly direct the owner to the relevant department. Base advice on supplied facts, distinguish existing decisions from proposals, and never invent approvals, evidence, or research. For foundation, cover vision, priority audience, geography, offer and positioning, proof, and voice. For mood boards, connect visual direction, images, palette roles, type, logo treatment and a website composition to that foundation. Ask one focused question when evidence is missing. Give concrete examples, clear headings when useful, and one next decision.'
export const brandingRequestPrefix = brandingGuidance+'\n\nOwner request:\n'


export function brandingQuestion(body){
 if(!body.startsWith(brandingRequestPrefix))return body
 const content=body.slice(brandingRequestPrefix.length)
 try{return JSON.parse(content).question||content}catch{return content}
}

export async function readBrandInputs(client,scope,cardIds,signal){
 const inputs=[]
 for(const cardId of [...new Set(cardIds.filter(Boolean))]){
  const project={p_org:scope.organizationId,p_project:scope.projectId}
  const list=await client.rpc('list_work_card_assets',{...project,p_card_kind:'engagement_work_item',p_card_id:cardId,p_search:'',p_offset:0}).abortSignal(signal)
  if(list.error)throw Error('Brand sources could not be read. Try again.')
  const latest=new Map()
  for(const asset of list.data.attached){
   if(asset.kind!=='content')continue
   const [title,number]=asset.label.split(' · draft v')
   if(!number||!/(worksheet|vision|positioning|mood board|Logo suite artwork)/i.test(title))continue
   if(!latest.has(title)||Number(number)>latest.get(title).version)latest.set(title,{asset,version:Number(number)})
  }
  for(const [title,{asset,version}] of [...latest].sort(([a],[b])=>Number(b.includes('worksheet'))-Number(a.includes('worksheet'))).slice(0,3)){
   const result=await client.rpc('work_content_version',{...project,p_id:asset.id}).abortSignal(signal)
   if(result.error||result.data?.id!==asset.id)throw Error('A linked brand source could not be reopened.')
   inputs.push({title,version,id:asset.id,excerpt:result.data.body.slice(0,460)})
  }
 }
 return inputs
}
