import * as focusLogic from './salesFocus.js'
import * as phone from './salesPhone.js'
import * as desk from './salesDesk.js'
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
import * as business from './salesBusiness.js'
import * as day from './salesDay.js'
import * as work from './salesWork.js'

const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))] || {}
const descendants = node => [node, ...node.childNodes.flatMap(descendants)]

function loadComponent(file, resolve) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader: 'jsx', define: { 'import.meta.env.PROD': 'false' }, supported: { 'dynamic-import': false }, format: 'cjs', jsxFactory: 'React.createElement' })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'React', code)(resolve, module, module.exports, React)
  return module.exports
}

test('Telnyx respects contact switches, isolates wrap-up retries and recovers manager access without a legacy dialer', async t => {
  const contacts = ['Alpha', 'Bravo'].map(id => ({ id, name: id, details: {phone:'+1 512 555 0100',email:id.toLowerCase()+'@example.org'} }))
  const calls = []
  let finishFirstSave, finishCheck, role='rep', routeError=false
  let registered=true,queueTimeout=false
  const boardReads=[]
  const checked = [], messages = []
  const mailCalls=[]
  const client = {
    functions:{async invoke(name,{body}){
      if(name==='sales-voice'){
        assert.equal(body.company,'org')
        if(body.op==='register')return {data:{pending:true}}
        if(body.op==='health')return {data:{device:'ready'}}
        if(['token','prepare'].includes(body.op)){
          checked.push(body.target)
          if(checked.length===1)return {error:Error('Restricted')}
          if(checked.length===2)return new Promise(resolve=>{finishCheck=resolve})
          return {data:{token:'fake',destination:'+12025550102'}}
        }
        if(body.op==='status'&&body.target==='Bravo')return {data:{answered:true,recording:false,transcription:'on'}}
        messages.push([body.op,body.target])
        return {data:{session:'fixture',pair:'one-time',recording:false}}
      }
      assert.equal(name,'sales-mailbox-connect')
      mailCalls.push(body)
      return {data:body.action==='status'?{connected:true,address:'rep@ankasphere.com',delivery:true,can_sync:true}:[]}
    }},
    async rpc(name, args) {
      if(name==='sales_phone_session')return {data:true}
      if(name==='sales_personal_profile')return {data:{name:'',designation:'',include:false,signature:''}}
      if(name==='sales_relationship_promises')return {data:1}
      if(name==='sales_pipeline_desk')return {data:[]}
      if (name === 'sales_voice_route') {
        assert.equal(args.company,'org')
        return routeError ? {error:Error('Unavailable')} : {data:{provider:'Telnyx'}}
      }
      if (name === 'sales_voice_owner') return {data:null}
      if (name === 'sales_invited_role') return { data: role }
      if (name === 'sales_work_orgs') return {data:['org']}
      if (name === 'sales_call_context') return {data:{history:[{summary:args.target+' previous call'}],completed:[]}}
      if (name==='sales_daily_board'||name==='sales_focus_board')boardReads.push(name)
      if ((name==='sales_daily_board'||name==='sales_focus_board')&&queueTimeout)return {error:{code:'57014',message:'canceling statement due to statement timeout'}}
      if (name === 'sales_work_board'||name==='sales_focus_board'||name==='sales_daily_board') return {data:{...(name==='sales_daily_board'?{history_deferred:true}:{calls:[{total:4}]}),rows:contacts.map(c=>({...c,tasks:[],meetings:[],owner_id:'agent'}))}}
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
  env.window.matchMedia=()=>({matches:false})
  env.document.head=env.document.createElement('head')
  env.document.head.append=node=>{
    env.document.head.appendChild(node)
    node.remove=()=>env.document.head.removeChild(node)
  }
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
    '../data/salesBusiness.js': business,
    '../data/salesDay.js': day,
    '../data/salesDesk.js':desk,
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
    getIsRegistered(){return new Promise(()=>{})}
    async connect(){
      this.handlers['telnyx.socket.open']()
      if(!registered){this.handlers['telnyx.error']();return}
      const notify=()=>this.handlers['telnyx.notification']({type:'callUpdate',call})
      const call={direction:'inbound',state:'ringing',peer:{instance:Object.assign(new EventTarget(),{connectionState:'connected'})},telnyxIDs:{telnyxSessionId:'sip-session'},options:{customHeaders:[{name:'x-anka-pair',value:'one-time'}]},
        async answer(){assert.ok(this.options.localStream);this.state='active';notify();notify()},hangup(){}}
      // The INVITE can beat the reserve response. Never answer a stale pair.
      const other={...call,telnyxIDs:{telnyxSessionId:'fixture'},options:{customHeaders:[{name:'X-Anka-Pair',value:'stale'}]},answer(){throw Error('wrong device')}}
      this.handlers['telnyx.notification']({type:'callUpdate',call:other})
      notify()
      await this.handlers['telnyx.ready']()
    }
  }}
  modules['../data/salesPhone.js']=phone
  modules['../data/salesQuickDial.js']=loadComponent('./salesQuickDial.js',resolve)
  modules['./SalesConversationIcons.jsx']=loadComponent('../apps/SalesConversationIcons.jsx',resolve)
  modules['./SalesQuickDial.jsx']=loadComponent('../apps/SalesQuickDial.jsx',resolve)
  modules['./SalesVoice.jsx']=loadComponent('../apps/SalesVoice.jsx',resolve)
  modules['./SalesEmbeddedDialer.jsx'] = loadComponent('../apps/SalesEmbeddedDialer.jsx', resolve)
  modules['./SalesMailbox.jsx'] = loadComponent('../apps/SalesMailbox.jsx', resolve)
  modules['../data/salesWork'] = work
  modules['../data/salesCalendar.js'] = loadComponent('./salesCalendar.js', resolve)
  modules['./SalesCalendar.jsx'] = loadComponent('../apps/SalesCalendar.jsx', resolve)
  modules['./SalesCustomerRelationships.jsx']=loadComponent('../apps/SalesCustomerRelationships.jsx',resolve)
  modules['../data/salesFocus.js']=focusLogic
  modules['../data/salesInactive.js']=loadComponent('./salesInactive.js',resolve)
  modules['./SalesInactive.jsx']=loadComponent('../apps/SalesInactive.jsx',resolve)
  modules['./SalesFocus.jsx']=loadComponent('../apps/SalesFocus.jsx',resolve)
  modules['./SalesWorkBoard.jsx'] = loadComponent('../apps/SalesWorkBoard.jsx', resolve)
  modules['./salesInstall.jsx']=loadComponent('../apps/salesInstall.jsx',resolve)
  const Workspace = loadComponent('../apps/SalesOnlyWorkspace.jsx', resolve).default
  t.mock.timers.enable({apis:['setTimeout','setInterval']})
  queueTimeout=true
  await act(async () => root.render(React.createElement(Workspace)))
  assert.match(env.container.textContent,/Retrying automatically/)
  queueTimeout=false
  await act(async()=>t.mock.timers.tick(5100))
  assert.doesNotMatch(env.container.textContent,/Retrying automatically|Refresh queue/)
  assert.equal(calls.length,0)
  const find = predicate => descendants(env.container).find(predicate)
  assert.match(env.container.textContent, /My day/)
  const installButton=()=>find(node=>node.tagName==='BUTTON' && node.textContent==='Install app')
  assert.ok(env.document.head.childNodes.some(node=>node.getAttribute('href')==='/sales.webmanifest'))
  const drawer=find(node=>node.getAttribute?.('aria-label')==='Sales navigation')
  drawer.close=()=>{drawer.open=false}
  let prompts=0
  const offer=Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{
    prompt:async()=>{prompts++},userChoice:Promise.resolve({outcome:'dismissed'})
  })
  bus.dispatchEvent(offer)
  assert.equal(offer.defaultPrevented,true)
  await act(async()=>props(installButton()).onClick())
  assert.equal(prompts,1)
  assert.ok(installButton())
  await act(async()=>{bus.dispatchEvent(new Event('appinstalled'))})
  assert.equal(installButton(),undefined)
  assert.equal(calls.length,0)
  assert.match(env.container.textContent,/1 open promise/)
  assert.doesNotMatch(env.container.textContent, /Alpha previous call/)
  const start = find(node => node.tagName === 'BUTTON' && node.textContent.includes('Open contact'))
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
  assert.doesNotMatch(env.container.textContent,/Open dialer|Telnyx dialer/)
  assert.doesNotMatch(env.container.textContent,/CallHippo/)
  assert.equal(dialer(),undefined)
  assert.equal(checked.length,0)
  await click('Call')
  assert.match(env.container.textContent,/Telnyx/)
  assert.match(env.container.textContent,/Check contact access/)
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
  await click('Next task')
  assert.match(env.container.textContent,/Check business promises/)
  await click('Find website')
  assert.equal(webCalls.at(-1).contact,'Bravo')
  assert.match(env.container.textContent,/Bravo web result/)
  await click('Call')
  assert.deepEqual(checked,['Alpha','Alpha','Bravo'])
  assert.match(env.container.textContent,/Waiting for answer/)
  assert.deepEqual(messages,[['reserve','Bravo'],['dial','Bravo']])
  await act(async()=>t.mock.timers.tick(1500))
  assert.match(env.container.textContent,/Transcribing both sides/)
  assert.doesNotMatch(env.container.textContent,/Everyone agreed/)
  await click('End call')
  assert.match(env.container.textContent,/AI summary requested/)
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
  assert.equal(dialer(),undefined)

  // A successful call wrap-up can advance to a reply with no usable phone.
  contacts.push({id:'Charlie',name:'Charlie',details:{email:'charlie@example.org'},
    blocker:'Check number',reply:'2026-12-18T11:00:00Z'})
  await change('outcome','Connected')
  await act(async () => props(editor()).onSubmit({currentTarget:editor(),preventDefault(){},nativeEvent:{submitter:{value:'next'}}}))
  assert.equal(calls[4].target,'Bravo')
  assert.equal(calls[4].p.outcome,'Connected')
  assert.match(env.container.textContent,/Charlie previous call/)
  assert.equal(value('kind'),'Email')
  assert.match(env.container.textContent,/Email reply/)
  assert.doesNotMatch(env.container.textContent,/Listed phone|Opening line|Pre-call audit/)
  assert.equal(find(node=>node.tagName==='BUTTON'&&node.textContent==='Call'),undefined)
  assert.equal(messages.length,3)
  await click('Ready')
  await click('Test phone')
  assert.match(env.container.textContent,/this browser registered/)
  assert.equal(checked.length,3)
  assert.equal(dialer(),undefined)

  // Same team contact, different caller. Opening or retrying must never dial.
  role='manager'
  routeError=true
  const locationBefore=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{configurable:true,value:{search:''}})
  t.after(()=>{if(locationBefore)Object.defineProperty(globalThis,'location',locationBefore);else delete globalThis.location})
  queueTimeout=true
  await act(async()=>root.render(React.createElement(Workspace,{key:'manager'})))
  assert.match(env.container.textContent,/Queue is taking longer/)
  assert.doesNotMatch(env.container.textContent,/canceling statement/)
  queueTimeout=false
  await click('Refresh queue')
  assert.doesNotMatch(env.container.textContent,/Queue is taking longer|Refresh queue/)
  assert.equal(calls.length,5)
  assert.match(env.container.textContent,/Manager Workshop/)
  assert.equal(boardReads.at(-1),'sales_daily_board')
  const history=()=>find(node=>node.tagName==='DETAILS'&&node.textContent.startsWith('Past CallHippo activity'))
  assert.ok(history())
  assert.doesNotMatch(history().textContent,/unlinked events/)
  await act(async()=>props(history()).onToggle({currentTarget:{open:true}}))
  assert.equal(boardReads.at(-1),'sales_focus_board')
  assert.match(history().textContent,/4 unlinked events/)
  await act(async()=>props(history()).onToggle({currentTarget:{open:false}}))
  assert.equal(boardReads.at(-1),'sales_daily_board')
  assert.doesNotMatch(history().textContent,/unlinked events/)
  const teamRow=find(node=>node.tagName==='BUTTON'&&node.textContent.includes('Alpha'))
  await act(async()=>props(teamRow).onClick())
  const beforeManagerMail=mailCalls.length
  await click('Email')
  assert.deepEqual(mailCalls.slice(beforeManagerMail).map(m=>[m.org,m.action]),[['org','status'],['org','list']])
  await click('Email')
  const callButton=()=>find(node=>node.tagName==='BUTTON'&&node.textContent==='Call')
  assert.equal(props(callButton()).disabled,true)
  assert.doesNotMatch(env.container.textContent,/Open dialer/)
  assert.match(env.container.textContent,/Telnyx unavailable/)
  assert.equal(dialer(),undefined)
  routeError=false
  await click('Retry')
  assert.equal(props(callButton()).disabled,false)
  assert.doesNotMatch(env.container.textContent,/Telnyx unavailable|Open dialer|Use Call on a US contact/)
  await click('Test phone')
  assert.match(env.container.textContent,/Phone checked/)
  assert.equal(checked.length,4)
  assert.equal(messages.length,3)
  await click('Close')
  const before=messages.length
  registered=false
  await act(async()=>window.dispatchEvent(new Event('offline')))
  await act(async()=>window.dispatchEvent(new Event('online')))
  await click('Call')
  assert.match(env.container.textContent,/Telnyx sign-in failed/)
  assert.match(env.container.textContent,/Customer was not dialed/)
  assert.equal(messages.length,before)
  registered=true
  await click('Retry call')
  assert.deepEqual(messages.slice(before),[['reserve','Alpha'],['dial','Alpha']])
  await click('End call')
  assert.match(env.container.textContent,/Log the outcome/)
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
  const client={async rpc(name){assert.equal(name,'sales_personal_profile');return {data:{name:'Avery',designation:'Sales Advisor',include:true,signature:'Example Co.'}}},functions:{async invoke(name,{body}){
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
  const {ContactMailbox}=loadComponent('../apps/SalesMailbox.jsx',name=>name==='react'?React:name==='../data/salesDay.js'?day:name==='../lib/supabase'?{supabase:client}:name==='../data/salesConversations.js'?conversations:transport)
  const contact={id:'contact',details:{email:'lead@example.org'}}
  const draftCache={}
  const open=key=>act(async()=>root.render(React.createElement(ContactMailbox,{key,org:'org',actor:'rep',contact,draftCache,onActivity:()=>refreshed++})))
  await open('initial')
  const find=(tag,title)=>descendants(env.container).find(n=>n.tagName===tag&&(!title||n.textContent===title))
  const edit=(tag,value)=>act(async()=>props(find(tag)).onChange({target:{value}}))
  const send=()=>act(async()=>props(find('FORM')).onSubmit({preventDefault(){}}))
  await edit('INPUT','Details')
  await edit('TEXTAREA','Plain text')
  await open('restored')
  assert.equal(props(find('TEXTAREA')).value,'Plain text')
  assert.equal(props(find('INPUT')).value,'Details')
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
  assert.equal(sends[0].body,'Plain text\n\nAvery\nSales Advisor\nExample Co.')
  assert.equal(sends[1].body,'Reply text\n\nAvery\nSales Advisor\nExample Co.')
  assert.equal(refreshed,3)
})

test('business grant editor sends only the chosen scope and discards changes when switching',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const saved=[]
  const client={async rpc(name,input){
    if(name==='sales_business_team')return {data:{pipelines:['A','B'].map(id=>({id,name:id,
      members:[{id:'rep',label:'Agent',role:'rep',eligible:true,rights:[],revision:3}]}))}}
    assert.equal(name,'sales_save_business_access')
    saved.push(input)
    return {data:4}
  }}
  const panel=loadComponent('../apps/SalesBusinessAccess.jsx',name=>
    name==='react'?React:name==='../data/salesBusiness.js'?business:{supabase:client}).default
  const nodes=tag=>descendants(env.container).filter(node=>node.tagName===tag)
  await act(async()=>root.render(React.createElement(panel,{org:'org',onChange(){}})))
  assert.equal(nodes('FORM').length,0)
  await act(async()=>props(nodes('DETAILS')[0]).onToggle({currentTarget:{open:true}}))
  const choose=(i,value)=>act(async()=>props(nodes('SELECT')[i]).onChange({target:{value}}))
  await choose(0,'A')
  await choose(1,'rep')
  await act(async()=>props(nodes('BUTTON').find(n=>n.textContent==='Full cycle')).onClick())
  assert.ok(nodes('INPUT').every(n=>props(n).checked))
  await choose(0,'B')
  assert.equal(nodes('FORM').length,0)
  await choose(1,'rep')
  assert.ok(nodes('INPUT').every(n=>!props(n).checked))
  assert.equal(saved.length,0)
  await act(async()=>props(nodes('INPUT')[0]).onChange({target:{checked:true}}))
  await act(async()=>props(nodes('FORM')[0]).onSubmit({preventDefault(){}}))
  assert.deepEqual(saved,[{org:'org',scope_id:'B',target:'rep',permissions:['discovery'],expected:3}])
})

