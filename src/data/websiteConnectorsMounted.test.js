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

test('Website connectors use the current project and only the supported organization can start new provisioning',()=>{
  const received={}
  const capture=kind=>props=>{received[kind]=props;return React.createElement('div',null,props.children)}
  const connector=component('WebsiteConnectors.jsx',{
    './ProjectWordPressSetup.jsx':{__esModule:true,default:capture('wp')},
    './SearchConsole.jsx':{SearchConsoleSettings:capture('gsc')},
    './ProjectFigma.jsx':{__esModule:true,default:capture('figma')},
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
  assert.match(received.gsc.returnPath,/project-one\?tab=website-work&websiteView=connectors/)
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
