const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const id=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
async function main(){
 const output=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import View from './src/components/WebsiteDesignPublication.jsx';window.reopen=()=>{window.root?.unmount();window.root=createRoot(document.querySelector('main'));window.root.render(<View {...window.props}/>)};window.reopen();`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/lib\/supabase\.js$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase=window.fixture'}))}}]});
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{for(const width of [1440,390]){
  const p=await browser.newPage({viewport:{width,height:900}});await p.route('https://fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));await p.goto('https://fixture.test/');
  await p.evaluate(({ids})=>{
   const [org,project,page,reply,approval,actor,engagement,target,site,qa,pub,reviewId]=ids;
   const scope={organization_id:org,project_id:project,engagement_id:engagement};
   window.props={project:{id:project,organization_id:org},page:{id:page},row:{id:reply,evidence:{design:{scope:{page_url:'https://fixture.test/advisory/'}}}},approval:{id:approval},actorId:actor};window.calls=[];window.sources=[];window.fixtureHistory=[];
   window.fixture={rpc:async()=>({data:{...scope,page_id:page,reply_id:reply}}),functions:{invoke:async(_name,{body})=>{window.calls.push(body);let data;
    if(body.action==='workspace')data={...scope,connections:[],targets:[{id:target,current:true,base_url:'https://fixture.test',site_id:site}],choices:[],history:[]};
    else if(body.action==='design-status')data={...scope,page_id:page,reply_id:reply,sources:window.sources,history:window.fixtureHistory};
    else if(body.action==='prepare-design'){window.sources=[{id:body.request_id,target_id:target,proof:{manifest:{draft_approval_id:approval,source_draft:{post_id:30},origin:'https://fixture.test',page:{path:'/advisory',title:'Fixture advisory'}}}}];data=window.sources[0]}
    else if(body.action==='accept-design-qa'){Object.assign(window.sources[0],{qa_receipt_id:qa,qa_created_at:new Date().toISOString(),evidence:body.evidence});data={id:qa}}
    else if(body.action==='approve-design-publication'){window.sources[0].approval_id=pub;data={id:pub}}
    else if(body.action==='inventory')data={inventory:{theme_sha256:'a'.repeat(64),posts:[{path:'/advisory',post_id:8,revision:2,sha256:'b'.repeat(64)}]}};
    else if(body.action==='review')data={kind:'publication',review_id:reviewId,review_sha256:'c'.repeat(64),snapshot:{scope,target:{target_id:target,origin:'https://fixture.test'},site_version_id:reply,pages:[{...body.pages[0],path:'/advisory'}]}};
    else if(body.action==='publish'){data={...scope,status:'succeeded',request_id:body.request_id};window.fixtureHistory=[{request_id:body.request_id,status:'succeeded',created_at:new Date().toISOString()}]}
    else if(body.action==='recover')data={...scope,status:'succeeded',request_id:body.request_id};else throw Error('Unexpected '+body.action);
    return {data:{data}};
   }}};
  },{ids:Array.from({length:12},(_,i)=>id(i+1))});
  await p.addScriptTag({content:output.outputFiles[0].text});
  await p.getByLabel('Publication destination',{exact:true}).selectOption(id(8));await p.getByRole('button',{name:'Verify saved draft for publication',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'Record publication QA',exact:true}).isDisabled(),true);
  await p.getByLabel('I tested the saved WordPress draft on desktop',{exact:true}).check();await p.getByLabel('I tested the saved WordPress draft on mobile',{exact:true}).check();await p.getByLabel('Publication QA evidence',{exact:true}).fill('Fixture desktop and mobile reviewed');await p.getByRole('button',{name:'Record publication QA',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'Approve version for publication',exact:true}).isDisabled(),true);await p.getByLabel(/I approve this exact saved design/).check();await p.getByRole('button',{name:'Approve version for publication',exact:true}).click();await p.getByRole('button',{name:'Review live destination',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'Publish approved version',exact:true}).isDisabled(),true);await p.getByLabel('Publish this exact approved version to this public destination now',{exact:true}).check();await p.getByRole('button',{name:'Publish approved version',exact:true}).click();await p.getByRole('status').waitFor();
  await p.evaluate(()=>window.reopen());await p.getByRole('button',{name:'Reopen publication receipt',exact:true}).click();await p.getByRole('status').waitFor();
  const calls=await p.evaluate(()=>window.calls),writes=calls.filter(c=>c.action==='publish');assert.equal(writes.length,1);assert.equal(calls.filter(c=>c.action==='recover').length,1);assert.equal(writes[0].review_id,id(12));assert.equal(writes[0].confirmed,true);assert.equal(calls.find(c=>c.action==='prepare-design').reply_id,id(4));assert.equal(calls.find(c=>c.action==='review').pages[0].post_id,8);console.log('PASS publication approval and receipt reopen',width);await p.close();
 }}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});