test('a private relationship loses its old history on refresh and reuses the failed save receipt',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const calls=[]
  let allowed=true
  const client={async rpc(name,input){
    if(name==='sales_relationships')return {data:{rows:allowed?[{
      id:'relation',business:'A',revision:3,name:'Customer',territory:'West',
      due:'2027-01-10T12:00:00Z',promise:'Confirm scope',
      history:[{op:'note',note:'Private note',at:'2026-12-21T14:00:00Z'}]
    }]:[],total:allowed?1:0}}
    assert.equal(name,'sales_relationship_action')
    calls.push(input)
    if(calls.length===1)return {error:{code:'timeout'}}
    return {data:'relation'}
  }}
  const Panel=loadComponent('../apps/SalesCustomerRelationships.jsx',name=>name==='react'?React:{supabase:client}).default
  const nodes=tag=>descendants(env.container).filter(node=>node.tagName===tag)
  const click=text=>act(async()=>props(nodes('BUTTON').find(n=>n.textContent===text)).onClick())
  await act(async()=>root.render(React.createElement(Panel,{org:'org',manager:false})))
  await act(async()=>props(nodes('DETAILS')[0]).onToggle({currentTarget:{open:true}}))
  assert.match(env.container.textContent,/Confirm scope/)
  await click('View history')
  assert.match(env.container.textContent,/Private note/)
  assert.doesNotMatch(env.container.textContent,/Change owner/)
  await click('Add note')
  await act(async()=>props(nodes('TEXTAREA')[0]).onChange({target:{value:'Still waiting'}}))
  const save=()=>act(async()=>props(nodes('FORM')[0]).onSubmit({preventDefault(){}}))
  await save()
  assert.match(env.container.textContent,/Save not confirmed/)
  await save()
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0],calls[1])
  assert.deepEqual(calls[0].body,{id:'relation',revision:3,op:'note',note:'Still waiting'})
  assert.match(env.container.textContent,/Confirm scope/)
  allowed=false
  await click('Refresh relationships')
  assert.match(env.container.textContent,/Relationship unavailable/)
  assert.doesNotMatch(env.container.textContent,/Private note|Confirm scope/)
})

