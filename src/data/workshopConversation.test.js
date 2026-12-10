import test from 'node:test'
import assert from 'node:assert/strict'
import {workshopConversation,brandingRequest} from './workshopConversation.js'

test('shared history uses the part of the timeline covered by every channel',async()=>{
  const reads=[]
  const repo={read:async(scope,options)=>{
    reads.push([scope,options])
    const times=scope.channel==='branding'?['03','04']:scope.channel==='project'?['01','05']:[]
    return {messages:times.map(t=>({id:t,created_at:t})),has_older:scope.channel==='branding'}
  }}
  const result=await workshopConversation(repo).read({organizationId:'org',projectId:'project',channel:'project'})
  assert.deepEqual(result.messages.map(row=>row.id),['03','04','05'])
  assert.equal(result.cursor.id,'03')
  assert.equal(result.has_older,true)
  assert.equal(reads.length,4)
  assert.ok(reads.every(([scope])=>scope.organizationId==='org'&&scope.projectId==='project'))
})

test('branding requests use the brand workflow behind the shared composer',()=>{
  assert.equal(brandingRequest('Create logo options for our new brand'),true)
  assert.equal(brandingRequest('What is left on the homepage?'),false)
})
