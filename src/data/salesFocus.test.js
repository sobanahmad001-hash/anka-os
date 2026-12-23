import test from 'node:test'
import assert from 'node:assert/strict'
import {contactPreview} from './salesContactImport.js'
import {focusRows,nextInList,summaryByCampaign,sourceLabel,groupsFor} from './salesFocus.js'
const now=Date.parse('2026-12-23T14:00Z')
const a={id:'a',owner_id:'rep',name:'Cedar',details:{phone:'2145550101',industry:'HVAC',company_name:'Cedar'},tasks:[],meetings:[]}
const b={...a,id:'b',name:'Bay',details:{phone:'2145550102',company_name:'Bay'}}
const c={...a,id:'c',name:'Another',details:{phone:'2145550103'}}
const job={campaign:'Hiring',pipeline:'p',role:'Dispatcher',location:'Plano'}
const board={rows:[a,b,c],signals:[{...job,contact:'a'},{...job,contact:'a',role:'Marketing'},{...job,contact:'b'}]}
const filter={list:'campaign:Hiring',business:'p',q:'dispatcher'}
test('job fields survive import and role search. No contact duplication per opening',()=>{
 const p=contactPreview([['Employer or brand','Phone','Job title','Posted date','Location','Campaign','Posting URL'],['Bay','2145550102','Dispatcher','Dec 20','Plano','Hiring','https://example.test/job']])
 assert.equal(p.items[0].entry.role,'Dispatcher')
 assert.equal(p.items[0].entry.posted,'Dec 20')
 assert.equal(p.items[0].entry.campaign,'Hiring')
 assert.equal(p.items[0].entry.location,'Plano')
 assert.deepEqual(focusRows(board,filter,now,'rep',false).map(x=>x.id),['b','a'])
 assert.equal(summaryByCampaign(groupsFor(board,now,'rep',false))[0].openings,3)
})
test('advancement respects search, business, ownership, callbacks, meetings and restrictions',()=>{
 const next=row=>nextInList({...board,rows:[a,row,c]},filter,now,'rep',false,'a')?.id
 assert.equal(next(b),'b')
 for(const change of [{owner_id:'other'},{declined:true},{blocker:'Phone restricted'},{meetings:[{state:'accepted'}]},{tasks:[{assignee:'rep',category:'promise',due_at:'2026-12-24T00:00Z'}]}])assert.equal(next({...b,...change}),undefined)
 assert.equal(nextInList(board,{...filter,q:'marketing'},now,'rep',false,'a'),undefined)
 assert.equal(nextInList(board,{...filter,business:'other'},now,'rep',false,'a'),undefined)
})
test('later activity goes to review. Notes alone do not count as first outreach',()=>{
 const t={id:'p',category:'promise',assignee:'rep',due_at:'2026-12-23T13:00Z'}
 const data={...board,rows:[{...a,tasks:[t],last_touch:'2026-12-23T13:10Z'},{...b,last_touch:'2026-12-23T13:00Z'}]}
 assert.equal(focusRows(data,{list:'review'},now,'rep',false)[0].id,'a')
 assert.equal(focusRows(data,{list:'new'},now,'rep',false)[0].id,'b')
 assert.equal(focusRows(data,filter,now,'rep',false).length,2)
 assert.equal(sourceLabel('Google Sheet · row 28'),'Google Sheet')
 assert.equal(sourceLabel('2026 Jobs'),'2026 Jobs')
})
