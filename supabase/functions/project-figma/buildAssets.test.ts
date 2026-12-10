import {retainBuildAssets} from './buildAssets.ts'
const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDEsAAAAASUVORK5CYII='),c=>c.charCodeAt(0))
const fixture=()=>({source:{file_key:'FixtureFile',file_version:'v1'},assets:[{id:'desktop:1:2',node_id:'1:2',breakpoint:'desktop'}],issues:[{code:'asset-pending',node_id:'1:2',breakpoint:'desktop',severity:'blocked'}],executable:false})
Deno.test('retains exact version PNG bytes; removes only the resolved image issue',async()=>{
 const build=fixture(),calls:string[]=[]
 await retainBuildAssets([build],'fixture-token',async(input:any)=>{
  const url=String(input);calls.push(url)
  if(url.startsWith('https://api.figma.com/'))return Response.json({images:{'1:2':'https://s3.us-west-2.amazonaws.com/figma/fixture.png'}})
  return new Response(png)
 })
 if(!calls[0].includes('version=v1')||!build.executable||(build.assets[0] as any).byte_length!==png.length)throw Error('Exact image snapshot not retained')
})
Deno.test('untrusted asset destinations and malformed images fail closed',async()=>{
 for(const target of ['http://127.0.0.1/private','https://evil.test/image']){
  let count=0,failed=false
  try{await retainBuildAssets([fixture()],'fixture-token',async()=>{count++;return Response.json({images:{'1:2':target}})})}catch{failed=true}
  if(!failed||count!==1)throw Error('Untrusted asset destination was fetched')
 }
 let failed=false
 try{await retainBuildAssets([fixture()],'fixture-token',async(input:any)=>String(input).includes('api.figma.com')?Response.json({images:{'1:2':'https://s3.us-west-2.amazonaws.com/figma/fixture.png'}}):new Response('not a PNG'))}catch{failed=true}
 if(!failed)throw Error('Malformed image accepted')
})
Deno.test('unavailable export stays visibly blocked',async()=>{
 const build=fixture();await retainBuildAssets([build],'fixture-token',async()=>Response.json({images:{'1:2':null}}))
 if(build.executable||build.issues.length!==1)throw Error('Missing asset was silently accepted')
})
