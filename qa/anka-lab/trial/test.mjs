import {spawn} from 'node:child_process'
import assert from 'node:assert/strict'
import {runOnce} from './once.mjs'
import {pricing,verifyProtection,verifyDispatch,validateRequest} from './policy.mjs'
const owner='operator'
const env={name:'anka-lab',protection_rules:[{type:'required_reviewers',reviewers:[{type:'User',reviewer:{login:owner}}]}],deployment_branch_policy:{custom_branch_policies:true}}
const rules={total_count:1,branch_policies:[{name:'main',type:'branch'}]}
verifyProtection(env,rules,owner)
assert.throws(()=>verifyProtection(env,rules,'other'))
assert.throws(()=>verifyProtection({...env,protection_rules:[]},rules,owner))
assert.throws(()=>verifyProtection(env,{...rules,total_count:2},owner))
assert.throws(()=>verifyProtection(env,{...rules,branch_policies:[{name:'main',type:'tag'}]},owner))
const dispatch={GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_ACTOR:owner,GITHUB_TRIGGERING_ACTOR:owner,GITHUB_REPOSITORY:owner+'/anka-os',GITHUB_REPOSITORY_OWNER:owner,GITHUB_EVENT_NAME:'workflow_dispatch',ANKA_TRIAL_CONFIRM:'ONE DRAFT'}
verifyDispatch(dispatch)
for(const k of Object.keys(dispatch))assert.throws(()=>verifyDispatch({...dispatch,[k]:'denied'}))
const clock=Date.parse(pricing.verified_at)+1000
// Simulate a fresh catalog on every future offline test run without relaxing the live expiry.
const fixed='globalThis.Date=class extends Date{constructor(...args){super(...(args.length?args:['+clock+']))}static now(){return '+clock+'}}'
const child=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(fixed),'trial/child.mjs'],{env:{PATH:process.env.PATH},stdio:['pipe','pipe','inherit']})
let calls=0
const realClock=Date.now
Date.now=()=>clock
try{
 const receipt=await runOnce(child,async request=>{
   assert.equal(++calls,1)
   assert.throws(()=>validateRequest({...request,tools:[{}]}))
   assert.throws(()=>validateRequest({...request,model:'other'}))
   assert.throws(()=>validateRequest({...request,input:'x'.repeat(9999)}))
   assert.throws(()=>validateRequest(request,clock+31*86400000))
   return {status:'completed',service_tier:'default',model:request.model,id:'fake-receipt',
     usage:{input_tokens:480,output_tokens:220,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},
     output:[{type:'message',content:[{type:'output_text',text:'{"copy":"Fold a paper bird.","cta":"Request an outline"}'}]}]}
 })
 assert.equal(receipt.microUSD,158)
 assert.equal(calls,1)
 console.log('PASS Isolated trial transport, approvals, replay and pricing checks · simulated')
}finally{Date.now=realClock}
