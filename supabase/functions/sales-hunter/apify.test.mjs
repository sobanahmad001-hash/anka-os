import test from 'node:test'
import assert from 'node:assert/strict'
import { criteriaFor, startApify, readApify, mapPlaces, apifyAccount } from './apify.js'
const input={industry:'HVAC',state:'TX',city:'Austin',limit:100}
const run='testSampleRun1234',actId='nwua9Gu5YrADL7ZDj'
const place={title:'Example Heating',state:'Texas',countryCode:'US',city:'Austin',categoryName:'HVAC contractor',phone:'(512) 555-0101',emails:['office@example.com'],placeId:'ChIJsomething'}
test('only supported searches can be submitted',()=>{
 for(const change of [{limit:0},{limit:1001},{limit:3.5},{state:'ZZ'},{industry:'unknown'},{city:'city, Canada'}])assert.throws(()=>criteriaFor({...input,...change}))
})
test('unknown owner and email verification are not inferred',()=>{
 const [r]=mapPlaces([{...place,owner:'fake',verified_email:'fake',website:'javascript:alert(1)'}],input,'2026-12-11',run)
 assert.equal(r.main_phone,'+15125550101')
 assert.equal(r.public_email,'office@example.com')
 assert.equal(r.review_group,'Review')
 assert.equal(r.owner,undefined)
 assert.equal(r.verified_email,undefined)
 assert.equal(r.website,'')
})
test('mismatches, closures and duplicate names held',()=>{
 const rows=mapPlaces([place,place,{...place,title:'second',city:'Dallas'},{...place,title:'third',state:'Georgia'},{...place,title:'fourth',permanentlyClosed:true},{...place,title:'fifth',categoryName:'Plumber'}],input,'2026-12-11',run)
 assert.equal(rows.length,6)
 assert.ok(rows.every(r=>r.review_group==='Hold'))
})
test('statewide search and city search use exact caps, only explicit starts dispatch',async t=>{
 const calls=[]
 t.mock.method(globalThis,'fetch',async (url,o)=>{
  assert.ok(!url.includes('dummyToken'))
  assert.equal(o.headers.Authorization,'Bearer dummyToken')
  calls.push([url,o.method,o.body&&JSON.parse(o.body)])
  if (url.endsWith('/runs?limit=1')) return Response.json({data:{items:[]}})
  return Response.json(url.includes('/items?')?[place]:{data:{id:run,actId,username:'demo',token:'must not return',status:'SUCCEEDED',defaultDatasetId:'exampleDataset123',finishedAt:'2026-12-11T00:00:00Z'}})
 })
 assert.deepEqual(await apifyAccount('dummyToken'),{connected:true})
 assert.deepEqual(calls[0],['https://api.apify.com/v2/actors/'+actId+'/runs?limit=1','GET',undefined])
 await startApify('dummyToken',input)
 await startApify('dummyToken',{industry:'U.S. Real Estate',state:'FL',city:'',limit:1000})
 assert.equal(calls[1][2].locationQuery,'Austin, Texas, USA')
 assert.ok(calls[1][0].endsWith('maxTotalChargeUsd=0.6'))
 assert.equal(calls[2][2].locationQuery,'Florida, USA')
 assert.equal(calls[2][2].searchStringsArray[0],'Real estate agency')
 assert.ok(calls[2][0].endsWith('maxTotalChargeUsd=6'))
 for(let i=0;i<2;i++)assert.equal((await readApify('dummyToken',run,input)).items.length,1)
 assert.equal(calls.filter(x=>x[1]==='POST').length,2)
})
test('foreign actor and malformed run IDs cannot retrieve datasets',async t=>{
 const fn=t.mock.method(globalThis,'fetch',async()=>Response.json({data:{id:run,actId:'wrong'}}))
 await assert.rejects(readApify('dummyToken','../path',input))
 await assert.rejects(readApify('dummyToken',run,input))
 assert.equal(fn.mock.callCount(),1)
})
test('no retry or error body exposure after provider failure',async t=>{
 const fn=t.mock.method(globalThis,'fetch',async()=>new Response('dummyToken',{status:403}))
 await assert.rejects(startApify('dummyToken',input),{message:'Apify request failed (403).'})
 assert.equal(fn.mock.callCount(),1)
})
test('scoped check never discloses run details and rejects malformed responses',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({data:{items:[{secret:'private'}]}}))
 assert.deepEqual(await apifyAccount('dummyToken'),{connected:true})
 mock.mock.mockImplementation(async()=>Response.json({data:{id:'unexpected'}}))
 await assert.rejects(apifyAccount('dummyToken'),/Invalid run list/)
})