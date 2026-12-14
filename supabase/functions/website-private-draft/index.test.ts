import {deepStrictEqual as assertEquals} from 'node:assert/strict'
import {handle} from './index.ts'
const id=(n:number)=>'ab000000-0000-4000-8000-'+String(n).padStart(12,'0')
const common={org:id(1),project:id(2),page:id(3),version:id(4),target:id(5)},site=id(6),grantId=id(7),approval=id(8)
const scope={organization_id:common.org,project_id:common.project,card_kind:'engagement_work_item',card_id:id(9)}
const origin='https://homesentra.com',path='/cctv-installation-birmingham/',key='d'.repeat(64)
const bootstrap={action:'bootstrap',...common,origin,path,confirmed:true}
const relay={action:'relay',...common,approval,operation:'read',command:{scope}}
async function fixture(){
  let post:number|null=null, approved=true, receiverCalls=0, recordWrites=0
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(common.project+':production')))
  const username='anka_pair_'+[...hash].map(n=>n.toString(16).padStart(2,'0')).join('').slice(0,32)
  const deps={env:(name:string)=>name==='ANKA_PAIRED_DRAFT_RELAY_KEY'?key:JSON.stringify([origin]),
    resolve:async()=>['8.8.8.8'], clients:()=>({
      user:{auth:{getUser:async()=>({data:{user:{id:id(10)}}})},rpc:async(_n:string,p:any)=>({data:approved&&p.p_approval===approval?
        {grant:{...scope,target_id:grantId,post_id:post,site_id:site,paired_target:common.target,draft_only:true}}:null})},
      admin:{rpc:async(name:string,p:any)=>{
        assertEquals(p.p_actor,id(10));assertEquals(p.p_project,common.project);assertEquals(p.p_target,common.target)
        if(name==='record_paired_page_draft'){
          recordWrites++;post=p.p_receipt.post_id
          return {data:{draft_id:grantId,post_id:post,path,origin}}
        }
        assertEquals(name,'resolve_paired_page_draft')
        return {data:{origin,username,password:'a'.repeat(24),draft_id:post?grantId:null,
          authority:{scope,page_id:common.page,site_id:site,post_id:post,title:'CCTV',path}}}
      }}
    }),fetcher:(async(url:any,options:any)=>{
      assertEquals(url,origin+'/wp-json/anka-publish/v1/private-draft');assertEquals(options.redirect,'error')
      const {operation,authority}=JSON.parse(options.body)
      assertEquals(authority.scope,scope);receiverCalls++
      return Response.json(operation==='bootstrap'?{post_id:42,page_id:common.page,status:'draft',path}
        :{scope,post_id:post,site_id:site,origin,status:'draft'},{headers:{'Cache-Control':'private, no-store'}})
    }) as typeof fetch}
  const call=async(body:any,secret='')=>{
    const response=await handle(new Request('https://edge.fixture.test',{method:'POST',headers:{Authorization:'Bearer fixture','X-Anka-Draft-Relay':secret},body:JSON.stringify(body)}),deps)
    return {status:response.status,result:await response.json()}
  }
  return {call,get state(){return {post,receiverCalls,recordWrites}},revoke(){approved=false}}
}
Deno.test('owner confirms the exact intended URL before creating or reusing the same private card draft',async()=>{
  const f=await fixture()
  assertEquals((await f.call({...bootstrap,path:'/changed/'})).status,409)
  assertEquals((await f.call({...bootstrap,confirmed:false})).status,409)
  assertEquals(f.state.receiverCalls,0)
  const first=await f.call(bootstrap),again=await f.call(bootstrap)
  assertEquals(first.status,200);assertEquals(first.result,{draft_id:grantId,post_id:42,path,origin});assertEquals(first,again)
  assertEquals(f.state.post,42);assertEquals(f.state.recordWrites,2)
})
Deno.test('private renderer requires service credential, current page approval, exact post and card',async()=>{
  const f=await fixture()
  await f.call(bootstrap)
  assertEquals((await f.call(relay)).status,403)
  assertEquals((await f.call({...relay,operation:'publish'},key)).status,403)
  assertEquals((await f.call({...relay,command:{scope:{...scope,card_id:id(95)}}},key)).status,409)
  assertEquals(f.state.receiverCalls,1)
  assertEquals((await f.call(relay,key)).result.status,'draft')
  f.revoke();assertEquals((await f.call(relay,key)).status,409)
  assertEquals(f.state.receiverCalls,2)
})
