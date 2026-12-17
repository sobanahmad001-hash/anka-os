import {test} from 'node:test'
import assert from 'node:assert/strict'
import {discoveryGaps,discoverySaved,openingPanel,questions,proposedPlan,missing,proposeSummary,researchPrompt,applyResearch,schedule,canBatch,pageProgress,createTemplates} from './sphereProduction.js'

const page=(id,path)=>({id,title:id,page:{path,mode:'targets'},kind:'page',requiresDesign:true})
const site={services:[{id:'website'},{id:'organic'}],name:'Example',cards:[page('about','/about/'),page('service','/service/'),page('home','/')]}
test('discover partial answers and distinguish proposals from confirmed information',()=>{
 const draft=proposedPlan(site)
 assert.equal(questions.length,14)
 assert.deepEqual(draft.models,['home','service'])
 assert.equal(missing(draft).length,4)
 draft.answers.goal='Get enquiries'
 draft.status.goal='Confirmed'
 const next=applyResearch(draft,JSON.stringify({answers:{goal:'Override',need:'Trust',secret:'x'},sources:{need:'Public review'},foundation:{Vision:'Some day'}}))
 assert.deepEqual(next.answers,{name:'Example',goal:'Get enquiries',need:'Trust'})
 assert.equal(next.status.need,'Proposed')
 assert.equal(next.foundation.Vision,'Some day')
 assert.match(proposeSummary(next),/Get enquiries/)
 assert.doesNotMatch(proposeSummary(next),/Trust/)
 assert.equal(applyResearch(next,'incomplete').answers.goal,'Get enquiries')
 assert.match(researchPrompt(next,site,true),/Cite URL/)
 assert.match(researchPrompt(next,site,false),/supplied evidence only/)
})
test('website scope and parallel research use service-specific schedules',()=>{
 const d=proposedPlan(site)
 d.start='2026-02-27'
 const schedule1=schedule(site,d)
 assert.equal(schedule1.find(i=>i.key===4).due,'2026-03-03')
 assert.ok(schedule1.find(i=>i.key===3).due>schedule1.find(i=>i.key===4).due)
 assert.deepEqual(schedule(site,{...d,tracks:['organic']}).map(i=>i.key),[1,2,3,'Calendar and performance'])
})
test('30 new pages skip duplicate paths and preserve existing inventory even without a writer',()=>{
 const source={pages:[{slug:'/about/'}]},plan={items:[{slug:'/contact/'}]}
 const paths=Array.from({length:30},(_,i)=>'/test-'+i+' | Service '+i)
 const items=createTemplates(plan,source,'website',[...paths,'/TEST-0/','/about','contact'].join('\n'),'2026-12-17','writer')
 assert.equal(items.length,30)
 assert.equal(items[29].assignee,'writer')
 assert.equal(items[0].title,'Service 0')
 assert.equal(items[29].due,'2026-12-30')
 assert.equal(createTemplates({items:[]},source,'creative','','2026-12-17','')[1].depends_on,0)
 assert.equal(createTemplates({items:[]},source,'organic','','2026-12-17','').length,3)
})
test('M6 uses the exact current staged version with an independent release step',()=>{
 const base={...page('p','/'),version:'v',ready:true,copy:true,approved:true,stage:'release',
 delivery:{package:'v2',source:'s',stage:'release',approved:true,qa:true,accepted:true,seoMatches:true,build:'build',current:true,
 check:{widths:Array(6).fill({issues:0})}}}
 assert.equal(canBatch(base),true)
 assert.match(pageProgress(base),/M6/)
 assert.match(pageProgress(base,{6:{p:{package:'v2',source:'s'}}}),/M7/)
 assert.match(pageProgress(base,{6:{p:{package:'v1',source:'s'}}}),/M6/)
 assert.match(pageProgress({...base,stage:'verified'}),/monitor/)
 for(const changes of [{stage:'qa'},{client:true},{approved:false},{qa:false},{accepted:false},{check:null},{check:{widths:[{issues:1}]}},
   {site:{current:false}},{hold:true},{current:false},{seoMatches:false},{stage:'verified'},{stage:'reconcile'}])
  assert.equal(canBatch({...base,delivery:{...base.delivery,...changes}}),false)
 assert.equal(canBatch({...base,dependency:'Waiting'}),false)
 assert.equal(canBatch({...base,visualWait:'M5'}),false)
})
test('a page always exposes its next responsible action',()=>{
 const c=page('p','/path')
 assert.match(pageProgress(c),/Assign writer/)
 assert.match(pageProgress({...c,writer:'writer'}),/Prepare copy/)
 assert.match(pageProgress({...c,version:'v',ready:true}),/Review wording/)
 assert.match(pageProgress({...c,version:'v',ready:true,copy:true,visualWait:'M3'}),/M3/)
 assert.match(pageProgress({...c,version:'v',ready:true,copy:true}),/Design and review/)
 assert.match(pageProgress({...c,stage:'hold'}),/Hold/)
})

test('new and partial projects open discovery, active projects retain the milestone shortcut',()=>{
 const d=proposedPlan(site)
 assert.equal(openingPanel(site,true),0)
 assert.equal(discoverySaved(site),false)
 assert.equal(discoveryGaps(d).length,6)
 const draft=applyResearch(d,JSON.stringify({answers:{offers:'Repairs',audience:'UK homeowners',goal:'Bookings',limits:'No phone'}}))
 draft.approver='Reviewer'
 draft.summary='Help homeowners request a visit online.'
 const s={...site,draft}
 assert.equal(discoverySaved(s),true)
 assert.equal(openingPanel(s,true),0)
 for(const status of ['Unknown','Conflicting',undefined,'invalid']){
  assert.equal(discoverySaved({...s,draft:{...draft,status:{...draft.status,goal:status}}}),false)
 }
 assert.equal(discoverySaved({...s,draft:{...draft,summary:'  short   '}}),false)
 assert.equal(discoverySaved({...s,draft:{...draft,approver:'  '}}),false)
 assert.equal(openingPanel({...s,decisions:{1:{revision:2}}},true),2)
 assert.equal(openingPanel({...s,decisions:{1:{revision:2}}},false),0)
})
