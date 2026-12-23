// Only approved contact fields leave the browser. Ownership is set by sales_contact_intake.
export const contactFields = {
  name: ['Name','Contact name','Full name','Contact full name','Person name'],
  first: ['First name','Given name','First'],
  last: ['Last name','Surname','Family name','Last'],
  company: ['Company','Company name','Company or brand','Business name','Business','Organization','Organisation','Organization name','Account name','Employer','Employer or brand'],
  phone: ['Phone','Phone number','Phone #','Telephone','Tel','Mobile','Mobile number','Mobile phone','Cell','Cell phone','Work phone','Main phone','Business phone','Company phone','Contact number','Primary phone','Phone 1 - Value'],
  email: ['Email','E-mail','Email address','E-mail address','Work email','Business email','Company email','Primary email','Contact email','E-mail 1 - Value'],
  industry: ['Industry','Sector','Default industry'],
  website: ['Website','Company website','Website URL','Web site'],
  source: ['Source','Lead source'],
  source_url: ['Source URL','Posting URL'],
  campaign: ['Campaign','Campaign name'],
  role: ['Job title','Role','Opening','Position'],
  posted: ['Posted date','Date posted','Post age or date'],
  location: ['Location','Job location'],
  brief: ['Brief','Why / Pitch Angle'],
  sheet_note: ['Notes','Note','Comment','Comments','Contact note','Contact notes','Lead note','Lead notes','Remark','Remarks','Sales notes','Additional notes','Follow up notes','Call notes','Focus and notes']
}
const text=value=>String(value??'').trim()
const normalize=value=>text(value).toLowerCase().replace(/[^a-z0-9]/g,'')
const aliases=Object.fromEntries(Object.entries(contactFields).map(([key,list])=>[key,new Set(list.map(normalize))]))
const noteHeaders=new Set(['ownerdecisionmaker','decisionmaker','role','area','address','status','leadstatus','leadrating','nextfollowup','lastcontact','date','location'])
const limits={campaign:100,role:160,posted:80,location:160,name:300,company:300,phone:60,email:254,industry:80,website:500,source:200,source_url:500,brief:2000,sheet_note:3000}
const missing=/^(?:n\/?a|none|unknown|not found|not available|[-–—]+)$/i
const columnLabel=key=>contactFields[key][0]

