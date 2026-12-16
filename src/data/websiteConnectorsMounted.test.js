import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {normalizeOrganizationMemberships} from './organizationScope.js'
import {createRoot} from 'react-dom/client'
import {renderToStaticMarkup} from 'react-dom/server'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'

function component(file, imports) {
  const source=readFileSync(new URL('../components/'+file,import.meta.url),'utf8')
  const {code}=transformSync(source,{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'})
  const module={exports:{}}
  new Function('require','module','exports','React',code)(name=>imports[name],module,module.exports,React)
  return module.exports
}
const elements=node=>[node,...node.childNodes.flatMap(elements)]
const reactProps=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]||{}
const project={id:'project-one',name:'Example',organization_id:'8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25'}
const workspace={project,engagement:{id:'engagement-one'}}

test('a manager connects Facebook before creating a calendar entry and reopens the same project Page',async t=>{
  const env=mountedEnvironment()
  const old=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT'].map(k=>[k,globalThis[k]]))
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  let account=null
  const writes=[]
  const client={
    rpc:async(name,args)=>{
      assert.equal(name,'project_marketing_publishing_connection')
      assert.deepEqual(args,{p_org:project.organization_id,p_project:project.id})
      return {data:{project_id:project.id,can_connect:true,account}}
    },
    functions:{invoke:async(name,{body})=>{
      assert.equal(name,'marketing-delivery')
      writes.push(body.action)
      assert.deepEqual(body,{action:'connect',project:project.id,org:project.organization_id,pageId:'123',token:'test-page-token'})
      account={name:'Fixture Page',page_id:'123'}
      return {data:{pageId:'123',name:account.name}}
    }}
  }
  const Panel=component('ProjectMarketingConnection.jsx',{react:React,'../lib/supabase.js':{supabase:client}}).default
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,old)})
  const render=key=>act(async()=>root.render(React.createElement(Panel,{key,project,initiallyOpen:true})))
  await render('open')
  const form=elements(env.container).find(n=>n.tagName==='FORM')
  const fields={pageId:{value:'123'},token:{value:'test-page-token'}}
  await act(async()=>reactProps(form).onSubmit({preventDefault(){},currentTarget:{elements:fields}}))
  assert.equal(fields.token.value,'')
  assert.match(env.container.textContent,/Connected to Fixture Page/)
  await render('reopen')
  assert.match(env.container.textContent,/Connected to Fixture Page/)
  assert.deepEqual(writes,['connect'])
})

test('Website connectors use the current project and only the supported organization can start new provisioning',()=>{
  const received={}
  const capture=kind=>props=>{received[kind]=props;return React.createElement('div',null,props.children)}
  const connector=component('WebsiteConnectors.jsx',{
    './DeliveryDesk.jsx':()=>null,
    './ProjectWordPressSetup.jsx':{__esModule:true,default:capture('wp')},
    './SearchConsole.jsx':{SearchConsoleSettings:capture('gsc')},
    './ProjectFigma.jsx':{__esModule:true,default:capture('figma')},
    './ProjectMarketingConnection.jsx':{__esModule:true,default:capture('facebook')},
    './WebsiteTracking.jsx':{WebsiteTrackingSettings:capture('daily')},
    'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children)}
  }).default
  const [membership] = normalizeOrganizationMemberships([{id:'team-owner',organization_id:project.organization_id,role:'system_owner',member_kind:'team',status:'active',organization:{id:project.organization_id,status:'active',name:'Anka'}}])
  const props={workspace,organizationId:project.organization_id,membership,actorId:'owner',initiallyOpenWordPress:true}
  const render=override=>renderToStaticMarkup(React.createElement(connector,{...props,...override}))
  assert.match(render({}),/websiteView=pages/)
  assert.equal(received.wp.engagementId,'engagement-one')
  assert.equal(received.wp.initiallyOpen,true)
  assert.equal(received.gsc.workspace.project.id,'project-one')
  assert.equal(received.gsc.canConnect,true)
  assert.equal(received.figma.project.id,project.id)
  assert.equal(received.facebook.project.id,project.id)
  assert.match(received.gsc.returnPath,/project-one\?tab=overview&settingsView=connectors&connector=gsc/)
  const other={...project,organization_id:'another-org'}
  render({workspace:{project:other},organizationId:other.organization_id})
  assert.equal(received.wp.canProvision,false)
  assert.equal(received.wp.membership,null)
  assert.equal(received.gsc.canChange,false)
  assert.equal(received.gsc.canConnect,false)
  render({membership:{...membership,role:'member'}})
  assert.equal(received.gsc.canConnect,false)
  assert.equal(received.gsc.canChange,false)
  assert.match(render({organizationId:'mismatched'}),/unavailable/)
})

