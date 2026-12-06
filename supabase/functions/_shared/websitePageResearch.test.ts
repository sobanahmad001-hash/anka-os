import {assertEquals,assertThrows} from 'jsr:@std/assert@1.0.14'
import {brandResearchTarget,researchRequest,researchResult,researchCeiling} from './websitePageResearch.ts'
const response=()=>({id:'resp_test',status:'completed',model:'gpt-6.1-sol',service_tier:'default',usage:{input_tokens:100,output_tokens:50,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},output:[{type:'message',content:[{type:'output_text',text:'Proposed brief only',annotations:[{type:'url_citation',url:'https://one.example/',title:'One'},{type:'url_citation',url:'https://two.example/',title:'Two'}]}]}]})
const call=(action:unknown)=>({type:'web_search_call',status:'completed',action})
Deno.test('research request uses live bounded tools on exact approved model',()=>{
 const base={url:'https://api.openai.com/v1/responses',init:{body:JSON.stringify({model:'gpt-6.1-sol',store:false})}}
 const body=JSON.parse(String(researchRequest(base,'gpt-6.1-sol').init.body))
 assertEquals(body.max_tool_calls,6);assertEquals(body.tools[0].external_web_access,true);assertEquals(body.store,false)
 assertThrows(()=>researchRequest(base,'gpt-4.1-2025-04-14'))
})
Deno.test('search snippets alone never satisfy primary page evidence',()=>{
 const r=response();r.output.unshift(call({type:'search',query:'property advisory Pakistan'}) as any)
 const result=researchResult(r);assertEquals(result.evidence.status,'incomplete');assertEquals(result.searchCost,10000)
})
Deno.test('dated search and two opened domains are pending review, never approval',()=>{
 const r=response();r.output.unshift(...[{type:'search',queries:['advisory Pakistan']},{type:'open_page',url:'https://one.example/'},{type:'open_page',url:'https://two.example/'}].map(call) as any)
 const result=researchResult(r,'2026-12-02T12:00:00Z');assertEquals(result.evidence.status,'pending_review');assertEquals(result.evidence.observed_at,'2026-12-02T12:00:00Z');assertEquals(result.normalized.output_text,'Proposed brief only');assertEquals(result.searchCost,10000)
})
Deno.test('failed and unrecognized tool outputs do not become verified research',()=>{
 const r=response();r.output.unshift({...call({type:'search'}),status:'failed'} as any);assertThrows(()=>researchResult(r))
 r.output[0]=call({type:'execute'}) as any;assertThrows(()=>researchResult(r))
})
Deno.test('tool prices expire and cannot be treated as zero',()=>{
 const price={model_id:'gpt-6.1-sol',verified_at:'2026-12-02',source_url:'x',input_usd_per_million:4,cached_input_usd_per_million:.4,cache_write_usd_per_million:4,output_usd_per_million:20}
 assertEquals(researchCeiling(price,Date.parse('2026-12-02')),25307744)
 assertThrows(()=>researchCeiling(price,Date.parse('2027-01-02')))
})
Deno.test('brand research sends only the public website to domain-restricted search',()=>{
 const prompt='Shared project channel: branding\nRequest: Research brand website: https://one.example/about\nCanonical Work status: private'
 const site=brandResearchTarget({channel:'branding',prompt})!
 assertEquals(site.href,'https://one.example/about')
 assertEquals(brandResearchTarget({channel:'website',prompt}),null)
 const request=researchRequest({url:'https://api.openai.com/v1/responses',init:{body:JSON.stringify({input:prompt})}},'gpt-6.1-sol',site)
 const body=JSON.parse(String(request.init.body))
 assertEquals(body.input,site.href)
 assertEquals(body.tools[0].filters.allowed_domains,['one.example'])
 const r=response()
 r.output.unshift(call({type:'search',query:'brand'}) as any)
 assertEquals(researchResult(r,undefined,site).evidence.status,'incomplete')
 r.output.unshift(call({type:'open_page',url:site.href}) as any)
 assertEquals(researchResult(r,undefined,site).evidence.status,'pending_review')
})
