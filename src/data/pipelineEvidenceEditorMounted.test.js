import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {transformSync} from 'esbuild'
import {mountedEnvironment} from './testSupport/n1bMountedDom.js'
import * as stages from './projectStagePlan.js'

test('choosing a stage writes only on save and confirms the exact versioned card receipt',async()=>{
  const env=mountedEnvironment(),previous={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window:env.window,document:env.document,IS_REACT_ACT_ENVIRONMENT:true})
  const calls=[]
  const modules={react:React,'../data/projectStagePlan.js':stages,'../lib/supabase.js':{supabase:{functions:{invoke:async(name,{body})=>{
    calls.push({name,body});return {data:{data:{id:body.workItemId,phase_key:body.phaseKey,row_version:4}}}
  }}}}}
  const module={exports:{}},root=createRoot(env.container)
  const code=transformSync(readFileSync(new URL('../components/PipelineEvidenceEditor.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsxFactory:'React.createElement'}).code
  new Function('require','module','exports','React',code)(key=>modules[key],module,module.exports,React)
  const nodes=n=>[n,...n.childNodes.flatMap(nodes)],props=n=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))]||{}
  const elements=tag=>nodes(env.container).filter(n=>n.nodeName===tag)
  let refreshes=0
  try{
    await act(async()=>root.render(React.createElement(module.exports.default,{
      workspace:{project:{id:'project',organization_id:'org'},engagement:{id:'engagement'}},
      rows:[{key:'engagement_work_item:card',title:'Guide',rowVersion:3}],onRefresh:()=>refreshes++
    })))
    await act(async()=>props(elements('SELECT')[0]).onChange({target:{value:'engagement_work_item:card'}}))
    await act(async()=>props(elements('SELECT')[1]).onChange({target:{value:'branding.identity'}}))
    assert.deepEqual(calls,[])
    await act(async()=>props(elements('BUTTON')[0]).onClick())
    assert.deepEqual(calls,[{name:'work-items',body:{action:'set_pipeline_evidence_phase',organizationId:'org',projectId:'project',engagementId:'engagement',workItemId:'card',expectedRowVersion:3,phaseKey:'branding.identity'}}])
    assert.equal(refreshes,1);assert.match(env.container.textContent,/Saved the stage evidence link/)
  }finally{await act(async()=>root.unmount());Object.assign(globalThis,previous)}
})
