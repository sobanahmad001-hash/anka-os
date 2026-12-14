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
  const supabase = {functions:{invoke:async (name,{body}) => {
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
    '../lib/supabase':{supabase}, '../data/projectDesignerMedia.js':media,
    '../data/creativeAssembly.js':creative, './ReelAssembly.jsx':ReelAssembly,
  })
  const mount = key => act(async () => root.render(React.createElement(Workshop,{
    key,actorId:'user',project:{project_id:key,project_name:key},
  })))
  const all = type => elements(env.container,type)
  const find = label => all('button').find(node => node.textContent.includes(label))
  const click = label => act(async () => props(find(label)).onClick())
  const change = (node, target) => act(async () => props(node).onChange({target}))
  return {mount,all,find,click,change,calls,renders}
}

const state = {enabled:true, jobs:[], reels:[], can_generate:false, remaining_microusd:5000000, available_kinds:[]}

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
  assert.equal(ui.find('Check price'),undefined)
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
  await ui.change(ui.all('input')[0],{files:[file]})
  await ui.change(ui.all('select')[0],{value:'1:1'})
  await ui.change(ui.all('input').find(node => props(node).maxLength === 48),{value:'Home'})
  assert.equal(ui.all('canvas')[0].width,1080)
  assert.equal(ui.all('canvas')[0].height,1080)
  assert.equal(captions.at(-1),'Home')
  await ui.click('Download PNG')
  assert.deepEqual(downloads,[['design-1x1.png','data:image/png']])
  assert.deepEqual(ui.calls,[{action:'list',project_id:'assigned'}])
})
