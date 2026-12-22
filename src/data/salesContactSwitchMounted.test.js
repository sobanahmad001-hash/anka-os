import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { transformSync } from 'esbuild'
import { mountedEnvironment } from './testSupport/n1bMountedDom.js'
import * as conversations from './salesConversations.js'
import * as briefs from './salesCallBrief.js'
import * as intent from './salesSearchIntent.js'
import * as growth from './salesGrowth.js'
import * as research from './salesPrecall.js'
import * as work from './salesWork.js'

const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))] || {}
const descendants = node => [node, ...node.childNodes.flatMap(descendants)]

function loadComponent(file, resolve) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader: 'jsx', supported: { 'dynamic-import': false }, format: 'cjs', jsxFactory: 'React.createElement' })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'React', code)(resolve, module, module.exports, React)
  return module.exports
}

test('Telnyx respects contact switches, isolates wrap-up retries and recovers manager access without a legacy dialer', async t => {
  const contacts = ['Alpha', 'Bravo'].map(id => ({ id, name: id, details: {phone:'+1 512 555 0100',email:id.toLowerCase()+'@example.org'} }))
  const calls = []
  let finishFirstSave, finishCheck, role='rep', routeError=false
  const checked = [], messages = []
  const mailCalls=[]
  const client = {
    functions:{async invoke(name,{body}){
      if(name==='sales-voice'){
        assert.equal(body.company,'org')
        if(body.op==='token'){
          checked.push(body.target)
          if(checked.length===1)return {error:Error('Restricted')}
          if(checked.length===2)return new Promise(resolve=>{finishCheck=resolve})
          return {data:{token:'fake',destination:'+12025550102'}}
        }
        messages.push([body.op,body.target])
        return {data:{session:'fixture',recording:false}}
      }
      assert.equal(name,'sales-mailbox-connect')
      mailCalls.push(body)
      return {data:body.action==='status'?{connected:true,address:'rep@ankasphere.com',delivery:true,can_sync:true}:[]}
    }},
    async rpc(name, args) {
      if (name === 'sales_voice_route') {
        assert.equal(args.company,'org')
        return routeError ? {error:Error('Unavailable')} : {data:{provider:'Telnyx'}}
      }
      if (name === 'sales_voice_owner') return {data:null}
      if (name === 'sales_invited_role') return { data: role }
      if (name === 'sales_work_orgs') return {data:['org']}
      if (name === 'sales_call_context') return {data:{history:[{summary:args.target+' previous call'}],completed:[]}}
      if (name === 'sales_work_board') return {data:{rows:contacts.map(c=>({...c,tasks:[],meetings:[],owner_id:'agent'}))}}
      assert.equal(name, 'sales_work_action')
      calls.push(args)
      if (calls.length === 1) return new Promise(resolve => { finishFirstSave = resolve })
      return { data: args.request_id }
    },
    from(table) {
      const isContact = table === 'sales_records'
      const rows = Promise.resolve({ data: isContact ? contacts : [], count: isContact ? contacts.length : 0 })
      const query = new Proxy({}, { get: (_, key) => key === 'then' ? rows.then.bind(rows) : () => query })
      return query
    },
  }
  const env = mountedEnvironment()
  const bus=new EventTarget()
  for(const method of ['addEventListener','removeEventListener','dispatchEvent'])env.window[method]=bus[method].bind(bus)
  const Element = env.window.HTMLElement.prototype
  const previousScroll = { scrollTo: Element.scrollTo, scrollIntoView: Element.scrollIntoView }
  Object.assign(Element, { scrollTo() {}, scrollIntoView() {} })
  const previous = Object.fromEntries(['document', 'window', 'IS_REACT_ACT_ENVIRONMENT', 'FormData'].map(key => [key, globalThis[key]]))
  class TestFormData extends FormData {
    constructor(form) {
      super()
      for (const field of descendants(form)) {
        const { name, value } = props(field)
        if (name) this.set(name, value ?? '')
      }
    }
  }
  Object.assign(globalThis, { document: env.document, window: env.window, IS_REACT_ACT_ENVIRONMENT: true, FormData: TestFormData })
  const root = createRoot(env.container)
  t.after(async () => {
    await act(async () => root.unmount())
    Object.assign(Element, previousScroll)
    Object.assign(globalThis, previous)
  })

  const empty = () => null
  const placeholders = { __esModule: true, default: empty, Inquiries: empty, MyMailbox: empty, ContactMailbox: empty, AcquisitionTeam: empty, AcquisitionDay: empty }
  const webCalls=[]
  const modules = {
    react: React,
    '../lib/supabase': { supabase: client },
    '../context/AuthContext': { useAuth: () => ({ user: { id: role==='rep'?'agent':'manager' } }) },
    '../data/salesWork.js': work,
    '../data/salesPrecall.js': research,
    '../data/salesSearchIntent.js': intent,
    '../data/salesGrowth.js': growth,
    '../data/salesPrecallQueue.js': {
      warmQueue:()=>undefined,
      prepareSite:async()=>null,
      webCheck:async body=>{
        if(body.action==='balance')return {available:10000000}
        if(body.action!=='run')return {outcome:'new'}
        webCalls.push(body)
        return {outcome:'complete',report:{answer:{text:body.contact+' web result',sources:['https://example.org/']}}}
      },
    },
    '../data/salesAudit.js': { industryFor: () => '' },
    '../data/salesCallAssistant.js': {},
  }
  const resolve = name => modules[name] || placeholders
  modules['./SalesCallAssistant.jsx'] = loadComponent('../apps/SalesCallAssistant.jsx', resolve)
  modules['../data/salesConversations.js'] = conversations
  modules['../data/salesMailboxClient.js'] = loadComponent('./salesMailboxClient.js',resolve)
  modules['../data/salesCallBrief.js'] = briefs
  modules['./SalesCallBrief.jsx'] = loadComponent('../apps/SalesCallBrief.jsx', resolve)
  const media = Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[]})}})
  t.after(()=>{if(media)Object.defineProperty(navigator,'mediaDevices',media);else delete navigator.mediaDevices})
  modules['@telnyx/webrtc']={TelnyxRTC:class {
    handlers={}
    on(event,handler){this.handlers[event]=handler}
    disconnect(){}
    async connect(){
      const notify=()=>this.handlers['telnyx.notification']({type:'callUpdate',call})
      const call={direction:'inbound',state:'ringing',telnyxIDs:{telnyxSessionId:'fixture'},
        async answer(){this.state='active';notify()},hangup(){}}
      await this.handlers['telnyx.ready']()
      notify()
    }
  }}
  modules['./SalesVoice.jsx']=loadComponent('../apps/SalesVoice.jsx',resolve)
  modules['./SalesEmbeddedDialer.jsx'] = loadComponent('../apps/SalesEmbeddedDialer.jsx', resolve)
  modules['./SalesMailbox.jsx'] = loadComponent('../apps/SalesMailbox.jsx', resolve)
  modules['../data/salesWork'] = work
  modules['../data/salesCalendar.js'] = loadComponent('./salesCalendar.js', resolve)
  modules['./SalesCalendar.jsx'] = loadComponent('../apps/SalesCalendar.jsx', resolve)
  modules['./SalesWorkBoard.jsx'] = loadComponent('../apps/SalesWorkBoard.jsx', resolve)
  const Workspace = loadComponent('../apps/SalesOnlyWorkspace.jsx', resolve).default
  await act(async () => root.render(React.createElement(Workspace)))
  const find = predicate => descendants(env.container).find(predicate)
  assert.match(env.container.textContent, /My day/)
  assert.doesNotMatch(env.container.textContent, /Alpha previous call/)
  const start = find(node => node.tagName === 'BUTTON' && node.textContent.includes('Open calling desk'))
  await act(async () => props(start).onClick())
  assert.match(env.container.textContent, /Alpha previous call/)
  assert.doesNotMatch(env.container.textContent, /Bravo previous call/)
  const button = find(node => node.tagName === 'BUTTON' && node.textContent === 'Ask Anka')
  await act(async () => props(button).onClick())
  const selectContact = id => {
    const label = find(node => node.tagName === 'LABEL' && node.textContent.startsWith('Current contact'))
    const select = descendants(label).find(node => node.tagName === 'SELECT')
    return act(async () => props(select).onChange({ target: { value: id } }))
  }
  const editor = () => find(node => node.tagName === 'FORM' && descendants(node).some(child => props(child).name === 'note'))
  const field = name => descendants(editor()).find(node => props(node).name === name)
  const value = name => props(field(name)).value
  const change = (name, value) => act(async () => props(field(name)).onChange({ target: { value } }))
  const submit = () => props(editor()).onSubmit({ currentTarget: editor(), preventDefault() {} })

  const click = title=>act(async()=>props(find(node=>node.tagName==='BUTTON' && node.textContent===title)).onClick())
  assert.ok(mailCalls.every(c=>c.action==='status'))
  const beforeEmail=mailCalls.length
  await click('Email')
  assert.match(env.container.textContent,/alpha@example.org/)
  assert.match(env.container.textContent,/Send email/)
  assert.deepEqual(mailCalls.slice(beforeEmail).map(c=>c.action),['status','list'])
  assert.equal(mailCalls[beforeEmail+1].contact,'Alpha')
  await click('Email')
  assert.match(env.container.textContent,/Team search/)
  assert.equal(webCalls.length,0)
  await click('Find website')
  assert.equal(webCalls[0].method,'search')
  assert.match(webCalls[0].question,/official business website/)
  await click('Search web ↗')
  assert.equal(webCalls[1].contact,'Alpha')
  assert.equal(webCalls[1].method,'search')
  await click('Check reviews')
  assert.match(env.container.textContent,/Alpha web result/)
  await selectContact('Bravo')
  assert.doesNotMatch(env.container.textContent,/alpha@example.org/)
  assert.doesNotMatch(env.container.textContent,/Alpha web result/)
  await selectContact('Alpha')
  assert.match(env.container.textContent,/Alpha web result/)
  const dialer=()=>find(node=>node.tagName==='IFRAME')
  assert.equal(dialer(),undefined)
  await click('Open dialer')
  assert.match(env.container.textContent,/Telnyx/)
  assert.doesNotMatch(env.container.textContent,/CallHippo/)
  assert.equal(dialer(),undefined)
  assert.equal(checked.length,0)
  await click('Call')
  assert.match(env.container.textContent,/Check microphone access/)
  assert.equal(messages.length,0)
  await click('Call')
  await selectContact('Bravo')
  await act(async()=>finishCheck({data:{token:'stale',destination:'+12025550101'}}))
  assert.equal(messages.length,0)
  assert.equal(dialer(),undefined)
  await selectContact('Alpha')
  await change('outcome', 'Interested')
  await change('note', 'Alpha conversation')
  await change('next', 'Alpha specific callback')
  await change('due', '2026-12-18T13:00')
  let pending
  await act(async () => { pending = submit() })
  await selectContact('Bravo')
  for (const name of ['outcome', 'note', 'next', 'due']) assert.equal(value(name), '')
  assert.equal(value('kind'), 'Call')
  await change('kind', 'Note')
  await change('note', 'Bravo conversation')
  await act(async () => { finishFirstSave({ error: { message: 'Unconfirmed Alpha save' } }); await pending })
  assert.doesNotMatch(env.container.textContent, /Unconfirmed Alpha/)
  assert.equal(value('note'), 'Bravo conversation')
  await act(submit)
  assert.equal(calls[1].target, 'Bravo')
  assert.equal(calls[1].p.kind, 'Note')
  await selectContact('Alpha')
  assert.match(env.container.textContent, /Unconfirmed Alpha save/)
  assert.equal(value('outcome'), 'Interested')
  assert.equal(value('note'), 'Alpha conversation')
  assert.equal(value('next'), 'Alpha specific callback')
  assert.equal(value('due'), '2026-12-18T13:00')
  await act(submit)
  assert.equal(calls[0].target, 'Alpha')
  assert.deepEqual(calls[0], calls[2])
  assert.notEqual(calls[0].request_id, calls[1].request_id)
  assert.equal(value('note'), '')
  assert.match(env.container.textContent, /Activity and follow-up saved/)
  const quick = find(node => node.tagName === 'BUTTON' && node.textContent === 'No answer')
  await act(async () => props(quick).onClick())
  assert.equal(value('outcome'), 'No answer')
  await act(async () => props(editor()).onSubmit({currentTarget:editor(),preventDefault(){},nativeEvent:{submitter:{value:'next'}}}))
  assert.equal(dialer(),undefined)
  assert.equal(messages.length,0)
  await click('Call')
  assert.deepEqual(checked,['Alpha','Alpha','Bravo'])
  assert.match(env.container.textContent,/Ringing/)
  assert.deepEqual(messages,[['reserve','Bravo'],['dial','Bravo']])
  await click('End call')
  assert.deepEqual(messages.at(-1),['stop','Bravo'])
  assert.equal(calls[3].target, 'Alpha')
  assert.equal(calls[3].p.outcome, 'No answer')
  assert.match(env.container.textContent, /Bravo previous call/)
  assert.doesNotMatch(env.container.textContent, /Alpha previous call/)
  assert.equal(value('outcome'), '')
  assert.equal(value('note'), '')

  await click('Do not call')
  assert.equal(props(field('note')).required,true)
  assert.equal(field('due'),undefined)
  await click('Wrong number')
  assert.equal(field('next'),undefined)
  await click('Meeting requested')
  await change('problem','Call routing')
  await click('Gatekeeper')
  assert.equal(field('problem'),undefined)
  await click('Meeting requested')
  assert.equal(value('problem'),'Call routing')
  await click('No answer')
  await act(async () => props(editor()).onSubmit({currentTarget:editor(),preventDefault(){},nativeEvent:{submitter:{value:'next'}}}))
  assert.equal(calls[4].target,'Bravo')
  assert.equal(calls[4].p.outcome,'No answer')
  assert.equal(checked.length,3)
  assert.equal(dialer(),undefined)

  // Same team contact, different caller. Opening or retrying must never dial.
  role='manager'
  routeError=true
  const locationBefore=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{configurable:true,value:{search:''}})
  t.after(()=>{if(locationBefore)Object.defineProperty(globalThis,'location',locationBefore);else delete globalThis.location})
  await act(async()=>root.render(React.createElement(Workspace,{key:'manager'})))
  assert.match(env.container.textContent,/Manager Workshop/)
  const teamRow=find(node=>node.tagName==='BUTTON'&&node.textContent.includes('Alpha'))
  await act(async()=>props(teamRow).onClick())
  const beforeManagerMail=mailCalls.length
  await click('Email')
  assert.deepEqual(mailCalls.slice(beforeManagerMail).map(m=>[m.org,m.action]),[['org','status'],['org','list']])
  await click('Email')
  const callButton=()=>find(node=>node.tagName==='BUTTON'&&node.textContent==='Call')
  assert.equal(props(callButton()).disabled,true)
  await click('Open dialer')
  assert.match(env.container.textContent,/Telnyx unavailable/)
  assert.equal(dialer(),undefined)
  routeError=false
  await click('Retry')
  assert.equal(props(callButton()).disabled,false)
  assert.match(env.container.textContent,/Use Call on a US contact/)
  assert.equal(checked.length,3)
  assert.equal(dialer(),undefined)
})

