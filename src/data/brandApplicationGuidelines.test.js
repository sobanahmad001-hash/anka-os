import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment, elements} from './testSupport/designVideoDom.js'
import * as applications from './brandApplicationGuidelines.js'
import * as context from './brandGuidelineContext.js'
import * as cards from './departmentCards.js'
import * as foundation from './projectBrandFoundation.js'

const project = {id:'project', organization_id:'org'}
const card = {key:'project_task:foundation', brandKind:'brand_statement', title:'Brand foundation'}
const source = readFileSync(new URL('../components/BrandApplicationGuidelines.jsx', import.meta.url),'utf8')
const code = transformSync(source, {loader:'jsx', format:'cjs', jsxFactory:'React.createElement', jsxFragment:'React.Fragment'}).code
const props = node => node?.[Object.keys(node).find(key => key.startsWith('__reactProps$'))]

function repository() {
  const records = new Map()
  const writes = []
  function run(name, args) {
    const scope = [...records.values()].filter(row => row.org === args.p_org && row.project === args.p_project)
    if (name === 'list_work_card_assets') return {data:{attached:scope.filter(row => row.card === args.p_card_id)
      .map(row => ({kind:'content',id:row.id, label:row.title+' · draft v'+row.version}))}}
    if (name === 'work_content_version') return {data:scope.find(row => row.id === args.p_id)}
    assert.equal(name,'save_hybrid_work_draft')
    writes.push(args)
    const old = records.get(args.p_request)
    if (old && old.body !== args.p_body) return {error:{message:'Save request conflicts with an existing revision'}}
    const row = old || {org:args.p_org, project:args.p_project, card:args.p_card_id, id:args.p_request,
      title:args.p_title, body:args.p_body, version:(records.get(args.p_previous)?.version || 0) + 1}
    records.set(row.id,row)
    return {data:{version_id:row.id, version_number:row.version, project_id:row.project, organization_id:row.org,
      card_kind:args.p_card_kind, card_id:row.card}}
  }
  return {records, writes, rpc(name,args) {
    const result = Promise.resolve(run(name,args))
    result.abortSignal = () => result
    return result
  }}
}

async function mounted(t) {
  const client = repository()
  const env = mountedEnvironment()
  const prior = {window:globalThis.window, document:globalThis.document, IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window:env.window, document:env.document, IS_REACT_ACT_ENVIRONMENT:true})
  const dependencies = {
    react:React, 'react-router-dom':{Link:({to,children})=>React.createElement('a',{href:to},children),
      useSearchParams:()=>[new URLSearchParams('fromPage=home')]}, '../lib/supabase.js':{supabase:client},
    './DesignSourceAssignment.jsx':({projectId,sourceId,kind})=>{
      assert.equal(sourceId,projectId);assert.ok(['guideline_website','guideline_marketing'].includes(kind));return null
    },
    '../data/brandApplicationGuidelines.js':applications, '../data/brandGuidelineContext.js':context,
    '../data/departmentCards.js':cards, '../data/projectBrandFoundation.js':foundation,'./brandApplicationGuidelines.css':{},
  }
  const mod = {exports:{}}
  new Function('require','module','exports','React',code)(name=>dependencies[name],mod,mod.exports,React)
  const root = createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
  const render = (kind, extras={}) => act(async()=>root.render(React.createElement(mod.exports.default,
    {project, kind, rows:[card], ...extras})))
  const edit = value => act(async()=>props(elements(env.container,'textarea')[0]).onChange({target:{value}}))
  const save = () => act(async()=>props(elements(env.container,'form')[0]).onSubmit({preventDefault(){}}))
  const click = label => act(async()=>props(elements(env.container,'button').find(n=>n.textContent===label)).onClick())
  return {env, client, render, edit, save, click, text:()=>env.container.textContent}
}

test('channel editors save separate versions and reopen the exact project and foundation through fresh mounts', async t => {
  const ui = await mounted(t)
  await ui.render('website')
  assert.match(ui.text(),/Back to page brand context/)
  await ui.edit('Keep the mobile navigation visible.')
  await ui.save()
  assert.match(ui.text(),/Saved and reopened/)
  await ui.render('marketing')
  assert.doesNotMatch(ui.text(),/mobile navigation/)
  await ui.edit('Use owner stories for LinkedIn.')
  await ui.save()
  await ui.render('website')
  assert.match(ui.text(),/Keep the mobile navigation visible/)
  assert.doesNotMatch(ui.text(),/LinkedIn/)
  await ui.click('Edit guidelines')
  await ui.edit('Use the compact header on mobile.')
  await ui.save()
  assert.match(ui.text(),/version 2/)
  await ui.render('marketing')
  assert.match(ui.text(),/Use owner stories for LinkedIn/)
  assert.match(ui.text(),/version 1/)
  await ui.render('website',{project:{...project, id:'different'}})
  assert.match(ui.text(),/No saved draft yet/)
  const [website, marketing, update] = ui.client.writes
  assert.equal(update.p_previous,website.p_request)
  assert.notEqual(marketing.p_request,website.p_request)
  assert(ui.client.writes.every(row=>row.p_card_id==='foundation' && row.p_project===project.id))
})

test('a new project goes directly to foundation setup and an archived project stays read-only', async t => {
  const ui = await mounted(t)
  await ui.render('marketing', {rows:[]})
  assert.ok(elements(ui.env.container,'a').find(n=>n.getAttribute('href').includes('brandView=foundation')))
  await ui.render('website',{project:{...project, archived_at:'2026-12-12'}})
  assert.match(ui.text(),/archived/)
  assert.equal(elements(ui.env.container,'form').length,0)
  assert.equal(ui.client.writes.length,0)
})

test('concurrent first writes use one document per project, channel and source card and an exact retry is idempotent', async () => {
  const client = repository()
  const options = {project, cardKey:card.key, kind:'website', fields:{'Voice and actions':'Discuss your project'}}
  const [first, rival] = await Promise.all([applications.brandApplicationRequest(options),
    applications.brandApplicationRequest({...options, fields:{'Voice and actions':'Get in touch'}})])
  assert.equal(first.p_request,rival.p_request)
  await applications.saveBrandApplication(client,first)
  await applications.saveBrandApplication(client,first)
  await assert.rejects(applications.saveBrandApplication(client,rival), error=>error.message.includes('conflicts'))
  assert.equal(client.records.size,1)
  for (const changed of [{kind:'marketing'}, {cardKey:'project_task:other'}, {project:{...project,id:'other'}}]) {
    assert.notEqual((await applications.brandApplicationRequest({...options,...changed})).p_request,first.p_request)
  }
})
