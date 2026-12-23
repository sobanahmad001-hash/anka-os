import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepare,parseReview,processReview} from '../../supabase/functions/sales-call-review/review.js'
const full='Could you send the rates by Friday?\nOur main concern is timing.'
const input={summary:{text:'Pricing requested.',quote:'send the rates'},objections:[{text:'Timing',quote:'concern is timing'}],
 signals:[{text:'Budget confirmed',quote:'$1000'}],commitments:[],next:{text:'Review pricing request',quote:'send the rates',when:'by Friday'},
 coaching:{text:'Confirm timing before ending.',quote:'by Friday'}}
test('AI claims need supporting transcript evidence, suggestions cannot schedule tasks',()=>{
 const r=parseReview(input,full)
 assert.deepEqual(r.signals,[])
 assert.equal(r.objections[0].text,'Timing')
 assert.equal(r.next.when,'by Friday')
 assert.equal(r.next.due,undefined)
 assert.equal(r.coaching.text,input.coaching.text)
 assert.equal(parseReview({...input,next:{...input.next,when:'tomorrow'}},full).next.when,'')
 assert.equal(parseReview({...input,next:null,coaching:null},full).next,null)
 assert.throws(()=>parseReview({...input,summary:{text:'Signed',quote:'deal!'}},full))
})
test('long calls keep start and end and are labelled partial',()=>{
 const r=prepare('Intro '+'long sentence '.repeat(5000)+' conclusion')
 assert.ok(r.text.startsWith('Intro')&&r.text.endsWith('conclusion')&&r.partial)
 assert.ok(new TextEncoder().encode(r.text).length<=16000)
 assert.equal(prepare(full).partial,false)
})
test('one reservation precedes any inference, replay and blocked calls cannot spend',async()=>{
 const calls=[]
 const process=state=>processReview({transcript:full,partial:false},{
 reserve:async()=>{calls.push('reserve');return state},
 generate:async()=>{calls.push('generate');return {actual:200,output:input}},
 finish:async v=>{calls.push(v)}
 })
 await process(false)
 assert.deepEqual(calls,['reserve'])
 await process(true)
 assert.deepEqual(calls.slice(1,3),['reserve','generate'])
 assert.equal(calls[3].actual,200)
 assert.equal(calls[3].review.summary.text,'Pricing requested.')
})
test('malformed or ambiguous AI results never send again or invent cost',async()=>{
 for(const actual of [null,52]){
 let result,n=0
 await processReview({transcript:full},{reserve:async()=>true,generate:async()=>{
 n++
 if(actual===null)throw Error('timeout')
 return {actual,output:null}
 },finish:async data=>{result=data}})
 assert.equal(n,1)
 assert.equal(result.actual,actual)
 assert.equal(result.review,null)
 }
})