test('contact composer submits only on send and threads checked replies',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  const storage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage')
  const items=new Map()
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:key=>items.get(key),setItem:(key,value)=>items.set(key,value),removeItem:key=>items.delete(key),
  }})
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(env.container)
  t.after(async()=>{
    await act(async()=>root.unmount())
    Object.assign(globalThis,previous)
    if(storage)Object.defineProperty(globalThis,'sessionStorage',storage)
    else delete globalThis.sessionStorage
  })
  const sends=[],history=[]
  let refreshed=0
  const client={functions:{async invoke(name,{body}){
    assert.equal(name,'sales-mailbox-connect')
    if(body.action==='status')return {data:{address:'fixture@ankasphere.com',connected:true,delivery:true,can_sync:true}}
    if(body.action==='list')return {data:[...history]}
    if(body.action==='sync'){
      history.push({id:'inbound',direction:'in',thread:'thread',peer:'lead@example.org',subject:'Details',body:'Thanks',state:'received',at:'2026-12-16'})
      return {data:{more:false}}
    }
    assert.equal(body.action,'send')
    sends.push(body)
    return {data:{state:'accepted'}}
  }}}
  const transport=loadComponent('./salesMailboxClient.js',()=>({supabase:client}))
  const {ContactMailbox}=loadComponent('../apps/SalesMailbox.jsx',name=>name==='react'?React:transport)
  const contact={id:'contact',details:{email:'lead@example.org'}}
  await act(async()=>root.render(React.createElement(ContactMailbox,{actor:'rep',contact,onActivity:()=>refreshed++})))
  const find=(tag,title)=>descendants(env.container).find(n=>n.tagName===tag&&(!title||n.textContent===title))
  const edit=(tag,value)=>act(async()=>props(find(tag)).onChange({target:{value}}))
  const send=()=>act(async()=>props(find('FORM')).onSubmit({preventDefault(){}}))
  await edit('INPUT','Details')
  await edit('TEXTAREA','Plain text')
  assert.equal(sends.length,0)
  await send()
  assert.equal(sends.length,1)
  assert.equal(sends[0].expected,'lead@example.org')
  assert.equal(sends[0].parent,null)
  assert.equal(items.size,0)
  await act(async()=>props(find('BUTTON','Check replies')).onClick())
  await act(async()=>props(find('BUTTON','Reply')).onClick())
  await edit('TEXTAREA','Reply text')
  await send()
  assert.equal(sends.length,2)
  assert.equal(sends[1].subject,'Re: Details')
  assert.equal(sends[1].parent,'inbound')
  assert.equal(refreshed,3)
})
