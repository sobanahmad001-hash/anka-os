import {PGlite} from '@electric-sql/pglite'
import {handle} from '../../../supabase/functions/sphere-prepare/index.ts'
import {runLab,cases} from '../suite.mjs'
const $=s=>document.getElementById(s)
const label={
  onboarding:'Project setup',planning:'Service planning',execution:'Staff handoffs',recovery:'Draft recovery',
  publishers:'Publishing permissions','portfolio-evidence':'Version and delivery evidence',recurrence:'Recurring work',
  sites:'Website library',channels:'Channel permissions',prepare:'AI budget and access',results:'Results and follow-up',
  'website-checks':'Website checks',portfolio:'Project isolation',accept:'Email handoff',links:'Record links',holds:'Publication holds',media:'Media recovery',ten:'Ten-site reuse and rollback'
}
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const unpack=async s=>new Response(new Blob([decode(s)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
async function setup() {
  const parts=JSON.parse($('parts').textContent)
  const [wasm,init,fs,sql]=await Promise.all([parts.wasm,parts.init,parts.fs,parts.fixture].map(unpack))
  const url=URL.createObjectURL(new Blob([decode(parts.crypto)],{type:'application/gzip'}))
  const pgcrypto={name:'pgcrypto',setup:async()=>({bundlePath:new URL(url)})}
  try{
    const db=await PGlite.create({extensions:{pgcrypto},pgliteWasmModule:await WebAssembly.compile(wasm),initdbWasmModule:await WebAssembly.compile(init),fsBundle:new Blob([fs])})
    return {db,handle,...JSON.parse(new TextDecoder().decode(sql))}
  } finally {URL.revokeObjectURL(url)}
}
let records=[], info, section
const totals=Object.fromEntries(Array.from($('scope').options,o=>[o.value,Number(o.text.match(/\d+/)[0])]))
$('scope').onchange=()=>{
 if(!info)$('count').textContent='0 / '+totals[$('scope').value]
}
function render(){
  $('passed').textContent=records.length
  $('count').textContent=records.length+' / '+info.total
  $('progress').value=records.length
  $('trail').replaceChildren()
  records.forEach(row=>{
    const line=document.createElement('li')
    const title=document.createElement('span');title.textContent=row.title
    const status=document.createElement('b');status.textContent='✓ Passed'
    line.append(title,status)
    $('trail').append(line)
  })
}
function update(name,r){
  const title=label[name]||cases[name.split('/')[1]]||name
  records.push({name,title,...r})
  $('status').textContent='Passed · '+title
  if(r.body){
    $('copy').textContent=r.body
    $('notes').textContent=r.details.instructions
    $('review').textContent=r.checks?.join(' ')||'Review required'
    $('preview').hidden=false
  }
  render()
}
$('run').onclick=async()=>{
  records=[]
  section=$('scope').value
  info={scope:section,total:totals[section],started:new Date().toISOString(),provider:'Simulated',status:'running'}
  $('run').disabled=$('scope').disabled=$('export').disabled=true
  $('run').textContent='Running…'
  $('progress').max=info.total
  $('status').textContent='Creating a fresh database…'
  $('status').className=''
  $('preview').hidden=true
  $('finish').textContent='In progress'
  render()
  try{
    const lab=await setup()
    await runLab({...lab,section,report:update})
    if(info.total!==records.length)throw Error('Incomplete test set')
    info.status='passed'
    $('status').textContent='Checks passed. The temporary database has been discarded.'
    $('finish').textContent='Passed'
  }catch(e){
    info.status='failed'
    $('status').className='fail'
    $('status').textContent='Stopped · '+e.message.slice(0,175)
    $('finish').textContent='Stopped'
    console.error(e)
  }finally{
    info.finished=new Date().toISOString()
    $('run').textContent='Run again'
    $('run').disabled=$('scope').disabled=$('export').disabled=false
  }
}
$('export').onclick=()=>{
 const link=document.createElement('a')
 link.download='Anka_Lab_Results.json'
 link.href=URL.createObjectURL(new Blob([JSON.stringify({...info,records},null,2)],{type:'application/json'}))
 link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}
