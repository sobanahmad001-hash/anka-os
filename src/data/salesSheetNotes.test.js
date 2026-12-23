import test from 'node:test'
import assert from 'node:assert/strict'
import {contactPreview,runContactImport} from './salesContactImport.js'
import {parseProspects} from './salesProspects.js'
import {signedBody} from './salesConversations.js'
test('sign messages once, keep drafts intact and allow no signature',()=>{
 const sig='Avery\nSales'
 assert.equal(signedBody('Hello',sig),'Hello\n\n'+sig)
 assert.equal(signedBody('Hello\n\n'+sig,sig),'Hello\n\n'+sig)
 assert.equal(signedBody('Hello',''),'Hello')
 assert.equal(signedBody('   ',sig),'   ')
 assert.equal(signedBody('Hello Avery','Avery'),'Hello Avery\n\nAvery')
})
test('separate imported notes from company context and combine multiple note columns',()=>{
 const p=contactPreview([['Name','Email','Notes','Comments','Remarks','Status'],['A','a@example.org','Call\nafter lunch','Front desk','Front desk','New']])
 assert.equal(p.error,'')
 assert.equal(p.items[0].entry.sheet_note,'Call\nafter lunch\nFront desk')
 assert.equal(p.items[0].entry.brief,'Status: New')
 const r=contactPreview([['Email','Note'],['a@example.org','Existing only']])
 assert.equal(r.items[0].entry.name,'')
 assert.equal(r.items[0].entry.sheet_note,'Existing only')
 assert.equal(contactPreview([['Name','Email','Notes'],['A','a@example.org','x']],'',{sheet_note:-1}).items[0].entry.sheet_note,'')
})
test('pool uploads retain notes alongside separate evidence',()=>{
 const [p]=parseProspects([['Company','Notes','Remarks','Research'],['A','Note one','Note two','Independent']],{source:'Other',source_url:'https://example.org',source_date:'2026-01-01'})
 assert.equal(p.sheet_note,'Note one\nNote two')
 assert.equal(p.research,'Independent')
})
test('counts distinguish notes-only matches across batches from new contacts and skips',async()=>{
 const rows=Array.from({length:9},(_,i)=>({row:i+2,entry:{}}))
 const r=await runContactImport(rows,async entries=>({data:{added:0,noted:entries.length,skipped:0}}))
 assert.equal(r.noted,9)
 assert.equal(r.added,0)
 assert.equal(r.next,9)
})