export function contactPreview(rows,industry='',overrides={}){
  const start=rows.findIndex(row=>row.some(v=>text(v)))
  const headers=Array.from(rows[start]||[],text)
  const keys=headers.map(normalize)
  const mapping={}, ambiguous=[], used=new Set()
  const result={headers,mapping,ambiguous,items:[],held:[],error:'',count:0}
  const fail=error=>({...result,error})
  if(!headers.length)return fail('This sheet is empty. Choose a sheet with a header row.')
  const body=rows.slice(start+1).map((cells,i)=>({cells,row:i+start+2})).filter(({cells})=>cells.some(v=>text(v)))
  result.count=body.length
  if(!body.length)return fail('Add contacts below the header row.')
  if(body.length>1000)return fail('Split into batches of 1,000 or fewer.')
  let noteColumns=[]
  for(const [key,names] of Object.entries(aliases)){
    const matches=keys.flatMap((name,i)=>names.has(name)?[i]:[])
    if(key==='sheet_note'&&(overrides[key]===-3||matches.length>1&&!Object.hasOwn(overrides,key))){
      noteColumns=matches
      mapping[key]=-3
      for(const i of matches)used.add(i)
      continue
    }
    if(matches.length>1&&!Object.hasOwn(overrides,key))ambiguous.push(key)
    const index=overrides[key]??(matches.length===1?matches[0]:-1)
    mapping[key]=index
    if(index>=0)used.add(index)
  }
  if(ambiguous.length)return fail('Choose a column for '+ambiguous.map(columnLabel).join(', ')+'.')
  if(used.size!==Object.values(mapping).filter(i=>i>=0).length+noteColumns.length)return fail('Use each source column only once.')
  if(['name','company','first','last'].every(k=>mapping[k]<0)&&mapping.sheet_note===-1)return fail('Choose a Name or Company column.')
  if(mapping.phone<0&&mapping.email<0)return fail('Add or select a Phone or Email column. Job listings alone cannot be imported.')
  for(const {cells,row} of body){
    const get=key=>text(cells[mapping[key]])
    const entry=Object.fromEntries(Object.keys(limits).map(k=>[k,get(k)]))
    if(noteColumns.length)entry.sheet_note=[...new Set(noteColumns.map(i=>text(cells[i])).filter(x=>x&&!missing.test(x)))].join('\n')
    if(missing.test(entry.sheet_note))entry.sheet_note=''
    entry.name=entry.name||[get('first'),get('last')].filter(Boolean).join(' ')||entry.company
    entry.industry=entry.industry||text(industry)
    const notes=entry.brief?[entry.brief]:[]
    for(const k of ['role','posted','location'])if(entry[k])notes.push(columnLabel(k)+': '+entry[k])
    const hold=reason=>result.held.push({row,reason})
    let excluded=false
    keys.forEach((k,i)=>{
      const value=text(cells[i])
      if(!value)return
      if(noteHeaders.has(k)&&!used.has(i))notes.push(headers[i]+': '+value)
      if(k==='reasonheld')excluded=true
      if(['status','originalstatus','leadstatus','leadrating','outcome','disposition'].includes(k)&&
        /^(?:skip|notintere?sted|donotcall|donotcontact|donotemail|dnc|unsubscribed|optedout|wrongnumber)/.test(normalize(value)))excluded=true
      if(['dnc','donotcall','donotcontact','donotemail','unsubscribed','optedout'].includes(k)&&!/^(no|false|0)$/i.test(value))excluded=true
    })
    if(excluded){hold('Review previous status or restriction');continue}
    if(missing.test(entry.name))entry.name=''
    if(!entry.name&&!entry.sheet_note){hold('Missing name or company');continue}
    if(missing.test(entry.phone)||entry.phone.replace(/\D/g,'').length<7)entry.phone=''
    if(entry.email&&!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(entry.email)){
      if(!missing.test(entry.email))notes.push('Check email: '+entry.email)
      entry.email=''
    }
    if(!entry.email&&!entry.phone){hold('Missing usable phone or email');continue}
    if(missing.test(entry.website))entry.website=''
    entry.brief=notes.join('\n')
    const long=Object.keys(limits).find(key=>entry[key].length>limits[key])
    if(long){hold(columnLabel(long)+' exceeds '+limits[long]+' characters');continue}
    result.items.push({row,entry})
  }
  return result
}

// One RPC is one database transaction. Only a confirmed cancellation can be
// automatically retried. Never replay successful rows after a partial import.
export async function runContactImport(items,send,report=()=>{},resume=null,active=()=>true){
  let state={next:0,added:0,noted:0,skipped:0,reasons:[],...resume,error:''}
  let size=8
  while(state.next<items.length&&active()){
    const batch=items.slice(state.next,state.next+size)
    const row=batch[0].row
    const uncertain={...state,uncertain:true,error:'Could not confirm the result starting at row '+row+'. Check the contact directory before importing again.'}
    let response
    try{response=await send(batch.map(item=>item.entry))}
    catch{return uncertain}
    const {data,error}=response||{}
    if(error){
      if(error.code==='57014'&&/statement timeout/i.test(error.message)){
        if(batch.length>1){
          size=Math.floor(batch.length/2)
          continue
        }
        return {...state,error:'The database timed out at row '+row+'. Resume to retry that row.'}
      }
      if(!error.code||!response.status||response.status>=502)return uncertain
      return {...state,error:'Import paused at row '+row+'. '+error.message}
    }
    const noted=data?.noted??0
    if(!Number.isInteger(noted)||noted<0||!Number.isInteger(data?.added)||!Number.isInteger(data.skipped)||
      data.added<0||data.skipped<0||data.added+data.skipped+noted!==batch.length)return uncertain
    const reasons=(data.reasons||[]).map(r=>({row:batch[r.row-1]?.row??row,reason:r.reason}))
    state={next:state.next+batch.length,added:state.added+data.added,noted:state.noted+noted,skipped:state.skipped+data.skipped,reasons:state.reasons.concat(reasons),error:''}
    report(state)
  }
  return state
}
