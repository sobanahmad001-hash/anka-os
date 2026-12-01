import {deepStrictEqual as assertEquals} from 'node:assert/strict'
import {inProperty,inspectUrl} from './inspection.ts'
Deno.test('inspection enforces exact property without contacting arbitrary hosts',async()=>{
 assertEquals(inProperty('https://evil-example.com/','sc-domain:example.com'),false)
 assertEquals(inProperty('https://sub.example.com/','sc-domain:example.com'),true)
 assertEquals(inProperty('https://example.com/other/','https://example.com/service/'),false)
 assertEquals(inProperty('https://user:password@example.com/','sc-domain:example.com'),false)
 let called=false
 const result=await inspectUrl('https://example.com/','https://wrong.example/','secret',(()=>{called=true;throw Error()}) as typeof fetch)
 assertEquals(called,false);assertEquals(result.state,'failed')
})
Deno.test('inspection retains Google verdict and crawl without inferring from canonical',async()=>{
 const get=((input:RequestInfo|URL,init?:RequestInit)=>{
  assertEquals(input,'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect')
  assertEquals(JSON.parse(String(init?.body)),{inspectionUrl:'https://example.com/',siteUrl:'https://example.com/',languageCode:'en-US'})
  return Promise.resolve(Response.json({inspectionResult:{indexStatusResult:{verdict:'NEUTRAL',coverageState:'Discovered - currently not indexed',lastCrawlTime:'2026-11-01T00:00:00Z',userCanonical:'https://example.com/'}}}))
 }) as typeof fetch
 const result=await inspectUrl('https://example.com/','https://example.com/','secret',get)
 assertEquals(result.verdict,'NEUTRAL');assertEquals(result.lastCrawlTime,'2026-11-01T00:00:00Z')
 assertEquals((await inspectUrl('https://example.com/','https://example.com/','secret',(()=>Promise.resolve(new Response('',{status:403}))) as typeof fetch)).state,'failed')
 assertEquals((await inspectUrl('https://example.com/','https://example.com/','secret',(()=>Promise.resolve(Response.json({inspectionResult:{}}))) as typeof fetch)).state,'failed')
})
