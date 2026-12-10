const workshopActions = [
  ['connections', 'Open project connections', /\b(connect|connector|setup|credentials|sign in)\b/i],
  ['content', 'Review content import', /\b(import|upload|spreadsheet|docx|xlsx|keyword sheet)\b/i],
  ['creative', 'Open marketing creatives', /\b(carousel|reel|social post|marketing creative|campaign image)\b/i],
  ['pages', 'Choose a website page', /\b(keywords?|competitors?|figma|wordpress|page design|design a page|draft a page)\b/i],
  ['pipeline', 'Review project pipelines', /\b(brand guidelines|branding|calendar|site structure|pipeline)\b/i],
]

export function suggestedWorkshopAction(message) {
  const match = workshopActions.find(([, , pattern]) => pattern.test(message))
  return match ? {panel: match[0], label: match[1]} : null
}
