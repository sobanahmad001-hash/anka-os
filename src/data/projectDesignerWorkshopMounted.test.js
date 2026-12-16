import * as visuals from './workshopVisuals.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {elements, mountedEnvironment} from './testSupport/designVideoDom.js'
import * as media from './projectDesignerMedia.js'
import * as reel from './reelAssembly.js'
import * as creative from './creativeAssembly.js'

const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))]

function component(file, modules) {
  const module = {exports:{}}
  const {code} = transformSync(readFileSync(new URL('../components/'+file,import.meta.url),'utf8'),
    {loader:'jsx',format:'cjs',jsxFactory:'React.createElement'})
  new Function('require','module','exports','React',code)(key => key === 'react' ? React : modules[key], module, module.exports, React)
  return module.exports.default
}

function setup(t, respond) {
  const env = mountedEnvironment()
  const globals = {document:env.document, window:env.window, IS_REACT_ACT_ENVIRONMENT:true,
    sessionStorage:{getItem(){return null},removeItem(){},setItem(){}}}
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key,globalThis[key]]))
  Object.assign(globalThis,globals)
  const root = createRoot(env.container)
  t.after(async () => {await act(async () => root.unmount()); Object.assign(globalThis,previous)})
  const calls = [], renders = []
  const labels=[]
  const supabase = {rpc:async(name,args)=>{
    assert.equal(name,'workshop_visuals')
    if(args.p_action==='place'){labels.push(args);return {data:{saved:true}}}
    return {data:{approved:[],placements:{}}}
  },functions:{invoke:async (name,{body}) => {
    assert.equal(name,'project-design-media')
    calls.push(body)
    return {data:respond(body)}
  }}}
  const ReelAssembly = component('ReelAssembly.jsx',{'../data/reelAssembly.js':{
    ...reel, reelSupport:(_scope, options) => {
      assert.equal(options.preferMp4,true)
      return 'video/webm'
    },
    renderReel:async (frames,options) => {
      assert.equal(options.preferMp4,true)
      renders.push(frames)
      return {blob:new Blob(['render']), extension:'webm', width:1280, height:720}
    },
  }})
  const Workshop = component('ProjectDesignerWorkshop.jsx',{
    '../data/workshopVisuals.js':visuals, '../lib/supabase':{supabase}, '../data/projectDesignerMedia.js':media,
    '../data/creativeAssembly.js':creative, './ReelAssembly.jsx':ReelAssembly,
  })
  const mount = (key,assignment) => act(async () => root.render(React.createElement(Workshop,{
    key,assignment,actorId:'user',project:{project_id:key,project_name:key},
  })))
  const all = type => elements(env.container,type)
  const find = label => all('button').find(node => node.textContent.includes(label))
  const click = label => act(async () => props(find(label)).onClick())
  const change = (node, target) => act(async () => props(node).onChange({target}))
  return {mount,all,find,click,change,calls,renders,labels}
}

const state = {enabled:true, jobs:[], reels:[], can_generate:false, remaining_microusd:5000000, available_kinds:[]}

function referenceUI(t,ui) {
  const prior = globalThis.createImageBitmap
  t.after(() => {globalThis.createImageBitmap = prior})
  globalThis.createImageBitmap = async () => ({close(){}})
  const input = () => ui.all('input').find(node => props(node)['aria-label'] === 'Reference image')
  const checkbox = () => ui.all('input').find(node => props(node).type === 'checkbox')
  const attach = (n=1) => ui.change(input(),{files:[
    new File([Uint8Array.of(137,80,78,71,13,10,26,10,n)],'sample.png',{type:'image/png'}),
  ]})
  return {attach, checkbox, consent:checked => ui.change(checkbox(),{checked})}
}

