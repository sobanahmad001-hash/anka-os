import test from 'node:test'
import assert from 'node:assert/strict'
import {teamSummary} from './salesWork.js'
import {reviewMatch} from './salesProspects.js'

test('sales performance separates attempts, booked meetings, wins, inventory and currencies',()=>{
 const agent={id:'a',label:'A'}
 const a={owner_id:'a',name:'Atlas',details:{phone:'1234567890'},tasks:[],meetings:[]}
 const b={...a,blocker:'Wrong number',meetings:[
  {state:'pending',booked_by:'a'},{state:'held',booked_by:'a',accepted_at:'2026-12-10'},
  {state:'cancelled',booked_by:'a',accepted_at:'2026-12-11'}]}
 const board={agents:[agent],rows:[a,b],activity_totals:[{id:'a',dialed:5,connected:2,interested:1}],
  funnel:[{interested:1}],deals:[{state:'won',amount:'101.10',currency:'USD',owner:'a'},
  {state:'open',amount:'59',currency:'GBP'},{state:'lost',amount:100,currency:'USD'},{state:'open',amount:'',currency:'USD'}]}
 const {total,agents,money,incomplete}=teamSummary(board)
 assert.deepEqual([total.calls,total.connected,total.interested,total.ready,total.booked,total.pending,total.held,total.winRate],[5,2,1,1,1,1,1,'50%'])
 assert.equal(agents[0].winRate,'100%')
 assert.deepEqual(money,[{currency:'USD',open:0,won:10110},{currency:'GBP',open:5900,won:0}])
 assert.equal(incomplete,1)
 assert.equal(teamSummary({}).total.winRate,'—')
})
test('industry, city and verification filters apply together',()=>{
 const r={person:{industry:'HVAC',city:'Austin'}}
 const f={city:'Austin',sector:'HVAC',email:'verified'}
 assert.ok(reviewMatch(r,{checked:'valid'},f))
 assert.ok(!reviewMatch(r,{checked:'valid'},{...f,city:'Dallas'}))
 assert.ok(!reviewMatch(r,{checked:'valid'},{...f,sector:'Real Estate'}))
 assert.ok(!reviewMatch(r,{checked:'accept_all'},f))
 assert.ok(reviewMatch(r,{invalid:true},{email:'invalid'}))
})