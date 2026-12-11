import {createTeamHandler,ORGANIZATION_ID} from './index.ts'
Deno.test('A rejected Sales email returns a safe rate limit response without retry or general membership',async()=>{
 let calls=0
 const handler=createTeamHandler(async()=>({
  actorId:'admin',isAdmin:async()=>true,
  rpc:async(name)=>{if(name!=='sales_reserve_invitation')throw Error('Unexpected RPC');return {data:'test-reservation',error:null}},
  invite:async()=>{calls++;return {userId:null,error:{status:429,code:'over_email_send_rate_limit',message:'private-provider-error'}}}
 }),()=> 'https://example.invalid/auth/callback')
 const response=await handler(new Request('https://example.invalid',{method:'POST',body:JSON.stringify({action:'invite_sales',organization_id:ORGANIZATION_ID,email:'person@example.invalid',level:'rep'})}))
 const result=await response.json()
 if(response.status!==429||result.code!=='sales_email_limit'||calls!==1||JSON.stringify(result).includes('private-provider-error'))throw Error('Incorrect handling')
})