for (const kind of ['image','video']) {
  test(kind+' prompt previews locally and sends one confirmed reference with the exact paid operation', async t => {
    const ui = setup(t, body => {
      if (body.action === 'attach') return {id:'asset',checksum:body.checksum}
      if (body.action === 'quote') return {cost_microusd:100000,expires_at:new Date(Date.now()+60000).toISOString()}
      if (body.action === 'generate') return {id:'job',status:'pending'}
      return {...state,can_generate:true,available_kinds:[kind]}
    })
    const ref = referenceUI(t,ui)
    await ui.mount('assigned')
    if (kind === 'video') await ui.click('Video')
    await ui.change(ui.all('textarea')[0],{value:'Show a sunlit exterior'})
    await ref.attach()
    assert.ok(props(ui.all('img')[0]).src.startsWith('blob:'))
    assert.equal(props(ui.find('Check price')).disabled,true)
    await ui.click('Check price')
    await ref.consent(true)
    assert.equal(ui.calls.length,1)
    await ui.click('Check price')
    assert.deepEqual(ui.calls.map(body => body.action),['list','attach','quote'])
    const [,upload,quote] = ui.calls
    assert.equal(upload.project_id,'assigned')
    assert.equal(quote.kind,kind)
    assert.deepEqual(quote.reference,{id:'asset',checksum:upload.checksum,consent:true})
    assert.equal('base64' in quote,false)
    await ui.click('Confirm and generate')
    assert.deepEqual(ui.calls[3],{...quote,action:'generate',cost_microusd:100000})
    assert.equal(ui.all('img').length,0)
  })
}

test('editing or removing a reference invalidates quotes and switching format resets consent', async t => {
  const ui = setup(t, body => {
    if (body.action === 'attach') return {id:'asset',checksum:body.checksum}
    if (body.action === 'quote') return {cost_microusd:100000,expires_at:new Date(Date.now()+60000).toISOString()}
    return {...state,can_generate:true,available_kinds:['image','video']}
  })
  const ref = referenceUI(t,ui)
  await ui.mount('assigned')
  await ui.change(ui.all('textarea')[0],{value:'Daylight'})
  await ref.attach()
  await ref.consent(true)
  await ui.click('Check price')
  assert.ok(ui.find('Confirm and generate'))
  await ref.consent(false)
  assert.equal(props(ui.find('Check price')).disabled,true)
  await ref.consent(true)
  await ui.click('Check price')
  assert.equal(ui.calls[1].request_id,ui.calls[3].request_id)
  await ref.attach(2)
  assert.equal(props(ref.checkbox()).checked,false)
  assert.equal(props(ui.find('Check price')).disabled,true)
  await ref.consent(true)
  await ui.click('Check price')
  assert.notEqual(ui.calls[1].request_id,ui.calls[5].request_id)
  await ui.click('Video')
  assert.equal(props(ref.checkbox()).checked,false)
  await ref.consent(true)
  await ui.click('Check price')
  await ui.click('Remove image')
  assert.equal(ui.find('Confirm and generate'),undefined)
  assert.equal(ui.all('img').length,0)
  await ui.click('Check price')
  assert.equal(ui.calls.at(-1).action,'quote')
  assert.equal('reference' in ui.calls.at(-1),false)
  assert.ok(ui.calls.every(body => body.action !== 'generate'))
})

test('blocked generation allows drafting and reference preview with no attachment transfer or quote', async t => {
  const ui = setup(t, () => state)
  const ref = referenceUI(t,ui)
  await ui.mount('assigned')
  await ui.change(ui.all('textarea')[0],{value:'Preview'})
  await ref.attach()
  await ref.consent(true)
  assert.equal(ui.all('img').length,1)
  assert.equal(props(ui.find('Check price')).disabled,true)
  await ui.click('Check price')
  await ui.mount('other')
  assert.equal(ui.all('img').length,0)
  assert.equal(props(ui.all('textarea')[0]).value,'')
  assert.deepEqual(ui.calls.map(body => body.action),['list','list'])
})

