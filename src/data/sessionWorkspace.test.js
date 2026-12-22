import test from 'node:test'
import assert from 'node:assert/strict'
import {sessionUser} from './sessionWorkspace.js'
const user={id:'demo',app_metadata:{sphere_sales_switch:true,marketing_manager:true,workspace_scope:'design'}}
const session=(role,sub='demo')=>({user,access_token:'header.'+Buffer.from(JSON.stringify({role,sub,app_metadata:{workspace_scope:'sales'}})).toString('base64url')+'.test'})
test('same account can render different session scopes without editing metadata',()=>{
 assert.equal(sessionUser(session('anka_sales_only')).app_metadata.workspace_scope,'sales')
 assert.equal(user.app_metadata.workspace_scope,'design')
 assert.equal(sessionUser(session('anka_design_only')),user)
 assert.equal(sessionUser(session('anka_sales_only','other')),user)
 assert.equal(sessionUser({user}),user)
 assert.equal(sessionUser(null),null)
})
