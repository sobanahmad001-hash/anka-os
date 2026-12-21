import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchPages,frameKind,indexDesign} from '../../supabase/functions/_shared/sphereDesignIndex.js'
import {finishWordPressPair} from './wordpressPairing.js'

const frame=(id,name,extra={})=>({id,name,page:'Final designs',type:'FRAME',...extra})
test('thirty pages match by title and device, independent of order',()=>{
 const pages=Array.from({length:30},(_,n)=>({id:'page'+n,title:'Service '+n,path:'/service-'+n+'/'}))
 const frames=pages.flatMap((p,n)=>[frame(n+':1',p.title+' / Desktop 1440'),frame(n+':2',p.title+' / Mobile 390')]).reverse()
 const pairs=matchPages(pages,frames)
 assert.equal(pairs.length,30)
 for(const [i,m] of pairs.entries())assert.deepEqual(m,{id:'page'+i,desktop:i+':1',mobile:i+':2',issues:[]})
})
test('brand, archive and prototype sources never compete with a live page',()=>{
 const page={id:'home',path:'/'}
 const frames=[frame('1:1','Home desktop'),frame('1:2','Home mobile'),frame('2:1','Home mobile prototype'),frame('3:1','Home desktop',{page:'Archive'}),frame('4:1','Brand guidelines')]
 assert.equal(frameKind(frames[4]),'brand')
 assert.deepEqual(matchPages([page],frames)[0].issues,[])
 const versions=[...frames,frame('1:3','Home Desktop release')]
 assert.equal(matchPages([page],versions)[0].desktop,'')
 assert.equal(matchPages([page],versions,{home:{desktop:'1:3'}})[0].desktop,'1:3')
 assert.equal(matchPages([page],frames,{home:{desktop:'1:3'}})[0].desktop,'')
})
test('device collisions and a shared slug need a human decision',()=>{
 const frames=[frame('1:1','Repair Desktop'),frame('1:2','Repair mobile')]
 const matches=matchPages([{id:'a',path:'/x/repair'},{id:'b',path:'/y/repair'}],frames)
 assert.ok(matches.every(m=>!m.desktop&&!m.mobile))
})
test('reads visual tokens and text from brand sections, excludes ordinary site copy',()=>{
 const label={type:'TEXT',name:'Heading',characters:'Display',style:{fontFamily:'Example'},fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]}
 const catalog=indexDesign({children:[{name:'Website',children:[frame('1:2','Brand guidelines',{children:[label]}),frame('1:1','Home desktop',{children:[{...label,characters:'Article'}]})]}]})
 assert.deepEqual(catalog.fonts,['Example'])
 assert.deepEqual(catalog.colors,['#ff0000'])
 assert.deepEqual(catalog.notes,['Display'])
})
test('a manager site connection uses a pairing proof and cannot call publication',async()=>{
 const id='e2e71b5a-7a10-4eb9-9f25-8c66f68a56e9',origin='https://example.com'
 let sent
 const client={functions:{invoke:async(route,{body})=>{sent=[route,body.action];return {data:{data:{project_id:id,connection_id:id,site_id:id,base_url:origin}}}}}}
 await finishWordPressPair(client,{organizationId:id,projectId:id,engagementId:id,managerPair:true},{origin,projectId:id,mode:'production',expires:Date.now()+10000})
 assert.deepEqual(sent,['sphere-website','pair'])
})

test('an unscanned project keeps the connector available without inventing a frame selection', async () => {
 const {deliverySource} = await import('./deliverySource.js')
 for (const source of [null, {catalog:null, pins:null}, {catalog:{frames:null}}, {catalog:{frames:[]},pins:null}]) {
  assert.equal(deliverySource(source), null)
 }
 const scan={catalog:{frames:[],colors:[],fonts:[],notes:[]},pins:{home:{desktop:'1:1',mobile:'1:2'}}}
 assert.equal(deliverySource(scan),scan)
})