test('opening Search Console reads the exact project property without bind or import',async t=>{
  const env=mountedEnvironment()
  const old=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const calls=[]
  const db={rpc:async(name,args)=>{calls.push({name,args});return {data:{revision:2,binding:'binding-id',site:'https://example.test/sub/',choices:[{connection:'first',site:'sc-domain:example.test',label:'Domain'},{connection:'second',site:'https://example.test/sub/',label:'Prefix'}]}}},functions:{invoke:()=>{throw Error('Unexpected provider action')}}}
  const {SearchConsoleSettings}=component('SearchConsole.jsx',{react:React,'../lib/supabase.js':{supabase:db}})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,old)})
  await act(async()=>root.render(React.createElement(SearchConsoleSettings,{workspace,canConnect:false,canChange:false,showBinding:true})))
  assert.deepEqual(calls,[{name:'gsc_settings',args:{p_org:project.organization_id,p_project:project.id}}])
  const nodes=elements(env.container)
  assert.match(nodes.find(n=>n.tagName==='SUMMARY').textContent,/https:\/\/example\.test\/sub\//)
  assert.equal(reactProps(nodes.find(n=>n.tagName==='SELECT')).value,'second')
  assert.ok(!nodes.some(n=>n.tagName==='BUTTON'&&n.textContent==='Connect Google read-only'))
  assert.equal(reactProps(nodes.find(n=>n.tagName==='BUTTON'&&n.textContent.includes('Import or resume'))).disabled,true)
})

test('switching accounts retains the bound property until exact Google verification succeeds',async t=>{
  const env=mountedEnvironment(),old=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT','sessionStorage'].map(key=>[key,globalThis[key]]))
  const items=new Map(),visits=[],calls=[]
  const original={binding:'binding',revision:4,site:'https://example.test/sub/',account:{connection:'old',email:'old@example.test',status:'authorizing'},choices:[{connection:'unrelated',site:'https://elsewhere.example/',email:'old@example.test'}]}
  let settings=original
  Object.assign(env.window,{location:{pathname:'/project',assign:value=>visits.push(value)}})
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:{getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)}})
  const db={rpc:async()=>({data:settings}),functions:{invoke:async(name,{body})=>{calls.push({name,body});if(name==='google-oauth')return{data:{authorize_url:'https://accounts.google.com/',connection_id:'candidate'}};if(body.action==='check')return {data:{site:original.site,start:'2026-09-01',end:'2026-12-01',rows:0}};return{data:{...settings,revision:5,account:{connection:'candidate',email:'new@example.test'}}}}}}
  const {SearchConsoleSettings}=component('SearchConsole.jsx',{react:React,'../lib/supabase.js':{supabase:db}})
  const root=createRoot(env.container),render=key=>React.createElement(SearchConsoleSettings,{key,workspace,canConnect:true,canChange:true,showBinding:true,returnPath:'/project'})
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,old)})
  const button=label=>elements(env.container).find(n=>n.tagName==='BUTTON'&&n.textContent===label)
  await act(async()=>root.render(render('first')))
  assert.equal(reactProps(elements(env.container).find(n=>n.tagName==='SELECT')).value,'')
  assert.equal(reactProps(button('Verify and bind property')).disabled,true)
  await act(async()=>reactProps(button('Check live Google access')).onClick())
  assert.equal(calls[0].body.binding,'binding');assert.equal(calls[0].body.action,'check')
  await act(async()=>reactProps(button('Switch Google account')).onClick())
  assert.equal(calls[1].body.project_id,project.id)
  assert.equal(calls[1].body.public_config.site_url,original.site)
  assert.equal(calls[1].body.connection_id,undefined)
  assert.match(calls[1].body.display_name,/^Example Search Console [a-f0-9-]{36}$/)
  assert.equal(visits.length,1)
  settings={...original,choices:[...original.choices,{connection:'candidate',email:'new@example.test',site:original.site}]}
  await act(async()=>root.render(render('callback')))
  assert.equal(calls.length,2)
  assert.equal(reactProps(elements(env.container).find(n=>n.tagName==='SELECT')).value,'candidate')
  await act(async()=>reactProps(button('Verify and bind property')).onClick())
  assert.deepEqual(calls[2].body,{action:'bind',org:project.organization_id,project:project.id,connection:'candidate',site:original.site,revision:4})
})

