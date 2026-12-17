import {link} from './salesCallBrief.js'

// No CRM notes or automatically appended history in externally sent questions.
export function researchIntent(question,contact,mode='auto'){
 const q=question.trim()
 const token=q.match(/(?:^|\s|\()((?:https?:\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)(?=[\s.,!?)]|$)/i)?.[1]
 const url=link(token?.replace(/[.,!?)]+$/,''))
 const saved=link(contact?.details?.company_website)||link(contact?.details?.website)||link(contact?.intel?.report?.site)
 if(mode!=='web'&&url){
  const host=s=>new URL(s).hostname.toLowerCase().replace(/^www\./,'')
  if(saved&&host(saved)===host(url))return {kind:'site'}
  return {kind:'provided',origin:new URL(url).origin+'/'}
 }
 if(!contact)return {kind:'local'}
 const web=mode==='web'||/\b(?:search (?:the )?(?:web|internet|online)\b|web search|search online|google (?:them|it)|check online|look (?:them |it )?up online|research online)\b/i.test(q)
 if(web)return {kind:'web',question:q||'Give a sourced pre-call audit of this business. Check its website, local presence, reviews and organic social profiles. Suggest one question to ask.'}
 if(/\b(?:web\s*site|site|domain|homepage|url|web page|web presence)\b/i.test(q)&&
  (/\b(?:check|find|scan|audit|search|visit|read|open|review|analyse|analyze|recheck|look up|refresh|rescan|inspect|research|locate|have|what.s|what is|show|link)\b/i.test(q)||/^(?:website|site|domain|url)[?.! ]*$/i.test(q))){
  if(/competitor|rank|backlinks?|their seo|google reviews/i.test(q))return {kind:'web',question:q}
  return {kind:saved?'site':'find'}
 }
 return {kind:'local'}
}
export const discoveryQuestion='Find the official business website. Verify the location against public sources and check the site for one specific sales opportunity. Return the official homepage as the first source if available.'
