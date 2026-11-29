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