test('Google distinguishes domain properties from exact URL prefixes',()=>{
  const {googleProperty}=component('SearchConsole.jsx',{react:React,'../lib/supabase.js':{}})
  assert.equal(googleProperty(' Example.COM '),'sc-domain:example.com')
  assert.equal(googleProperty('sc-domain:example.com'),'sc-domain:example.com')
  assert.equal(googleProperty('https://example.com'),'https://example.com/')
  assert.equal(googleProperty('https://example.com/Shop/'),'https://example.com/Shop/')
  for(const bad of ['','ftp://example.com','https://name:pw@example.com','example.com/path','https://example.com/?test'])assert.equal(googleProperty(bad),'')
})

test('a pending Google account is visible only on the initiating project and user',async t=>{
  const env=mountedEnvironment(),old=Object.fromEntries(['window','document','IS_REACT_ACT_ENVIRONMENT','sessionStorage'].map(key=>[key,globalThis[key]]))
  const items=new Map(),calls=[]
  Object.assign(env.window,{location:{search:'',assign:()=>{}}})
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:{getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)}})
  const db={rpc:async()=>({data:{revision:0,choices:[{connection:'first',site:'https://example.com/',email:'one@example.com'},{connection:'other',site:'https://example.com/',email:'other@example.com'}]}}),functions:{invoke:async(name,{body})=>{calls.push(body);return{data:{authorize_url:'https://accounts.google.com/',connection_id:'first'}}}}}
  const {SearchConsoleSettings}=component('SearchConsole.jsx',{react:React,'../lib/supabase.js':{supabase:db}})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,old)})
  const mount=(id,actorId)=>act(async()=>root.render(React.createElement(SearchConsoleSettings,{key:id+actorId,workspace:{project:{...project,id}},actorId,showBinding:true})))
  const find=tag=>elements(env.container).find(n=>n.tagName===tag)
  await mount('a','owner')
  assert.equal(find('SELECT'),undefined)
  await act(async()=>reactProps(find('INPUT')).onChange({target:{value:'https://example.com'}}))
  await act(async()=>reactProps(find('BUTTON')).onClick())
  assert.equal(calls[0].public_config.site_url,'https://example.com/')
  await mount('b','owner');assert.equal(find('SELECT'),undefined)
  await mount('a','another');assert.equal(find('SELECT'),undefined)
  await mount('a','owner');assert.equal(reactProps(find('SELECT')).value,'first')
  assert.doesNotMatch(find('SELECT').textContent,/other@example/)
  env.window.location.search='?provider=google_search_console&oauth=error'
  await mount('b','owner');await mount('a','owner')
  assert.equal(find('SELECT'),undefined);assert.equal(items.size,0);assert.equal(calls.length,1)
})
