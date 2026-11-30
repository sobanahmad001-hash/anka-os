import {PROJECT_STAGE_PHASES} from './projectStagePlan.js'

export const pipelineProjectId = 'a4556902-376b-4c5f-b1ca-f1b5a9fadb90'

export function recordedNextAction(text) {
  const matches = [...String(text || '').matchAll(/^[ \t]*Next action:[ \t]*(\S[^\r\n]*)/gim)]
  return matches.at(-1)?.[1].trim() || ''
}

// An evidence link identifies the relevant phase. The Work status and the
// execution plan's mapped status remain independent.
export function groupPipelineCards(rows) {
  const phaseKeys = new Set(PROJECT_STAGE_PHASES.map(phase => phase.key))
  const byPhase = new Map()
  const byService = new Map()
  for (const row of rows) {
    const linked = phaseKeys.has(row.evidencePhase)
    const bucket = linked ? byPhase : byService
    const key = linked ? row.evidencePhase : row.group
    if (!bucket.has(key)) bucket.set(key, [])
    bucket.get(key).push(row)
  }
  return {byPhase, byService}
}

export function displayPageTitle(title) {
  const names={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',ndash:'–',mdash:'—',nbsp:' ',rsquo:'’',lsquo:'‘'}
  return String(title||'').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(original,entity)=>{
    if(entity[0]!=='#')return names[entity.toLowerCase()]??original
    const hex=entity[1].toLowerCase()==='x'
    const value=Number.parseInt(entity.slice(hex?2:1),hex?16:10)
    return value>0&&value<=0x10ffff&&!(value>=0xd800&&value<=0xdfff)?String.fromCodePoint(value):original
  })
}

export function latestManualSeoReview(brief,pageUrl) {
  if(!brief||!pageUrl)return null
  let latest=null
  const sections=brief.split(/(?=^SEO sign-off\b)/im)
  for(const section of sections){
    if(!/^SEO sign-off\b/i.test(section))continue
    const heading=/^SEO sign-off · (\d{1,2} [A-Za-z]+ \d{4}) · ([^\r\n]+)/i.exec(section)
    if(!heading)return null
    const time=Date.parse(heading[1]+' 00:00:00 GMT')
    if(!Number.isFinite(time))return null
    if(latest&&latest.time>time)continue
    const url=/^URL:[ \t]*(\S+)[ \t]*$/im.exec(section)?.[1]
    const decision=/^Decision:[ \t]*([^\r\n]+)/im.exec(section)?.[1]||''
    const passed=url===pageUrl && /^Passed for the reviewed title, description, image alternatives and technical checks\.(?:\s|$)/i.test(decision)
    latest={time,date:heading[1],passed}
  }
  return latest
}
