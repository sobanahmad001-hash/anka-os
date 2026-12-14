export const websiteEntries = [
  ['chat', 'Website chat'],
  ['structure', 'Site structure'],
  ['keywords', 'Keyword map'],
  ['pages', 'Web pages'],
  ['design-queue', 'Page design'],
  ['onpage', 'On-page SEO'],
  ['technical', 'Technical SEO'],
  ['wordpress', 'WordPress & live verification'],
  ['connectors', 'Connectors'],
]

export function websiteView(section, params) {
  if (section === 'project-chat' && params.get('channel') === 'website') return 'chat'
  if (section === 'work' && params.get('pipelineCard')?.startsWith('page:')) {
    return ['structure','keywords','designs'].includes(params.get('websiteView')) ? params.get('websiteView') : 'pages'
  }
  if (section !== 'website-work') return null
  if (params.get('websiteSetup') === 'wordpress') return 'connectors'
  if (params.get('page') || params.get('websiteInventory') === 'manage') return 'inventory'
  const value = params.get('websiteView')
  return value === 'designs' || websiteEntries.some(([key]) => key === value) ? value : 'chat'
}

export function websiteDestination(view) {
  return {
    tab: 'website-work',
    channel: view === 'chat' ? 'website' : null,
    websiteView: view, workView:'pipeline', pipelineService:'website',
    guideView:null, designBranch:view === 'designs' ? 'pages' : null, brandView:null, cardKind:null, cardId:null, page:null, pipelineCard:null,
    designPage:null, designSection:null, returnWebsitePage:null, returnPageArea:null, pageArea:null, contentVersion:null, websiteSetup:null, websiteInventory:null, deliverable:null,
    fromPage:null, fromActivityKind:null, fromActivity:null, creativeSource:null, creativeService:null,
  }
}
