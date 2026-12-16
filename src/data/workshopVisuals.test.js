import test from 'node:test'
import assert from 'node:assert/strict'
import {approvedFile,groupJobs,labelMedia,parseVisuals,planVisuals,visualPrompt,visualExcerpt} from './workshopVisuals.js'

const card={id:'one',kind:'project_task',title:'A page'}
const page={title:'Garden design',brief:'## Materials\nOak screens'}
const brief={approved:true,copy:'## Welcome\nSunny garden\n## Process\nSet the paving.\n## FAQ\nCan I call?\n## Process',detail:{instructions:'Natural textures'}}
const brand={guide:'Warm stone and sunlight'}
test('suggest sections from approved headings, drop repeats and avoid private drafts',()=>{
  const sections=planVisuals({page,brief,card})
  assert.deepEqual(sections.map(x=>x.section),['Hero','Welcome','Process','Materials'])
  assert.ok(!JSON.stringify(planVisuals({page,brief:{...brief,approved:false}})).includes('Welcome'))
  assert.equal(planVisuals({card})[1].kind,'video')
  assert.ok(planVisuals({page:{title:'Test'}}).length>=2)
})
test('consistent page, style and guidance with distinct device framing',()=>{
  const prompts=['16:9','9:16'].map(aspect=>visualPrompt({page,brief,brand,aspect,kind:'video',entry:{section:'Process',body:'Fit the screen'},direction:'Late spring'}))
  for(const text of prompts)for(const word of ['Garden design','Natural textures','Warm stone','Fit the screen','Late spring','Five-second'])assert.ok(text.includes(word))
  assert.match(prompts[0],/Landscape/);assert.match(prompts[1],/Portrait/)
  const text=visualPrompt({page,brand:{guide:'https://test.invalid user@example.com '+ 'a'.repeat(3000)},entry:{section:'Hero'},brief:{...brief,approved:false}})
  assert.doesNotMatch(text,/https|@|Natural textures/);assert.ok(text.length<=2000)
})
test('model output can suggest scenes, never enqueue actions or assign an asset',()=>{
  const v={body:'Close up',aspect:'16:9',section:'Hero',kind:'image'}
  const encode=visuals=>JSON.stringify({visuals})
  assert.deepEqual(parseVisuals(encode([{...v,generate:true,project:'elsewhere'}])),[v])
  for(const input of [[{...v,kind:'video',aspect:'1:1'}],Array(13).fill(v),[v,v],[null],[{...v,section:''}],[]])assert.equal(parseVisuals(encode(input)),null)
  assert.equal(parseVisuals('Ask me'),null)
})
test('filter project originals by card, media type, page or section',()=>{
  const jobs=[{id:'a',kind:'video'},{id:'b',kind:'image'},{id:'c',kind:'image'}]
  const placements={a:{...card,card:card.id,section:'Hero'},b:{...card,card:'two',section:'Close'}}
  assert.equal(groupJobs(jobs,placements,card,'current','HERO')[0].jobs[0].id,'a')
  assert.equal(groupJobs(jobs,placements,card,'all','image').length,2)
  assert.equal(groupJobs(jobs,placements,card,'loose','')[0].jobs[0].id,'c')
  assert.equal(groupJobs(jobs,placements,card,'all','A page').length,2)
})
test('label persistence fails closed before paid dispatch',async()=>{
  const client={rpc:async(name,p)=>{assert.equal(name,'workshop_visuals');assert.equal(p.p_input.section,'Hero');assert.equal(p.p_input.card,'one');return {error:true}}}
  await assert.rejects(labelMedia(client,'p',card,' Hero ',{operation:'test'}),/save the section/)
})
test('reusable assets recheck permissions after download and verify bytes',async()=>{
  const content=new Blob(['verified'])
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',await content.arrayBuffer())).toString('hex')
  const row={id:'file',path:'p/x',version:'version',name:'test.png',digest,type:'image/png'}
  const signal=new AbortController().signal
  let approved=[row],after=[row]
  const client={rpc:async()=>({data:{approved,placements:{}}}),storage:{from:()=>({download:async()=>{approved=after;return {data:content}}})}}
  assert.equal((await approvedFile(client,'p',row,signal)).name,row.name)
  await assert.rejects(approvedFile(client,'other',row,signal),/approval/)
  after=[]
  await assert.rejects(approvedFile(client,'p',row,signal),/approval/)
  approved=[{...row,digest:'bad'}]
  await assert.rejects(approvedFile(client,'p',approved[0],signal),/changed/)
})
test('plain page copy keeps service scenes and skips menus, numbers and FAQ answers',()=>{
  const copy=[
    'Garden Co','SERVICES','OUR TEAM','Garden design for small spaces',
    'We design sheltered gardens and terraces for city homes.',
    'Our Local Team','We started for one reason: everyone deserves space to grow.',
    '12-Month Guarantee','12-month workmanship guarantee. We return for repairs.',
    'Patios (Coming Soon)','We will install stone patios and paving from next spring.',
    'Frequently Asked Questions','When do you visit?',
    'Appointments are available year round, including in winter.',
    'Ready to start?','We can help plan your next project in a single visit.',
    'Garden Co','We create spaces for families in the city and beyond.'
  ].join('\n')
  const rows=planVisuals({page:{title:'Home'},brief:{copy,approved:true}})
  assert.deepEqual(rows.map(x=>x.section),['Hero','Our Local Team','Ready to start?'])
  assert.match(rows[0].body,/terraces/)
  assert.match(rows[1].body,/space to grow/)
})
test('visual guidance can follow lengthy nonvisual brand notes',()=>{
  const guide='Messaging '.repeat(100)+'\nPalette — oak and olive'
  assert.match(visualPrompt({brand:{guide},entry:{section:'Hero'}}),/oak and olive/)
})

test('Ask Anka includes later sections of long approved pages',()=>{
  const copy='## Hero\n'+'Large garden. '.repeat(300)+'\n## Irrigation\nInstall a timer.'
  const excerpt=visualExcerpt({copy,approved:true,kind:'page'})
  assert.match(excerpt,/Irrigation/)
  assert.ok(excerpt.length<=1800)
  assert.equal(visualExcerpt({copy,approved:false,kind:'page'}),'')
})