test('inbox labels and channel requests agree for incoming and manual activity',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  const requests=[]
  const client={async rpc(name,p){requests.push([name,p.channel]);return {data:[]}}}
  const Inbox=loadComponent('../apps/SalesCommunications.jsx',name=>name==='react'?React:{supabase:client}).default
  await act(async()=>root.render(React.createElement(Inbox,{org:'org'})))
  const tick=()=>act(()=>new Promise(resolve=>setTimeout(resolve,5)))
  await tick()
  for(const [title,channel] of [['All',null],['Incoming','Incoming'],['Calls','Call'],['Emails','Email'],['LinkedIn','LinkedIn'],['WhatsApp','WhatsApp']]){
    const button=descendants(env.container).find(n=>n.tagName==='BUTTON'&&n.textContent===title)
    assert.ok(button,title)
    await act(async()=>props(button).onClick())
    await tick()
    assert.deepEqual(requests.at(-1),['sales_communications',channel])
  }
})

test('My Profile keeps custom text, previews edits, retries and only saves for the current user',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(env.container)
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,previous)})
  let fail=true
  const saved=[]
  const client={async rpc(name,args){
    assert.equal(name,'sales_personal_profile')
    if(args.profile){
      saved.push(args)
      if(fail)return {error:Error()}
      return {data:args.profile}
    }
    return {data:{name:'',designation:'',include:false,signature:args.org==='A'?'Example Co.':''}}
  }}
  const {SalesProfile}=loadComponent('../apps/SalesMailbox.jsx',name=>name==='react'?React:
    name==='../lib/supabase'?{supabase:client}:name==='../data/salesConversations.js'?conversations:{})
  const open=org=>act(async()=>root.render(React.createElement(SalesProfile,{org,actor:'rep'})))
  const node=key=>descendants(env.container).find(n=>props(n).name===key)
  const edit=(key,value)=>act(async()=>props(node(key)).onChange({target:{value,checked:value}}))
  const save=()=>act(async()=>props(descendants(env.container).find(n=>n.tagName==='FORM')).onSubmit({preventDefault(){}}))
  await open('A')
  assert.equal(props(node('signature')).value,'Example Co.')
  await edit('name',' Avery Lee ')
  await edit('designation','Account Manager')
  assert.equal(props(node('include')).checked,false)
  await edit('include',true)
  assert.ok(env.container.textContent.includes('Avery Lee\nAccount Manager\nExample Co.'))
  await save()
  assert.match(env.container.textContent,/Could not save/)
  assert.equal(props(node('designation')).value,'Account Manager')
  fail=false
  await save()
  assert.deepEqual(saved[1],{org:'A',profile:{name:'Avery Lee',designation:'Account Manager',include:true,signature:'Example Co.'}})
  assert.match(env.container.textContent,/Profile saved/)
  await edit('include',false)
  assert.ok(!env.container.textContent.includes('Avery Lee\nAccount Manager'))
  await open('B')
  assert.equal(props(node('signature')).value,'')
  assert.equal(props(node('name')).value,'')
})

