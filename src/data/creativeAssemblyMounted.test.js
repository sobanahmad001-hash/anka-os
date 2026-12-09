import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment,elements} from './testSupport/designVideoDom.js'
import * as assembly from './creativeAssembly.js'
import * as imageEdit from './creativeImageEdit.js'
const props=node=>node[Object.keys(node).find(key=>key.startsWith('__reactProps$'))]
test('response loss recovers the same composition after remount; a different scope cannot inherit it',async t=>{
 const env=mountedEnvironment(),keys=['document','window','IS_REACT_ACT_ENVIRONMENT','sessionStorage'],prior=Object.fromEntries(keys.map(k=>[k,globalThis[k]])),storage=new Map()
 Object.assign(globalThis,{document:env.document,window:env.window,IS_REACT_ACT_ENVIRONMENT:true,sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}})
 const module={exports:{}},code=transformSync(readFileSync(new URL('../components/CreativeAssembly.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
 new Function('require','module','exports','React',code)(key=>key==='react'?React:key.includes('creativeImageEdit')?imageEdit:assembly,module,module.exports,React)
 const root=createRoot(env.container),calls=[]
 t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,prior)})
 const jobs=[{id:'job',status:'ready',outputs:['a','b'].map(id=>({id,mime_type:'image/png',checksum:'a'.repeat(64)}))}]
 const render=async key=>act(async()=>root.render(React.createElement(module.exports.default,{key,recoveryKey:key,jobs,access:{},onSave:async value=>{calls.push(value);if(calls.length===1)throw Error('Response lost')}})))
 await render('actor:project:campaign')
 const select=()=>elements(env.container,'select').find(n=>props(n)['aria-label']==='Add retained still')
 await act(async()=>props(select()).onChange({target:{value:'a'}}));await act(async()=>props(select()).onChange({target:{value:'b'}}))
 await act(async()=>props(elements(env.container,'input')[0]).onChange({target:{value:'Review creative'}}))
 const save=()=>elements(env.container,'button').find(n=>n.textContent==='Save composition')
 const findSelect=value=>elements(env.container,'select').find(n=>props(n).value===value)
 await act(async()=>props(findSelect('1:1')).onChange({target:{value:'4:5'}}))
 await act(async()=>props(findSelect(1)).onChange({target:{value:'0.5'}}))
 await act(async()=>props(save()).onClick())
 assert.equal(calls.length,1)
 assert.deepEqual(calls[0].canvas,{width:540,height:675})
 assert.ok(calls[0].frames.every(frame=>frame.crop.aspect==='4:5'&&frame.canvas.width===540&&frame.canvas.height===675&&frame.checksum==='a'.repeat(64)))
 await act(async()=>root.render(null));await render('actor:project:campaign')
 assert.match(env.container.textContent,/Recovered the original save request/)
 await act(async()=>props(save()).onClick())
 assert.deepEqual(calls[1],calls[0])
 await act(async()=>root.render(null))
 jobs[0].outputs[0].checksum='b'.repeat(64)
 await render('actor:project:campaign')
 await act(async()=>props(save()).onClick())
 assert.equal(calls.length,2)
 assert.match(env.container.textContent,/Recovered original identity changed/)

 await act(async()=>root.render(React.createElement(module.exports.default,{key:'reopen',jobs,access:{},initial:{id:'fixture-save',title:'Saved',format:'carousel',frames:calls[0].frames,delay_ms:1000}})))
 assert.ok(findSelect('4:5'));assert.ok(findSelect(.5))
 assert.equal(elements(env.container,'canvas').length,2)
 for(const node of elements(env.container,'canvas'))assert.deepEqual([props(node).width,props(node).height],[540,675])
 await render('actor:other-project:campaign')
 assert.equal(props(elements(env.container,'input')[0]).value,'')
 assert.equal(props(save()).disabled,true)
})
