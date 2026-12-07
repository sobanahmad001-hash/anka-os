export const websiteEntries = [
  ['chat', 'Website chat'],
  ['structure', 'Product structure'],
  ['pages', 'Web pages'],
  ['designs', 'Page designs'],
  ['connectors', 'Connectors'],
]

export function websiteView(section, params) {
  if (section === 'project-chat' && params.get('channel') === 'website') return 'chat'
  if (section === 'work' && params.get('pipelineCard')?.startsWith('page:')) {
    return ['structure','designs'].includes(params.get('websiteView')) ? params.get('websiteView') : 'pages'
  }
  if (section !== 'website-work') return null
  if (params.get('websiteSetup') === 'wordpress') return 'connectors'
  if (params.get('page') || params.get('websiteInventory') === 'manage') return 'inventory'
  const value = params.get('websiteView')
  return websiteEntries.some(([key]) => key === value) ? value : 'chat'
}

export function websiteDestination(view) {
  return {
    tab: 'website-work',
    channel: view === 'chat' ? 'website' : null,
    websiteView: view, workView:'pipeline', pipelineService:'website',
    designBranch:null, brandView:null, cardKind:null, cardId:null, page:null, pipelineCard:null,
    websiteSetup:null, websiteInventory:null, deliverable:null,
  }
}
