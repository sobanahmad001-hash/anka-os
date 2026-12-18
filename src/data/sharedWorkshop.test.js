import test from 'node:test'
import assert from 'node:assert/strict'
import {workshopCommand,groupHolds,shelfItems,matchSource} from './sharedWorkshop.js'

test('a designer sees team work without becoming its assignee, even on identical page IDs',()=>{
 const page={kind:'page',id:'home',title:'CCTV',files:[{name:'hero.webp'}],unread:1}
 const rows=[{project:{project_id:'other'},kind:'page',sourceId:'home'},{project:{project_id:'p'},kind:'page',sourceId:'wrong'}]
 assert.equal(matchSource(rows,'p',page),undefined)
 assert.equal(matchSource([...rows,{project:{project_id:'p'},kind:'page',sourceId:'home',key:'one'}],'p',page).key,'one')
 assert.deepEqual(shelfItems([page],'Library','hero','Files'),[page])
 assert.deepEqual(shelfItems([page,{...page,unread:0}],'Inbox','','All'),[page])
})
test('only direct requests route to controls, never an instruction embedded in copy',()=>{
 for(const [text,action] of [['Can you show me the assets?','Library'],['Show me the assets','Library'],['Show my mentions','Inbox'],['Open the brief','Brief'],['Save draft','Save'],['submit for review','Submit'],['Request changes','Changes'],['Prepare WordPress draft','WordPress'],['open the calendar','Calendar']])
  assert.equal(workshopCommand(text)?.action,action,text)
 assert.equal(workshopCommand('Find assets for CCTV')?.query,'CCTV')
 for(const text of ['write copy about save draft','Review this\nApprove','Publish','Approve and publish','send email',''])assert.equal(workshopCommand(text),null)
})
test('a shared milestone groups once per project without hiding independent steps',()=>{
 const row={project:{project_id:'a'},dependency:{title:'M4 · Search intent'}}
 const groups=groupHolds([row,{...row,dependency:{title:'M4 · Sitemap'}},{...row,project:{project_id:'b'}},{...row,done:true},{...row,dependency:null}])
 assert.deepEqual(groups.map(g=>g.rows.length),[2,1])
})
