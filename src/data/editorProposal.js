const labels = {
  copy: 'Written copy', cta: 'Call to action', instructions: 'Design brief',
  keywords: 'Target keywords', seo_title: 'SEO title', seo_description: 'Meta description',
  reason: 'Change request',
}
export function briefFields(kind) {
  return Object.entries(labels).filter(([key])=>key !== 'reason' &&
    (kind==='page' || ['copy','cta','instructions'].includes(key)))
}

// Model output can change only explicit text fields. Never accept a version,
// assignment, approval, or design switch through a generated package.
export function proposalFields(proposal,kind) {
  const target=proposal?.target
  const text=proposal?.text
  if(typeof text!=='string'||!text.trim())return []
  if(target==='reason')return [[target,labels.reason,text]]
  let values
  try{values=target==='package'?JSON.parse(text):{[target]:text}}
  catch{return []}
  return briefFields(kind)
    .filter(([name])=>typeof values?.[name]==='string' && values[name].trim())
    .map(([name,title])=>[name,title,values[name]])
}

export function selectionFor(form,range) {
  if(!range || range.value!==form[range.name] || range.start===range.end)return ''
  return range.value.slice(range.start,range.end)
}

export function proposedText(value,addition,mode,range) {
  if(mode==='selection' && range && range.value===value && range.end>range.start)
    return value.slice(0,range.start)+addition+value.slice(range.end)
  if(mode==='append' && value)return value+'\n\n'+addition
  return mode==='selection'?value:addition
}
