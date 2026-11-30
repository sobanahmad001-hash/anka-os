// Card presentation narrows the existing media API; server authorization remains authoritative.
export const MOODBOARD_PILOT_PROJECT='a4556902-376b-4c5f-b1ca-f1b5a9fadb90'
export function moodboardJobMatches(job, {organizationId, engagementId, briefId, versions}) {
  return Boolean(job?.request?.organization_id === organizationId
    && job.request.context?.kind === 'engagement' && job.request.context.id === engagementId
    && versions.some(version => version.id === job.request.creative_brief_version_id
      && version.creative_brief_id === briefId && version.organization_id === organizationId))
}

export function moodboardImageStudio(studio, scope) {
  const exactSelection=input=>{
    const request=input?.selection
    if(request?.provider!=='higgsfield'||request.output_count!==1||request.organization_id!==scope.organizationId
      ||request.context?.kind!=='engagement'||request.context.id!==scope.engagementId
      ||input.creative_brief_id!==scope.briefId||!scope.versions.some(v=>v.id===request.creative_brief_version_id&&v.creative_brief_id===scope.briefId&&v.organization_id===scope.organizationId))throw Error('Choose one Higgsfield image for this exact card brief.')
  }
  const verify = job => {
    if (!moodboardJobMatches(job, scope)) throw new Error('This request belongs to a different card brief. Reopen its original card.')
    return job
  }
  return {
    ...studio,
    async listMediaChoices(input) {
      const result = await studio.listMediaChoices(input)
      return {...result, choices: result.choices.filter(choice => choice.kind === 'image' && choice.selection.provider === 'higgsfield').map(choice=>({...choice,configurations:(choice.configurations||[]).filter(config=>config.request.output_count===1)}))}
    },
    async listMediaGenerations(input) {
      const result = await studio.listMediaGenerations(input)
      return {...result, items: result.items.filter(job => moodboardJobMatches(job, scope))}
    },
    async quoteMediaRequest(input) {exactSelection(input);return studio.quoteMediaRequest(input)},
    async generateMediaRequest(input) {exactSelection(input);return verify(await studio.generateMediaRequest(input)) },
    async recoverMediaGeneration(input) { return verify(await studio.recoverMediaGeneration(input)) },
    async signMediaGeneration(input) { return verify(await studio.signMediaGeneration(input)) },
  }
}
