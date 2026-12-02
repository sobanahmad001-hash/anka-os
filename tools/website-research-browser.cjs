const assert=require('node:assert/strict'),fs=require('node:fs')
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')
async function main(){
 const {outputFiles}=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Research from './src/components/WebsitePageResearch.jsx';window.reopen=()=>{window.root?.unmount();window.root=createRoot(document.querySelector('main'));window.root.render(<Research project={{id:'project',organization_id:'org'}} page={{id:'page',revision:5,targets:[{locale:'en-PK'}]}}/>)};reopen();`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/(lib\/supabase\.js|context\/AuthContext\.jsx|data\/integrationRepository\.js)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.includes('AuthContext')?`export const useAuth=()=>({user:{id:'actor'}})`:a.path.includes('integrationRepository')?`export const integrations={listModelAllowlist:async()=>({connections:[{organization_level:true,status:'verified',provider:'openai',context_model_configurations:[{id:'model',model_id:'gpt-6.1-sol'}]}]})}`:`export const supabase=window.fixture`}))}}]})
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
 try{for(const width of [1440,390]){
  const p=await browser.newPage({viewport:{width,height:900}});await p.route('https://fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<html data-theme="dark"><main class="pipeline-pilot"></main></html>'}));await p.goto('https://fixture.test/');for(const n of fs.readdirSync('dist/assets').filter(n=>n.endsWith('.css')))await p.addStyleTag({content:fs.readFileSync('dist/assets/'+n,'utf8')});await p.addStyleTag({content:fs.readFileSync('src/components/projectPipelinePilot.css','utf8')})
  await p.evaluate(()=>{
   window.rows=[];window.calls=[];window.fixture={rpc(name,args){calls.push({name,args});let result
    if(name==='read_website_page_research')result={data:rows}
    else if(name==='prepare_project_shared_ai'){window.request=args;result={data:{organization_id:'org',project_id:'project',channel:'website',request_id:args.p_request,message_id:'message',dispatch_request_id:'dispatch',model_configuration_id:'model'}}}
    else if(name==='finish_project_shared_ai'){const answer={id:request.p_request,organization_id:'org',project_id:'project',channel:'website',body:'## Proposed brief\nCompare [Competitor](https://competitor.example/) and keep assigned targets pending review.',created_at:'2026-12-02',evidence:{action:'ai_reply',request_id:request.p_request,input:request.p_input,research:{status:'pending_review',observed_at:'2026-12-02T12:00:00Z',sources:[{url:'https://competitor.example/',title:'Competitor'}],actions:[{type:'search',queries:['property advisory Pakistan']}],limitations:'Assigned targets unchanged'}}};rows=[answer];result={data:answer}}
    else throw Error(name)
    const promise=Promise.resolve(result);promise.abortSignal=()=>promise;return promise
   },functions:{invoke:async(name,args)=>{calls.push({name,args});return {data:{status:'completed'}}}}}
  })
  await p.addScriptTag({content:outputFiles[0].text});await p.getByLabel('Request',{exact:true}).fill('Research this homepage against competitors and propose an intent and conversion brief.')
  await p.getByRole('button',{name:'Ask AI',exact:true}).click();await p.getByText('App-native research proposal · Pending review',{exact:true}).waitFor()
  assert.equal(await p.getByRole('link',{name:'Competitor',exact:true}).first().getAttribute('href'),'https://competitor.example/')
  await p.evaluate(()=>reopen());await p.getByText('App-native research proposal · Pending review',{exact:true}).waitFor()
  const calls=await p.evaluate(()=>calls);assert.equal(calls.filter(c=>c.name==='context-chat-runner').length,1);assert.equal(calls.find(c=>c.name==='prepare_project_shared_ai').args.p_input.page_id,'page');assert.ok(!calls.some(c=>c.name.startsWith('save_')))
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await p.getByRole('region',{name:'Website page chat',exact:true}).evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');console.log('PASS research request, exact page, cited proposal, reopen and no target writes',width);await p.close()
 }}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