test('scoped exports prefer MP4 while other workflows keep WebM preference', () => {
  const browser = (...formats) => ({
    HTMLCanvasElement:{prototype:{captureStream(){}}},
    MediaRecorder:{isTypeSupported:type => formats.includes(type)},
  })
  const mp4 = 'video/mp4', vp9 = 'video/webm;codecs=vp9', vp8 = 'video/webm;codecs=vp8'
  const project = {preferMp4:true}
  const social = 'video/mp4;codecs=avc1,mp4a.40.2'
  assert.equal(reel.reelSupport(browser(social,mp4,vp9,vp8),project),social)
  assert.equal(reel.reelSupport(browser(social,mp4,vp9,vp8)),vp9)
  assert.equal(reel.reelSupport(browser(mp4,vp9,vp8),project),mp4)
  assert.equal(reel.reelSupport(browser(mp4,vp9,vp8)),vp9)
  assert.equal(reel.reelSupport(browser(vp9,vp8),project),vp9)
  assert.equal(reel.reelSupport(browser(vp8),project),vp8)
  assert.equal(reel.reelSupport(browser(),project),null)
})

test('scope switch removes media and generation only runs after confirming the exact quote', async t => {
  const ui = setup(t, body => {
    if (body.project_id !== 'authorized') return {enabled:false}
    if (body.action === 'quote') return {cost_microusd:125000,expires_at:new Date(Date.now()+60000).toISOString()}
    if (body.action === 'generate') return {id:'job',status:'pending'}
    return {...state,can_generate:true,available_kinds:['image']}
  })
  await ui.mount('authorized')
  await ui.change(ui.all('textarea')[0],{value:'Home exterior'})
  await ui.click('Check price')
  assert.deepEqual(ui.calls.map(body => body.action),['list','quote'])
  assert.ok(ui.find('Confirm and generate image for $0.125'))
  await ui.click('Confirm and generate')
  assert.deepEqual(ui.calls[2],{...ui.calls[1],action:'generate',cost_microusd:125000})
  await ui.mount('unassigned')
  assert.equal(ui.all('button').length,0)
  assert.deepEqual(ui.calls.at(-1),{action:'list',project_id:'unassigned'})
})

test('local website clip passes verification and prepares a landscape download without any server write', async t => {
  const ui = setup(t, () => state)
  await ui.mount('assigned')
  assert.equal(props(ui.find('Check price')).disabled,true)
  await ui.click('Video')
  await ui.click('Edit a local video')
  assert.ok(ui.all('p').some(node => node.textContent.includes('WebM only')))
  assert.equal(props(ui.all('select')[0]).value,'16:9')
  const file = new File([Uint8Array.of(0,0,0,24,102,116,121,112,105,115,111,109)],'house.mp4',{type:'video/mp4'})
  const input = ui.all('input').find(node => props(node).multiple)
  await ui.change(input,{files:[file]})
  const choose = () => ui.all('select').find(node => node.textContent.includes('house.mp4'))
  await act(async () => {for(let i=0;i<20&&!choose();i++) await new Promise(resolve => setTimeout(resolve,10))})
  await ui.change(choose(),{value:props(choose().options[1]).value})
  await ui.change(ui.all('input').find(node => props(node).maxLength === 180),{value:'Hero'})
  assert.equal(props(ui.find('Save reel version')).disabled,true)
  await ui.click('Prepare reel preview')
  await act(async () => {for(let i=0;i<20&&!ui.renders.length;i++) await new Promise(resolve => setTimeout(resolve,10))})
  assert.equal(ui.renders[0][0].aspect,'16:9')
  assert.equal(ui.renders[0][0].bytes.length,file.size)
  assert.equal(props(ui.all('a')[0]).download,'reel.webm')
  assert.deepEqual(ui.calls,[{action:'list',project_id:'assigned'}])
})

