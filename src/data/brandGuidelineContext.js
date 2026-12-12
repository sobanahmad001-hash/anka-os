import {pageWorkspacePath} from './websitePageWorkspace.js'
import {workRecordPath} from './workItemExperience.js'

const branches = {general: 'guidelines', website: 'website-guidelines', marketing: 'marketing-guidelines'}
const isRecordId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value)

export function brandGuidelinePath(projectId, department, {pageId, recordKind, recordId} = {}) {
  if (!isRecordId(projectId) || !Object.hasOwn(branches, department)) return ''
  const params = new URLSearchParams({
    tab: 'branding-work', workView: 'pipeline', pipelineService: 'branding', designBranch: branches[department],
  })
  if (department === 'website' && isRecordId(pageId)) params.set('fromPage', pageId)
  if (department === 'marketing' && isRecordId(recordId) && workRecordPath(recordKind, recordId)) {
    params.set('fromActivityKind', recordKind)
    params.set('fromActivity', recordId)
  }
  return '/sphere/workspace/projects/' + encodeURIComponent(projectId) + '?' + params
}

export function brandGuidelineReturn(projectId, department, searchParams) {
  if (!isRecordId(projectId)) return null
  const pageId = searchParams.get('fromPage')
  if (department === 'website' && isRecordId(pageId)) {
    return {href: pageWorkspacePath(projectId, pageId, 'brand'), label: 'Back to page brand context'}
  }
  const recordId = searchParams.get('fromActivity')
  if (department === 'marketing' && isRecordId(recordId)) {
    const href = workRecordPath(searchParams.get('fromActivityKind'), recordId)
    if (href) return {href, label: 'Back to marketing activity'}
  }
  return null
}
