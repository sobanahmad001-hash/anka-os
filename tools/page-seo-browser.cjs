const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {build}=require('esbuild')
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')
async function main(){
 const dir=process.cwd()
 const {outputFiles}=await build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import Pilot from './src/components/ProjectPipelinePilot.jsx';const repo={read:async()=>({plan_version:1,can_manage:false})};function App(){const [params,setParams]=useState(new URLSearchParams('pipelineService=website'));const [project,setProject]=useState('fixture');window.switchProject=setProject;return <MemoryRouter><Pilot workspace={{project:{id:project,organization_id:'org',name:'Fixture project'},engagement:{id:'e'}}} rows={[{key:'page:page',title:'Fixture page',group:'Website',href:'/page',manualSeoReview:{passed:true,date:'1 December 2026'}}]} searchParams={params} setSearchParams={setParams} stageRepository={repo}/></MemoryRouter>}createRoot(document.querySelector('main')).render(<App/>);`,resolveDir:dir,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'api',setup(b){b.onResolve({filter:/WebsitePageResearch\.jsx$/},()=>({path:'research',namespace:'research-qa'}));b.onLoad({filter:/.*/,namespace:'research-qa'},()=>({contents:'export default function Research(){return null}'}));b.onResolve({filter:/lib\/supabase\.js$/},()=>({path:'api',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:'export const supabase=window.fixture'}))}}]})
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true})
 try{for(const width of [1440,390]){
  const p=await browser.newPage({viewport:{width,height:900}})
  p.on('pageerror',e=>console.error('PAGE ERROR',e.message)); await p.route('**/*',r=>r.abort())
  await p.setContent('<main></main>')
  for(const name of fs.readdirSync('dist/assets').filter(n=>n.endsWith('.css')))await p.addStyleTag({content:fs.readFileSync(path.join('dist/assets',name),'utf8')})
  await p.evaluate(()=>{
   window.calls=[];window.fixture={rpc:async(name,args)=>{calls.push({name,args});if(args.p_project==='pending')return new Promise(r=>window.delayed=r);if(args.p_project==='error')return {error:{message:'Denied'}};
    const page={id:'page',url:'https://example.com/service/',mode:'targets',targets:[{query:'Assigned keyword',role:'primary',intent:'Choose service',locale:'en'}],brief:'Earlier review preserved\nNext action: Verify revised description.'}
    if(name==='website_page_index')return {data:{items:[page]}}
    if(name==='website_index_inspection')return {data:args.p_project==='missing'?null:{url:page.url,site:'https://example.com/',observedAt:'2026-12-01T12:00:00Z',result:{state:'ready',verdict:'NEUTRAL',coverageState:'Discovered - currently not indexed',lastCrawlTime:'2026-11-01T00:00:00Z'}}}; if(name==='gsc_page_performance')return {data:args.p_project==='missing'?null:{site:'sc-domain:example.com',start:'2026-10-01',end:'2026-10-28',synced:'2026-10-30T12:00:00Z',totals:{clicks:0,impressions:15,ctr:0,position:8.1},queries:[{query:'Observed query',clicks:0,impressions:15,ctr:0,position:null}]}}
    if(name==='website_page_health')return {data:[{id:'page',url:page.url,source:{url:page.url,observedAt:'2026-10-30T12:00:00Z',meta:{url:page.url,title:'Retained title',description:'',h1:'Service',canonical:page.url,status:200}},manual:args.p_project==='missing'?null:{recheck_required:true,check:{checked_at:'2026-10-01',evidence:{indexed:true}}},work:[]}]}
    throw Error('Unexpected RPC '+name)
   }}
  })
  await p.addScriptTag({content:outputFiles[0].text})
  await p.getByText('Page SEO reviews',{exact:true}).click()
  await p.getByRole('button',{name:/Fixture page/}).click()
  const panel=p.getByRole('region',{name:'Page SEO details',exact:true})
  await panel.getByText('Assigned keyword',{exact:true}).waitFor({timeout:5000}).catch(async e=>{console.log(await p.locator('body').innerText());throw e})
  await panel.getByText('Observed query',{exact:true}).waitFor()
  await panel.getByText('Manual indexing evidence',{exact:true}).click(); await panel.getByText(/Historical result: Indexed · recheck required/).waitFor()
  await panel.getByText('Retained title',{exact:true}).waitFor()
  await panel.getByText('Missing in retained observation',{exact:true}).waitFor()
  await panel.getByText('Verify revised description.',{exact:true}).waitFor()
  await panel.getByText(/Stored report needs a freshness check/).waitFor()
  await panel.getByText('Unmeasured',{exact:true}).waitFor()
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow')
  await p.getByRole('button',{name:'Back to pipeline',exact:true}).click()
  await p.getByText('Page SEO reviews',{exact:true}).click()
  await p.getByRole('button',{name:/Fixture page/}).click()
  await panel.getByText('Assigned keyword',{exact:true}).waitFor({timeout:5000}).catch(async e=>{console.log(await p.locator('body').innerText());throw e})
  await p.evaluate(()=>switchProject('missing'))
  await panel.getByText('No completed Search Console import for this project.').waitFor()
  await panel.getByText('Google index status unknown · no saved URL Inspection.').waitFor()
  await p.evaluate(()=>switchProject('pending'))
  await panel.getByText('Loading page evidence…').waitFor()
  assert.equal(await panel.getByText('Assigned keyword',{exact:true}).count(),0)
  await p.evaluate(()=>switchProject('error'))
  await panel.getByText('Page evidence unavailable.').waitFor()
  await p.evaluate(()=>delayed({data:{items:[{id:'page',targets:[{query:'Leaked old project'}]}]}}))
  assert.equal(await panel.getByText('Leaked old project').count(),0)
  assert.ok(await p.evaluate(()=>calls.every(c=>['website_page_index','website_page_health','gsc_page_performance','website_index_inspection'].includes(c.name))))
  console.log('PASS',width,'same Work page card, reopen, exact targets versus observed metrics, unknown indexation, stale and missing data, scope switch, read-only RPCs, no overflow')
  await p.close()
 }}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})

