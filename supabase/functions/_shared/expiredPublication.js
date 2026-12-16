import {uuid} from './websiteStagingContracts.js'

// No operation, content or theme is sent to the receiver by this protocol.
export function expiredPublicationTuple(record, actor, now=Date.now()) {
  const {command,review,target}=record || {}
  const snapshot=review?.snapshot, binding=snapshot?.target, scope=snapshot?.scope
  const created=Date.parse(command?.created_at)
  if (!command || !review || !target || !scope || !binding || review.kind!=='publication' ||
      command.created_by!==actor || review.created_by!==actor || command.review_id!==review.id ||
      review.target_id!==target.id || binding.target_id!==target.id || binding.connection_id!==target.connection_id ||
      binding.site_id!==target.site_id || binding.origin!==target.base_url ||
      !Number.isFinite(created) || !Number.isFinite(now) || now < created+600000) {
    throw Error('Select your original expired publication at its reviewed destination.')
  }
  const tuple={protocol:'anka-expired-publication-v1',kind:'publication',actor_id:actor,
    organization_id:scope.organization_id,project_id:scope.project_id,engagement_id:scope.engagement_id,
    target_id:target.id,connection_id:target.connection_id,site_id:target.site_id,origin:target.base_url,
    request_id:command.request_id,command_id:command.id,review_id:review.id,created_at:command.created_at,
    review_sha256:review.review_sha256,inventory_sha256:snapshot.inspection?.inventory_sha256,head:snapshot.inspection?.head}
  for (const [key,value] of Object.entries(tuple)) {
    if ((key.endsWith('_id')&&!uuid(value)) || (key.endsWith('_sha256')&&!/^[a-f0-9]{64}$/.test(value))) throw Error('Original review evidence is incomplete.')
  }
  if (tuple.head!==null&&!uuid(tuple.head)) throw Error('Original publication head is unavailable.')
  return tuple
}
