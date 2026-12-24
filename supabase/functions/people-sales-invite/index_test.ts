import {dispatch} from './index.ts'
Deno.test('never sends on denial, never grants a manager role or exposes a receipt',async()=>{
 const body={id:'5',address:'team@example.invalid',actor:'6'}
 const req=(data:object)=>new Request('https://example.invalid',{method:'POST',headers:{'x-anka-people':'a'.repeat(64)},body:JSON.stringify(data)})
 let sent=0,allowed=false
 const send=async(url:string,init:RequestInit)=>{
  const input=JSON.parse(String(init.body))
  if(url.includes('/auth/')){
   sent++
   if(input.data.sales_invitation!=='oneuse'||input.data.department!=='sales'||input.data.role||input.id)throw Error()
   return Response.json({id:'abc',email:body.address})
  }
  if(!allowed)return new Response('',{status:403})
  if(input.op==='reserve')return Response.json({nonce:'oneuse'})
  return Response.json({result:input.p.target==='abc'?'invited':'invalid'})
 }
 const env=()=> 'fixture'
 if((await dispatch(req(body),env,send)).ok||sent)throw Error('sent before approval')
 allowed=true
 if((await dispatch(req({...body,role:'manager'}),env,send)).ok||sent)throw Error('overgrant')
 const result=await dispatch(req(body),env,send)
 if(!result.ok||Number(sent)!==1||(await result.text()).includes('oneuse'))throw Error('delivery')
})
