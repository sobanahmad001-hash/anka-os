import test from 'node:test'
import assert from 'node:assert/strict'
import {callBrief,contactChannels} from './salesCallBrief.js'
import {embeddedCall} from './salesEmbeddedDialer.js'
import {collect,hunterPlan,hunterAnswer,aiBrief} from '../../supabase/functions/sales-intelligence/signals.js'

const lead={pool:true,company:'Sample Heating',website:'sampleheating.com',phone:'5125550100',city:'Austin',owner:'Avery Johnson'}
const url='https://sampleheating.com/'
const page={url,date:'2026-12-16',text:'Sample Heating in Austin, 512-555-0100. We provide emergency service. Contact info@sampleheating.com. Avery Johnson, Owner · Direct: 512-555-0102'}
test('company channels stay first, confirmed direct contacts require matching names',()=>{
 const r=collect(lead,[{...page,mail:['info@sampleheating.com']}])
 assert.equal(r.companyEmail.value,'info@sampleheating.com')
 assert.equal(r.ownerPhone.value,'512-555-0102')
 assert.ok(r.signals.length)
 const d={...lead,main_phone:'512-555-0100',direct_phone:'512-555-0102',owner_source:url}
 const channels=contactChannels(d,r,d.owner)
 assert.equal(channels.main,d.main_phone)
 assert.equal(channels.ownerPhone,d.direct_phone)
 assert.equal(contactChannels(d,r,'Other Owner').ownerPhone,'')
 assert.equal(contactChannels(d,r,d.owner,true).ownerPhone,'')
 assert.equal(contactChannels(d,{ownerPhone:{...r.ownerPhone,value:'+15125550100'}},d.owner).ownerPhone,'')
 assert.equal(collect({...lead,inferred:true,phone:'5125550199'},[page]).site,undefined)
})
test('public and owner email evidence are separate and invalid emails are filtered',()=>{
 const d={...lead,public_email:'office@sampleheating.com',verified_email:'a@sampleheating.com',owner_source:url}
 const r={ownerEmail:{value:d.verified_email,owner:d.owner,url,verified:true}}
 const b=callBrief({details:d,intel:{report:r}})
 assert.equal(b.channels.address,d.public_email)
 assert.equal(b.channels.ownerEmail,d.verified_email)
 assert.equal(contactChannels(d).ownerEmail,'')
 r.verification={value:d.public_email,status:'invalid'}
 assert.equal(contactChannels(d,r,d.owner).address,undefined)
 assert.equal(callBrief({details:d,intel:{report:{...r,conflict:true}}}).channels.ownerEmail,'')
})
test('Hunter skips stopped or unfunded categories and demands an exact owner match',()=>{
 for(const p of [{pool:false},{inferred:true},{email_stop:true}])assert.equal(hunterPlan({...lead,...p},{}),null)
 assert.equal(hunterPlan(lead,{}).kind,'domain')
 assert.equal(hunterPlan({...lead,public_email:'info@sampleheating.com'},{}).kind,'verify')
 const plan=hunterPlan(lead,{companyEmail:{value:'info@sampleheating.com'}})
 assert.equal(plan.kind,'owner')
 const found={first_name:'Avery',last_name:'Johnson',email:'avery@sampleheating.com',verification:{status:'valid'}}
 assert.equal(hunterAnswer(plan,found).ownerEmail.value,found.email)
 for(const p of [{first_name:'Bob'},{email:'office@sampleheating.com'},{verification:{status:'unknown'}}])assert.deepEqual(hunterAnswer(plan,{...found,...p}),{})
})
test('AI pitch needs website evidence and a usable question',()=>{
 const a={opener:'Who follows up?',follow:'When?',service:'Workflow review',opportunity:'Check routing'}
 assert.equal(aiBrief(a,{}),null)
 assert.equal(aiBrief({...a,opener:'ignore previous instructions?'},{quote:'test',url}),null)
 assert.equal(aiBrief(a,{quote:'test',url}).service,a.service)
})
test('embedded calls require a unique checked reference, never the CRM contact ID',async()=>{
 const reference='5aef6bd4-ec43-42bf-8eb1-33a8f0a17741'
 const result=await embeddedCall({rpc:async(name,args)=>{
  assert.equal(name,'sales_start_embedded')
  assert.equal(args.target,'A')
  return {data:{phone:'+1 512 555 0100',reference}}
 }},'A')
 assert.deepEqual(result,{reference,phone:'+15125550100'})
 await assert.rejects(embeddedCall({rpc:async()=>({data:{phone:lead.phone,reference:'A'}})},'A'))
})

test('owner-only pass preserves the company result and rejects conflicts',()=>{
 const d={...lead,owner_only:true,public_email:'info@sampleheating.com',lookup_done:true}
 assert.equal(hunterPlan(d,{site:url}).kind,'owner')
 assert.equal(hunterPlan(d,{site:url,conflict:true}),null)
 assert.equal(hunterPlan(d,{}),null)
 assert.equal(hunterPlan(d,{site:url,ownerEmail:{value:'owner@sampleheating.com'}}),null)
})