test('connected calls follow the server review mode, reset between calls and respect stops',async t=>{
  const env=mountedEnvironment()
  const previous=Object.fromEntries(['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,globalThis[key]]))
  const media=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
  const bus=new EventTarget()
  Object.assign(env.window,{addEventListener:bus.addEventListener.bind(bus),removeEventListener:bus.removeEventListener.bind(bus)})
  Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true})
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[]})}})
  const root=createRoot(env.container)
  t.mock.timers.enable({apis:['setInterval']})
  t.after(async()=>{
    await act(async()=>root.unmount())
    if(media)Object.defineProperty(navigator,'mediaDevices',media)
    else delete navigator.mediaDevices
    Object.assign(globalThis,previous)
  })
  let desk,answer,active,answered=false,uncertain=false,transcription
  const requests=[]
  const client={
    rpc:async()=>({data:{number:'+12025550101',ticket:'quick'}}),
    functions:{async invoke(name,{body}){
      assert.equal(name,'sales-voice')
      requests.push(body)
      const op=body.op.replace(/^in_/,'')
      if(op==='status')return {data:{answered,recording:false,transcription}}
      if(op==='transcribe')return uncertain?{error:Error()}:{data:{transcribing:true}}
      if(op==='end_transcription')return {data:{transcribing:false}}
      if(op==='reserve')return {data:{session:'fixture'}}
      return {data:{destination:'+12025550101'}}
    }}
  }
  const Phone=React.createContext(null)
  function Controls(){desk=React.useContext(Phone);return null}
  function Incoming(props){answer=props.answer;return null}
  const modules={
    react:React,'../lib/supabase':{supabase:client},'./SalesIncoming.jsx':{__esModule:true,default:Incoming},
    '../data/salesPhone.js':{...phone,phoneLine:cfg=>{
      active=cfg.active
      cfg.update({owner:true,phase:'Ready'})
      return {usable:()=>true,warm:()=>true,start:async()=>true,pulse(){},idle(){},close(){},report(){}}
    }}
  }
  const Voice=loadComponent('../apps/SalesVoice.jsx',name=>modules[name]||{}).default
  const mount=manager=>act(async()=>root.render(React.createElement(Voice,{Phone,org:'org',access:'ready',manager},React.createElement(Controls))))
  const button=label=>descendants(env.container).find(n=>n.tagName==='BUTTON'&&n.textContent===label)
  const click=label=>act(async()=>props(button(label)).onClick())
  const starts=()=>requests.filter(r=>r.op==='transcribe'||r.op==='in_transcribe')
  async function connect(start){
    answered=false
    await act(start)
    const job=active()
    const call={direction:'inbound',state:'ringing',telnyxIDs:{telnyxSessionId:'fixture'},options:{},
      peer:{instance:Object.assign(new EventTarget(),{connectionState:'connected'})},
      answer(){this.state='active';job.notify({type:'callUpdate',call:this})}}
    await act(async()=>job.notify({type:'callUpdate',call}))
    await act(async()=>t.mock.timers.tick(1500))
    assert.doesNotMatch(env.container.textContent,/Everyone agreed/)
    answered=true
    await act(async()=>t.mock.timers.tick(1500))
    if(transcription)assert.doesNotMatch(env.container.textContent,/Everyone agreed|Skip summary|Awaiting consent/)
    else assert.match(env.container.textContent,/AI summary · Awaiting consent/)
    assert.match(env.container.textContent,/Audio recording off/)
  }
  await mount(false)
  const outgoing=()=>desk.request('contact',new AbortController().signal)
  await connect(outgoing)
  await click('Keypad')
  assert.ok(button('Everyone agreed'))
  assert.equal(starts().length,0)
  const confirm=props(button('Everyone agreed')).onClick
  await act(async()=>Promise.all([confirm(),confirm()]))
  assert.deepEqual(starts().map(r=>[r.op,r.target,r.consent,r.review]),[['transcribe','contact',true,true]])
  assert.match(env.container.textContent,/AI summary · Transcribing/)
  await click('End call')
  assert.match(env.container.textContent,/AI summary requested/)
  await mount(true)
  await connect(()=>answer({id:'incoming',name:'Example'}))
  await act(async()=>confirm())
  assert.equal(starts().length,1)
  await click('Everyone agreed')
  assert.equal(starts()[1].op,'in_transcribe')
  assert.equal(starts()[1].id,'incoming')
  assert.ok(starts()[1].claim&&starts()[1].consent&&starts()[1].review)
  await click('Stop transcription')
  assert.equal(requests.at(-1).op,'in_end_transcription')
  await click('End call')
  assert.match(env.container.textContent,/Transcription stopped/)
  await connect(()=>desk.dial({number:'+12025550101'}))
  await click('Skip summary')
  await act(async()=>t.mock.timers.tick(3000))
  assert.equal(starts().length,2)
  assert.equal(button('Everyone agreed'),undefined)
  await click('End call')
  assert.match(env.container.textContent,/AI summary skipped/)
  await connect(outgoing)
  await click('End call')
  assert.match(env.container.textContent,/AI summary not started/)
  assert.equal(starts().length,2)
  uncertain=true
  await connect(outgoing)
  await click('Everyone agreed')
  assert.match(env.container.textContent,/Start unconfirmed/)
  await click('Stop transcription')
  assert.equal(requests.at(-1).op,'end_transcription')
  await click('End call')
  const before=requests.length
  for(const start of [outgoing,()=>answer({id:'incoming',name:'Example'}),()=>desk.dial({number:'+12025550101'})]){
    transcription='starting'
    await connect(start)
    assert.ok(button('Stop transcription'))
    transcription='on'
    await act(async()=>t.mock.timers.tick(1500))
    assert.match(env.container.textContent,/Transcribing both sides/)
    await click('End call')
    assert.match(env.container.textContent,/AI summary requested/)
  }
  transcription='starting'
  await connect(outgoing)
  await click('Stop transcription')
  transcription='on'
  await act(async()=>t.mock.timers.tick(1500))
  assert.match(env.container.textContent,/Transcription stopped/)
  await click('End call')
  transcription='uncertain'
  await connect(outgoing)
  assert.match(env.container.textContent,/Start unconfirmed/)
  await click('End call')
  assert.match(env.container.textContent,/AI summary unconfirmed/)
  assert.equal(requests.slice(before).some(r=>r.consent||r.review||r.op.endsWith('transcribe')),false)

})
