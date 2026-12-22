import test from 'node:test'
import assert from 'node:assert/strict'
import {queueItems,eligibleCalls} from './salesWork.js'
import {agentDay,needsReview,defaultKind} from './salesDay.js'

const now=Date.parse('2026-12-15T10:00Z')
const earlier='2026-12-15T09:00Z', later='2026-12-15T11:00Z'
const row=(id,extra={})=>({id,name:id,owner_id:'rep',details:{phone:'5550100'},tasks:[],...extra})
const task=(category,due_at=earlier,assignee='rep')=>({category,due_at,assignee,title:category})
const rank=rows=>queueItems(rows,now,'rep',false)
const day=rows=>agentDay(rank(rows),now,'rep')
const email=row('email',{details:{email:'agent@example.test'},blocker:'Check number'})
test('a due promise precedes a reply, routine follow-up and first touch',()=>{
 const rows=[email,row('follow',{tasks:[task('retry')]}),row('reply',{reply:earlier,tasks:[task('retry',later)]}),row('promise',{details:email.details,tasks:[task('promise')],reply:earlier})]
 assert.deepEqual(day(rows).map(r=>r.id),['promise','reply','follow','email'])
 assert.equal(day(rows)[0].reason,'Promise due')
 assert.equal(defaultKind(email),'Email')
 assert.equal(defaultKind(row('phone')),'Call')
 assert.equal(eligibleCalls(rank([email]),now,'rep').length,0)
})
test('a phone restriction never makes a call eligible and email stops remain effective',()=>{
 const stopped={...email,email_stop:true}
 const invalid={...email,intel:{report:{verification:{value:email.details.email,status:'invalid'}}}}
 assert.deepEqual(day([stopped,invalid,row('unknown',{blocker:'Phone restricted'}),{...email,declined:true}]),[])
 assert.equal(defaultKind(stopped),'Note')
 assert.equal(defaultKind(invalid),'Note')
 assert.equal(day([{...email,blocker:'Phone restricted'}]).length,1)
})
test('preserve ownership, waiting, reserved tasks and appointments',()=>{
 assert.deepEqual(day([row('other',{owner_id:'team'}),row('paused',{tasks:[task('promise',earlier,'closer')]}),
  row('future',{tasks:[task('promise',later)]}),row('booking',{meetings:[{state:'accepted'}]}),
  ...['appointment','proposal','declined'].map(category=>row(category,{tasks:[task(category)]}))]),[])
})
test('later history requires review before treating a task as overdue',()=>{
 const prior=row('prior',{tasks:[task('promise')],last_touch:'2026-12-15T09:01Z'})
 const [review]=day([prior])
 assert.ok(needsReview(review))
 assert.equal(review.reason,'Review promise')
 assert.equal(needsReview({...review,last_touch:earlier}),false)
})
test('after saving a call, advance to the email-only record without dialing it',()=>{
 const phone=row('phone',{tasks:[task('promise')]})
 const rows=rank([phone,email])
 assert.equal(agentDay(rows,now,'rep','phone')[0].id,'email')
 assert.deepEqual(agentDay(rank([email]),now,'rep','email'),[])
 assert.equal(day([row('done',{last_touch:earlier})]).length,0)
})
test('a phone-only restriction with a due task surfaces for review only',()=>{
 const restricted=row('blocked',{blocker:'Phone restricted',tasks:[task('promise')]})
 assert.equal(day([restricted])[0].reason,'Review promise')
 assert.equal(defaultKind(restricted),'Note')
 assert.equal(eligibleCalls(rank([restricted]),now,'rep').length,0)
})
test('due first touches do not outrank follow-ups and contact ties are stable',()=>{
 const first=row('first',{tasks:[task('first','2026-12-14T05:00Z')]})
 const follow=row('follow',{tasks:[task('retry')]})
 assert.deepEqual(day([first,follow,row('z'),row('a')]).map(r=>r.id),['follow','first','a','z'])
 assert.deepEqual(agentDay(rank([first]),now,null),[])
})
test('an incoming reply without a usable address stays visible for review',()=>{
 const [item]=day([row('missing',{tasks:[task('promise')],reply:earlier})])
 assert.equal(item.reason,'Review promise')
 assert.equal(defaultKind(item),'Note')
})

test('review opens without a selected channel even with provider activity or a reply',()=>{
 const rows=day([row('prior',{tasks:[task('first')],last_touch:'2026-12-15T09:01Z',reply:earlier,details:{phone:'5550100',email:'demo@example.test'}})])
 assert.equal(defaultKind(rows[0]),'Note')
 assert.equal(eligibleCalls(rows,now,'rep').length,0)
})
