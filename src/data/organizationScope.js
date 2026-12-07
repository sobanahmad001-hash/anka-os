import { readAuthorityCompatibility } from '../../supabase/functions/_shared/authorityCompatibility.js'

export const ACTIVE_ORGANIZATION_STORAGE_PREFIX = 'anka:active-organization'

function required(value, label) {
  if (!value) throw new TypeError(label + ' is required')
  return value
}

function related(value) {
  return Array.isArray(value) ? value[0] || null : value || null
}

export function organizationStorageKey(userId) {
  return ACTIVE_ORGANIZATION_STORAGE_PREFIX + ':' + required(userId, 'userId')
}

export function normalizeOrganizationMemberships(rows = []) {
  const seen = new Set()
  return rows.flatMap((row) => {
    const organization = related(row.organization)
    if (row.member_kind !== 'team' || row.status !== 'active' || organization?.status !== 'active' ||
        organization?.id !== row.organization_id || seen.has(row.organization_id)) return []
    seen.add(row.organization_id)
    return [{ id: row.id, organizationId: row.organization_id, role: row.role, status: row.status, member_kind: row.member_kind, departmentId: row.department_id, organization }]
  }).sort((a, b) => a.organization.name.localeCompare(b.organization.name) || a.organizationId.localeCompare(b.organizationId))
}

export function resolveOrganizationSelection({ memberships = [], storedOrganizationId = null } = {}) {
  if (!memberships.length) return { activeOrganizationId: null, selectionRequired: false, staleSelection: Boolean(storedOrganizationId) }
  if (memberships.some(item => item.organizationId === storedOrganizationId)) {
    return { activeOrganizationId: storedOrganizationId, selectionRequired: false, staleSelection: false }
  }
  if (memberships.length === 1) {
    return { activeOrganizationId: memberships[0].organizationId, selectionRequired: false, staleSelection: Boolean(storedOrganizationId) }
  }
  return { activeOrganizationId: null, selectionRequired: true, staleSelection: Boolean(storedOrganizationId) }
}

export function createOrganizationSelectionStorage(storage) {
  return Object.freeze({
    read(userId) { try { return storage?.getItem(organizationStorageKey(userId)) || null } catch { return null } },
    write(userId, organizationId) { try { storage?.setItem(organizationStorageKey(userId), required(organizationId, 'organizationId')) } catch { /* optional persistence */ } },
    clear(userId) { if (userId) try { storage?.removeItem(organizationStorageKey(userId)) } catch { /* optional persistence */ } },
  })
}

export function createLatestRequestGuard() {
  let generation = 0
  return Object.freeze({
    begin() { generation += 1; return generation },
    isCurrent(value) { return value === generation },
    invalidate() { generation += 1 },
  })
}

export function isOrganizationAccessError(error) {
  const status = Number(error?.status || error?.statusCode)
  return status === 401 || status === 403
}

export function resolveOrganizationGateState({ memberships = [], activeOrganizationId = null, selectionRequired = false, loading = false, error = null, scopeRevision = 0 } = {}) {
  if (loading) return Object.freeze({ status: 'loading', rendersContent: false, scopeKey: null })
  if (error) return Object.freeze({ status: 'error', rendersContent: false, scopeKey: null })
  if (!memberships.length) return Object.freeze({ status: 'empty', rendersContent: false, scopeKey: null })
  if (selectionRequired || !activeOrganizationId) return Object.freeze({ status: 'selection_required', rendersContent: false, scopeKey: null })
  return Object.freeze({ status: 'ready', rendersContent: true, scopeKey: `${activeOrganizationId}:${scopeRevision}` })
}

export function createOrganizationScopeRepository(client) {
  if (!client?.from) throw new TypeError('A Supabase-compatible client is required')
  return Object.freeze({
    // Opt-in, shadow records only. Existing membership selection stays unchanged.
    readAuthorityCompatibility(organizationId, options = {}) {
      return readAuthorityCompatibility(client, organizationId, options)
    },
    async listActiveTeamMemberships(userId, { signal } = {}) {
      required(userId, 'userId')
      let query = client.from('organization_memberships')
        .select('id, organization_id, role, department_id, member_kind, status, organization:organizations!inner(id, name, slug, status)')
        .eq('user_id', userId)
        .eq('member_kind', 'team')
        .eq('status', 'active')
        .eq('organization.status', 'active')
      if (signal && typeof query.abortSignal === 'function') query = query.abortSignal(signal)
      const { data, error } = await query
      if (error) throw error
      const memberships = normalizeOrganizationMemberships(data || [])
      if (!memberships.length) return memberships
      let departmentsQuery = client.from('organization_department_memberships')
        .select('organization_id, department_id, status').eq('user_id', userId).eq('status', 'active')
      if (signal && typeof departmentsQuery.abortSignal === 'function') departmentsQuery = departmentsQuery.abortSignal(signal)
      const { data: departments, error: departmentsError } = await departmentsQuery
      signal?.throwIfAborted()
      if (departmentsError) throw departmentsError
      return memberships.map(membership => ({
        ...membership,
        departmentIds: [...new Set([membership.departmentId, ...(departments || [])
          .filter(row => row.organization_id === membership.organizationId && row.status === 'active')
          .map(row => row.department_id)].filter(Boolean))],
      }))
    },
  })
}
