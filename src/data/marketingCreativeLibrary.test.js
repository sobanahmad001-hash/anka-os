import test from 'node:test'
import assert from 'node:assert/strict'
import {creativeOutputType,scopedCreativeRows} from './marketingCreativeLibrary.js'
const scope={organizationId:'org',engagementId:'project',serviceId:'design'}
const row=()=>({id:'one',operation_key:'request',status:'ready',request:{organization_id:'org',context:{kind:'engagement',id:'project',service_id:'design'}},outputs:[{mime_type:'image/png'}]})
test('reloaded records retain one identity without generating a carousel',()=>{assert.equal(scopedCreativeRows([row(),row()],scope).length,1);assert.equal(creativeOutputType({...row(),outputs:[{mime_type:'image/png'},{mime_type:'image/jpeg'}]}),'still')})
test('all scope boundaries fail closed',()=>{for(const field of ['organization_id','id','service_id','kind']){const job=row();if(field==='organization_id')job.request[field]='other';else job.request.context[field]='other';assert.throws(()=>scopedCreativeRows([job],scope))}assert.throws(()=>scopedCreativeRows([row()],{...scope,serviceId:''}))})
test('classify actual MIME rather than requested format',()=>{assert.equal(creativeOutputType({...row(),outputs:[{mime_type:'video/mp4'}]}),'video');assert.equal(creativeOutputType({...row(),outputs:[{mime_type:'image/gif'}]}),'gif');assert.equal(creativeOutputType({...row(),status:'outcome_unknown'}),'pending');assert.equal(creativeOutputType({...row(),outputs:[{mime_type:'text/html'}]}),'unsupported')})
