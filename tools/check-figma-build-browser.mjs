import {pathToFileURL} from 'node:url'
import {mkdir,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const {chromium}=await import(pathToFileURL(process.argv[2])),out=process.argv[3]
await mkdir(out,{recursive:true})
const browser=await chromium.launch({headless:true,executablePath:process.argv[4]})
const results=[]
let currentPage
try{for(const width of [1440,390]){
 const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'}),page=await context.newPage()
 currentPage=page;page.setDefaultTimeout(10000)
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Fixture page error:',e.message)})
 page.on('console',m=>{if(m.type()==='error')console.error('Fixture console:',m.text())})
 await page.goto('http://127.0.0.1:5402/tools/figma-build.fixture.html')
 await page.getByRole('button',{name:'Choose frames from bound file'}).press('Enter')
 for(const [name,d,m] of [['Buyer','1:1','2:1'],['Seller','3:1','4:1']]){await page.getByLabel(name+' desktop frame').selectOption(d);await page.getByLabel(name+' mobile frame').selectOption(m)}
 await page.getByRole('button',{name:'Preview mapped pages'}).press('Enter')
 await page.getByLabel('I reviewed these page mappings and source previews.').check({trial:true});await page.getByLabel('I reviewed these page mappings and source previews.').focus();await page.getByLabel('I reviewed these page mappings and source previews.').press('Space')
 await page.evaluate(()=>window.figmaFixture.changeSource())
 await page.getByRole('button',{name:'Save reviewed source versions'}).press('Enter')
 await page.getByRole('status').filter({hasText:'source changed'}).waitFor()
 assert.equal(await page.evaluate(()=>window.figmaFixture.state.rows.length),0)
 await page.getByRole('button',{name:'Refresh source frames'}).press('Enter')
 await page.getByText('Source version v2.',{exact:false}).waitFor()
 await page.getByRole('button',{name:'Preview mapped pages'}).press('Enter')
 await page.waitForSelector('input[type="checkbox"]',{timeout:5000}).catch(async e=>{console.error(await page.locator('body').innerText());throw e})
 await page.getByLabel('I reviewed these page mappings and source previews.').check({trial:true});await page.getByLabel('I reviewed these page mappings and source previews.').focus();await page.getByLabel('I reviewed these page mappings and source previews.').press('Space')
 await page.getByRole('button',{name:'Save reviewed source versions'}).press('Enter')
 await page.getByRole('heading',{name:'Buyer · Saved Figma build'}).waitFor()
 assert.equal(await page.evaluate(()=>window.figmaFixture.state.rows.length),2)
 await page.reload();await page.getByRole('heading',{name:'Buyer · Saved Figma build'}).waitFor()
 await page.getByRole('button',{name:'Mobile',exact:true}).press('Enter')
 await page.frameLocator('iframe').getByRole('heading',{name:'Buyer with a clear plan'}).waitFor()
 assert.equal(await page.frameLocator('iframe').locator('h1').evaluate(e=>getComputedStyle(e).fontSize),'30px')
 await page.getByLabel('Saved page build').selectOption('10000000-0000-4000-8000-000000000005')
 await page.getByRole('heading',{name:'Seller · Saved Figma build'}).waitFor()
 await page.getByRole('button',{name:'Mobile',exact:true}).press('Enter')
 await page.frameLocator('iframe').getByRole('heading',{name:'Seller with a clear plan'}).waitFor()
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'outer page overflow')
 await page.screenshot({path:out+'/figma-build-'+width+'.png',fullPage:true})
 assert.deepEqual(errors,[]);results.push({width,pages:2,sourceChangeRejected:true,reopened:true,mobileCopy:true,overflow:false})
 await context.close()
}}catch(error){if(currentPage&&!currentPage.isClosed()){console.error((await currentPage.locator('body').innerText()).slice(-6000));await currentPage.screenshot({path:out+'/failure.png',fullPage:true})}throw error}finally{await browser.close()}
await writeFile(out+'/browser-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results))
