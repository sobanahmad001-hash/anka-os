import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url)
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/USER/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')
const out=process.argv[2]||'../../outputs/creative-workspace-browser'
await mkdir(out,{recursive:true})
const browser=await chromium.launch({headless:true,channel:'chrome'})
const results=[]
try{
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto((process.env.FIXTURE_URL||'http://127.0.0.1:5200/workspace.html'))
  await page.getByLabel('Describe your image',{exact:true}).fill('A refined residential interior with soft light. No logos.')
  await page.getByRole('tab',{name:'Video',exact:true}).click()
  await page.getByLabel('Describe your video',{exact:true}).fill('A slow camera move through the interior.')
  await page.getByRole('tab',{name:'Image',exact:true}).click()
  assert.match(await page.getByLabel('Describe your image',{exact:true}).inputValue(),/refined residential/)
  await page.getByRole('button',{name:'Prepare creative',exact:true}).click()
  await page.getByRole('button',{name:'Load available models',exact:true}).waitFor()
  const first=await page.evaluate(()=>({rows:fixture.rows.length,versions:fixture.versions.length,brief:fixture.briefs[0].id}))
  assert.equal(first.rows,1);assert.equal(first.versions,1)
  await page.getByRole('button',{name:'Prepare creative',exact:true}).click()
  await page.getByRole('button',{name:'Prepare creative',exact:true}).waitFor({state:'visible'})
  assert.equal(await page.evaluate(()=>fixture.versions.length),1)
  await page.getByRole('button',{name:'＋ New conversation',exact:true}).click()
  await page.getByRole('button',{name:/A refined residential interior/}).click()
  await page.getByLabel('Describe your image',{exact:true}).waitFor()
  assert.match(await page.getByLabel('Describe your image',{exact:true}).inputValue(),/refined residential/)
  await page.getByLabel('Describe your image',{exact:true}).fill('A revised interior with warm light.');
  await page.evaluate(()=>{fixture.loseSave=true});
  await page.getByRole('button',{name:'Prepare creative',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Simulated response loss'}).waitFor();
  assert.equal(await page.evaluate(()=>fixture.versions.length),2);
  await page.evaluate(()=>fixture.remount());
  await page.getByRole('button',{name:'Recover exact saved request',exact:true}).click();
  await page.getByRole('button',{name:'Load available models',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>fixture.versions.length),2);
  assert.match(await page.getByLabel('Describe your image',{exact:true}).inputValue(),/revised interior/);
  const crop=await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=100;const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,100,100);ctx.fillStyle='blue';ctx.fillRect(100,0,100,100);const original=await new Promise(r=>canvas.toBlob(r,'image/png'));const bytes=new Uint8Array(await original.arrayBuffer());const checksum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');const result=await fixture.renderImageEdit({bytes,mime_type:'image/png',checksum},{aspect:'1:1',x:1,y:0,zoom:1});const image=await createImageBitmap(new Blob([result.bytes],{type:'image/png'}));canvas.width=1080;canvas.height=1080;ctx.drawImage(image,0,0);const pixel=[...ctx.getImageData(540,540,1,1).data];image.close();return {pixel,width:result.width,height:result.height,originalPreserved:result.source_checksum===checksum,derived:result.checksum!==checksum}});assert.deepEqual(crop.pixel,[0,0,255,255]);assert.equal(crop.originalPreserved,true);assert.equal(crop.derived,true);assert.equal(crop.width,1080);
  await page.evaluate(()=>{fixture.membership={role:'member',department_id:'marketing'};fixture.remount()});
  await page.getByRole('button',{name:/A refined residential interior/}).click();
  assert.equal(await page.getByRole('button',{name:'Prepare creative',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Upload reference',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>fixture.versions.length),2);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
  assert.equal(overflow,false);assert.deepEqual(errors,[])
  await page.screenshot({path:`${out}/workspace-${width}.png`,fullPage:true})
  results.push({width,scope:'synthetic adapter; no provider or hosted writes',imageCrop:crop,readOnlyCreationDisabled:true,responseLossRecoveredWithoutDuplicate:true,createReopen:true,unchangedPrepareVersionCount:1,unsentTabDraftPreserved:true,horizontalOverflow:overflow})
  await context.close()
 }
 await writeFile(`${out}/result.json`,JSON.stringify(results,null,2));console.log(JSON.stringify(results))
}finally{await browser.close()}
