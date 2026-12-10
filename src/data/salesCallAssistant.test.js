import test from 'node:test'
import assert from 'node:assert/strict'
import {boundedPosition,contactReply} from './salesCallAssistant.js'
test('call preparation uses the selected record, unfinished tasks and explicitly supplied notes',()=>{
 const contact={name:'Sam',details:{company_name:'Fixture HVAC',phone:'555-0100'}}
 assert.match(contactReply('Call brief',contact,[],[],'Asked for a callback'),/Fixture HVAC[\s\S]*555-0100[\s\S]*Asked for a callback/)
 assert.equal(contactReply('Open follow-ups',contact,[],[{title:'Closed',completed_at:'2020'},{title:'Call tomorrow'}]),'Call tomorrow')
 assert.equal(contactReply('Recent activity',contact,[{kind:'Call',summary:'Left voicemail'}]),'Call · Left voicemail')
 assert.match(contactReply('Call brief',null,[],[],'A new lead'),/A new lead/)
 assert.match(contactReply('Estimate their revenue',contact),/Web audits are a later capability/)
})
test('the assistant stays within the available viewport',()=>{
 assert.deepEqual(boundedPosition(999,-40,380,500,390,844),{left:10,top:0})
 assert.deepEqual(boundedPosition(20,900,380,500,1440,900),{left:20,top:400})
})
