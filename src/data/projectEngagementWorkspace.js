import { fetchProjectEngagementSnapshot } from './projectEngagementWorkspaceRepository'
import { buildProjectEngagementWorkspace } from './projectEngagementWorkspaceModel'

import { supabase } from '../lib/supabase'

async function readJourney(projectId, organizationId, signal) {
  try {
    let query = supabase.rpc('sphere_project_journey', { p_org: organizationId, p_project: projectId })
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await query
    if (!error && data?.project === projectId && data.organization === organizationId &&
      Array.isArray(data.pages) && Array.isArray(data.calendar) && data.routes) return data
  } catch (cause) {
    if (signal?.aborted) throw cause
  }
  return { unavailable: true }
}

export const projectEngagementWorkspace = {
  async get(projectId, organizationId, options = {}) {
    const [snapshot, deliveryJourney] = await Promise.all([
      fetchProjectEngagementSnapshot(projectId, organizationId, { signal: options.signal }),
      options.includeJourney ? readJourney(projectId, organizationId, options.signal) : null,
    ])
    return { ...buildProjectEngagementWorkspace(snapshot, options), deliveryJourney }
  },
}
