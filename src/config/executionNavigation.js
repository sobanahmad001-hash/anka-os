// Navigation only. Server permissions continue to govern each action.
export function useExecutionNavigation(userId, membership) {
  return [Boolean(userId && membership && (!membership.status || membership.status === 'active')
    && ['system_owner','operations_admin','executive'].includes(membership.role))]
}