test('local image editor crops and captions a PNG without generation or upload', async t => {
  const ui = setup(t, () => state)
  const prev = globalThis.createImageBitmap
  t.after(() => {globalThis.createImageBitmap = prev})
  globalThis.createImageBitmap = async () => ({width:720,height:540,close(){}})
  const create = document.createElement.bind(document)
  const captions = [], downloads = []
  document.createElement = tag => {
    const element = create(tag)
    if (tag === 'canvas') {
      element.getContext = () => ({
        drawImage(){}, fillRect(){}, createLinearGradient:() => ({addColorStop(){}}),
        fillText:value => captions.push(value),
      })
      element.toDataURL = type => 'data:'+type
    }
    if (tag === 'a') element.click = () => downloads.push([element.download,element.href])
    return element
  }
  await ui.mount('assigned')
  const file = new File(['fixture'],'house.png',{type:'image/png'})
  await ui.change(ui.all('input').find(node => props(node).type === 'file' && !props(node)['aria-label']),{files:[file]})
  await ui.change(ui.all('select').at(-1),{value:'1:1'})
  await ui.change(ui.all('input').find(node => props(node).maxLength === 48),{value:'Home'})
  assert.equal(ui.all('canvas')[0].width,1080)
  assert.equal(ui.all('canvas')[0].height,1080)
  assert.equal(captions.at(-1),'Home')
  await ui.click('Download PNG')
  assert.deepEqual(downloads,[['design-1x1.png','data:image/png']])
  assert.deepEqual(ui.calls,[{action:'list',project_id:'assigned'}])
})

for (const kind of ['image','video']) {
  test(kind+' repeat grant confirms in one click and keeps the same operation on retry', async t => {
    let attempts = 0
    const cost = kind === 'image' ? 3200 : 375000
    const ui = setup(t, body => {
      if (body.action === 'attach') return {id:'asset',checksum:body.checksum}
      if (body.action === 'quote') return {cost_microusd:cost,expires_at:new Date(Date.now()+60000).toISOString()}
      if (body.action === 'generate') {
        if (++attempts === 1) throw Error('Offline')
        return {id:'job',status:'provider_pending'}
      }
      return {...state,can_generate:true,direct_generation:true,available_kinds:['image','video']}
    })
    const ref = referenceUI(t,ui)
    await ui.mount('assigned')
    if (kind === 'video') await ui.click('Video')
    await ui.change(ui.all('textarea')[0],{value:'Sunlit exterior'})
    assert.equal(ui.find('Check price'),undefined)
    await ref.attach()
    assert.equal(props(ui.find('Confirm and generate')).disabled,true)
    await ref.consent(true)
    await ui.click('Confirm and generate')
    assert.deepEqual(ui.calls.map(c=>c.action),['list','attach','quote','generate'])
    await ui.click('Confirm and generate')
    assert.deepEqual(ui.calls[3],ui.calls[4])
    assert.equal(ui.calls[5].action,'list')
    assert.ok(!props(ui.find('Confirm and generate')).disabled)
    await ui.click('Confirm and generate')
    assert.notEqual(ui.calls[6].operation_id,ui.calls[2].operation_id)
    assert.equal(ui.calls[7].action,'generate')
  })
}

test('page planning stays local until confirmation and labels the exact operation',async t=>{
  const ui=setup(t,body=>{
    if(body.action==='quote')return {cost_microusd:3200,expires_at:new Date(Date.now()+60000).toISOString()}
    if(body.action==='generate')return {id:'ready',status:'provider_pending'}
    return {...state,can_generate:true,direct_generation:true,available_kinds:['image']}
  })
  await ui.mount('assigned',{card:{kind:'project_task',id:'card',title:'Page'},page:{title:'Gardens'},
    brand:{version:1,guide:'Warm sunlight'},brief:{approved:true,copy:'## Process\nShow paving'}})
  await ui.click('Process')
  await ui.click('Portrait photo')
  assert.match(props(ui.all('textarea')[0]).value,/Warm sunlight/)
  assert.match(props(ui.all('textarea')[0]).value,/Show paving/)
  assert.deepEqual(ui.calls.map(c=>c.action),['list'])
  assert.equal(ui.labels.length,0)
  await ui.click('Confirm and generate')
  assert.deepEqual(ui.calls.map(c=>c.action),['list','quote','generate','list'])
  assert.equal(ui.calls[2].aspect,'9:16')
  assert.deepEqual(ui.labels[0].p_input,{card:'card',kind:'project_task',section:'Process',operation:ui.calls[2].operation_id})
})
