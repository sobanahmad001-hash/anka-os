import * as workshop from './teamWorkshop.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import React,{act,createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as navigation from './teamNavigation.js'
import * as queue from './teamQueue.js'

test('team shell switches roles, opens source-linked work, scopes messages and closes revoked work',async t=>{
  const env=mountedEnvironment()
  const previous={document:globalThis.document,window:globalThis.window,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  let poll,wide=true
  Object.assign(env.window,{setInterval:fn=>{poll=fn},clearInterval(){},matchMedia:()=>({matches:wide,addEventListener(){},removeEventListener(){}})})
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const user={id:'contributor',app_metadata:{}}
  const project={project_id:'p',project_name:'Fixture',lanes:['content','design','marketing'],writers:[],
    designs:[{kind:'project_task',id:'task',source_kind:'page',source_id:'home',title:'Design the page',assignee:user.id}],
    cards:[{kind:'project_task',id:'post',title:'January post',assignee:user.id}]}
  let projects=[project]
  let denied=0,remote='sales',switches=0
  const supabase={auth:{async getUser(){return {data:{user:{...user,app_metadata:{...user.app_metadata,workspace_scope:remote}}}}}},rpc(name,args){
    if(name==='sphere_manager_workspace'){
      assert.deepEqual(args,{p_workspace:'design'})
      switches++;remote='design';denied=0
      return Promise.resolve({data:'design'})
    }
    if(name==='sphere_card_context')return Promise.resolve({data:{brand:{version:1,guide:'Pilot typography',frames:[]},
      ...(args.p_kind==='page'?{page:{title:'Design the page',targets:[],mode:'undecided'},file:'Example',version:'2',frames:{desktop:'1:1',mobile:'1:2'}}:{})}})
    assert.equal(name,'my_team_queue')
    return {abortSignal:async()=>denied?{status:denied,error:{code:denied===403?'42501':'OTHER'}}:{data:projects}}
  }}
  const modules={
    '../data/teamWorkshop.js':workshop,
    '../components/DesignerWorkspace.jsx':({children,designProject})=>createElement('section',{'aria-label':'Designer guide'},designProject.project_name,children),
    '../components/GuidedWorkspace.jsx':({children})=>createElement('section',{'aria-label':'Guided project work'},children),
    '../components/TeamWorkshop.jsx':({open,rows})=>createElement('button',{onClick:()=>open(rows[0].key)},'Start today'),
    './SalesDelivery.jsx':{Inbox:()=>null},
    '../hooks/workTools.js':{WorkTools:React.createContext({}),FileRecovery:React.createContext(null)},
    '../data/teamNavigation.js':navigation,
    '../hooks/useWorkingDraft.js':{clearWorkingDrafts(){}},
    '../components/LegacySource.jsx':()=>'Original record',
    '../components/SphereDeliveryEvidence.jsx':()=>null,
    '../components/TeamHandoffs.jsx':()=>null,
    '../components/TeamViews.jsx':()=>null,
    '../components/TeamOverview.jsx':()=>null,
    react:React,'../data/teamQueue.js':queue,'../lib/supabase':{supabase},'../context/AuthContext':{useAuth:()=>({user})},
    '../components/ProjectRoleWork.jsx':{Brief:({id})=>'Editing '+id},
    '../components/MarketingManagerProjects.jsx':{MarketingManagerProjects:()=>'Create a project'},
    '../components/TeamCollaboration.jsx':({projectId,kind,sourceId})=>[projectId,kind,sourceId].join('/'),
    '../components/TeamMarketingDelivery.jsx':()=>'Delivery controls',
    '../components/AssignedDesignCard.jsx':({item})=>'Assigned design '+item.id,
    '../components/ProjectDesignerWorkshop.jsx':()=>null,
  }
  const hr={exports:{}}
  const hrCode=transformSync(readFileSync(new URL('../components/MyHR.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
  new Function('module','exports','React',hrCode)(hr,hr.exports,React)
  modules['../components/MyHR.jsx']=hr.exports
  const code=transformSync(readFileSync(new URL('../apps/TeamWorkspace.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code
  const mod={exports:{}}
  new Function('require','module','exports','React',code)(id=>modules[id],mod,mod.exports,React)
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]
  const click=label=>act(async()=>props(elements(env.container,'button').find(b=>b.textContent.includes(label))).onClick())
  const render=(key,workshops=true)=>act(async()=>root.render(createElement(mod.exports.default,{key,workshops})))
  await render('standard',false)
  assert.doesNotMatch(env.container.textContent,/New chat|Start today|Work chat|Workshop/)
  await click('Design the page')
  assert.match(env.container.textContent,/Assigned design task/)
  assert.match(env.container.textContent,/Copy AI brief/)
  assert.doesNotMatch(env.container.textContent,/Workshop for this assignment/)
  await click('Back to queue')
  await act(async()=>props(elements(env.container,'select')[0]).onChange({target:{value:'studio'}}))
  await click('January post')
  assert.match(env.container.textContent,/Editing post/)
  assert.match(env.container.textContent,/Delivery controls/)
  projects=[]
  await act(async()=>poll())
  assert.doesNotMatch(env.container.textContent,/January post|Editing post|Delivery controls/)
  projects=[project]
  await act(async()=>root.render(null))

  await render('contributor')
  assert.match(env.container.textContent,/My HR/)
  assert.match(env.container.textContent,/My payslips/)
  await click('Start today')
  assert.match(env.container.textContent,/Workshop for this assignment/)
  assert.equal(elements(env.container,'button').filter(b=>b.textContent==='Workshop').length,1)
  assert.doesNotMatch(env.container.textContent,/Design queue/)
  await click('My Queue')
  assert.match(env.container.textContent,/My Design Queue/)
  await click('Workshop')
  assert.match(env.container.textContent,/p\/page\/home/)
  await click('Design the page')
  await click('Brief')
  assert.match(env.container.textContent,/Pilot typography/)
  assert.match(env.container.textContent,/desktop ↗/)
  await click('Design the page')
  assert.match(env.container.textContent,/Assigned design task/)
  assert.match(env.container.textContent,/p\/page\/home/)
  assert.doesNotMatch(env.container.textContent,/Delivery controls/)
  await act(async()=>props(elements(env.container,'select')[0]).onChange({target:{value:'studio'}}))
  await click('Work chat')
  assert.match(env.container.textContent,/p\/project_task\/post/)
  assert.doesNotMatch(env.container.textContent,/desktop ↗/)
  await click('January post')
  assert.match(env.container.textContent,/Editing post/)
  assert.match(env.container.textContent,/Delivery controls/)
  assert.match(env.container.textContent,/p\/project_task\/post/)
  projects=[]
  await act(async()=>poll())
  assert.doesNotMatch(env.container.textContent,/January post|Editing post|Delivery controls/)
  user.app_metadata.marketing_manager=true
  await render('new-manager')
  await click('Projects')
  assert.match(env.container.textContent,/Create a project/)
  projects=[{...project,lanes:['manager','content','marketing'],cards:[{...project.cards[0],ready:true,revision:0}]}]
  await act(async()=>poll())
  await click('Design queue')
  assert.match(env.container.textContent,/No design assignments yet/)
  projects=[{...projects[0],pipeline:{next:'Review brand direction',figma_linked:false},design_queue:[
    {id:'creative',source_kind:'project_task',source_id:'post',title:'Carousel visuals',assignee:'Test designer',state:'assigned'}]}]
  await act(async()=>poll())
  assert.match(env.container.textContent,/Review brand direction/)
  assert.match(env.container.textContent,/Figma file not linked/)
  assert.match(env.container.textContent,/Test designer/)
  await click('Carousel visuals')
  assert.match(env.container.textContent,/p\/project_task\/post/)
  await click('Workshop')
  assert.match(env.container.textContent,/p\/project_task\/post/)
  await click('January post')
  assert.match(env.container.textContent,/Assignment & deadline/)
  await click('Approvals')
  await click('January post')
  assert.match(env.container.textContent,/Assignment & deadline/)
  // The first plan and the editor both start at revision zero. Neither should
  // be duplicated when the status warning appears or a refresh arrives.
  for (const copy_number of [2,3]) {
    projects=[{...projects[0],cards:[{...projects[0].cards[0],copy_number}]}]
    await act(async()=>poll())
    assert.equal(elements(env.container,'summary').filter(n=>n.textContent.includes('Assignment & deadline')).length,1)
    assert.match(env.container.textContent,/This work has changed/)
    await click('Reopen & compare')
    assert.doesNotMatch(env.container.textContent,/This work has changed/)
  }
  wide=false
  await render('phone')
  await click('Workshop')
  assert.match(env.container.textContent,/p\/project_task\/post/)
  const thread=()=>elements(env.container,'aside').find(n=>props(n)['aria-label']==='Work conversation')
  assert.equal(props(thread()).hidden,false)
  await click('Review work')
  assert.equal(props(thread()).hidden,true)
  await click('Chat')
  assert.equal(props(thread()).hidden,false)
  await click('← Assignments')
  assert.equal(thread(),undefined)
  await click('January post')
  assert.equal(props(thread()).hidden,false)
  projects=[{...projects[0],cards:[]}]
  await act(async()=>poll())
  assert.doesNotMatch(env.container.textContent,/p\/project_task\/post/)
  await click('Workshop')
  assert.match(env.container.textContent,/p\/workshop_manager\//)
  user.app_metadata={workspace_scope:'design',marketing_manager:true,sphere_sales_switch:true}
  denied=403
  await render('cross-device')
  assert.match(env.container.textContent,/This account is using Sales/)
  assert.doesNotMatch(env.container.textContent,/p\/workshop_manager\//)
  assert.equal(switches,0)
  env.window.confirm=()=>false
  await click('Return to Sphere')
  assert.equal(switches,0)
  env.window.confirm=()=>true
  await click('Return to Sphere')
  assert.equal(switches,1)
  assert.doesNotMatch(env.container.textContent,/This account is using Sales/)
  denied=403
  await act(async()=>poll())
  assert.match(env.container.textContent,/Check your Sphere access/)
  assert.doesNotMatch(env.container.textContent,/Return to Sphere/)
  denied=401
  await act(async()=>poll())
  assert.match(env.container.textContent,/session expired/)
  denied=500
  await act(async()=>poll())
  assert.match(env.container.textContent,/Check your connection/)
  assert.equal(switches,1)
})

test('chat respects the current queue, last pending selection and readiness',()=>{
 const item={key:'one',project:{intake:'plan'},blocked:true,dependency:{title:'M1'}}
 const ready={key:'two',project:{intake:'active'},actionable:true}
 const other={key:'three',project:{intake:'active'},actionable:true}
 assert.equal(navigation.defaultConversation([item,ready,other]).key,'two')
 assert.equal(navigation.defaultConversation([item,ready,other],'three').key,'three')
 assert.equal(navigation.defaultConversation([item],'lost').key,'one')
 assert.equal(navigation.defaultConversation([{...ready,done:true},other],'two').key,'three')
 assert.equal(navigation.defaultConversation(['direct','inventory','legacy','done'].map(k=>({...ready,[k]:true}))),undefined)
})

test('manager oversight shows each handoff once and retains standalone design statuses',()=>{
  const p={project_id:'a',design_queue:[{id:'design',source_id:'one',source_kind:'page',title:'Page',assignee:'Designer'},
    {id:'two',title:'Identity',state:'completed'}]}
  const row={key:'linked',project:p,kind:'page',sourceId:'one',card:{needs_design:true},dependency:{title:'Approve copy'}}
  const items=queue.managerDesignRows(p,[row,{...row,key:'other',project:{project_id:'b'}}])
  assert.deepEqual(items.map(x=>[x.title,x.state,x.key]),[['Page','Approve copy','linked'],['Identity','completed',undefined]])
})
