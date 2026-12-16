import {ensureRetainableBatch,retainBuildAssets} from './buildAssets.ts'
const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDEsAAAAASUVORK5CYII='),c=>c.charCodeAt(0))
const fixture=()=>({source:{file_key:'FixtureFile',file_version:'v1'},assets:[{id:'desktop:1:2',node_id:'1:2',breakpoint:'desktop'}],issues:[{code:'asset-pending',node_id:'1:2',breakpoint:'desktop',severity:'blocked'}],executable:false})
Deno.test('review and save enforce the database UTF-8 batch limit including structural spaces',()=>{
  ensureRetainableBatch([{caption:'Quotes " and punctuation ,: stay inside text'}])
  ensureRetainableBatch([{x:'☀'.repeat(666660)}])
  let rejected=false
  try { ensureRetainableBatch([{x:'☀'.repeat(666665)}]) } catch { rejected=true }
  if (!rejected) throw Error('Oversized batch accepted')
})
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
Deno.test('retains sixteen independently versioned image placements and resizes oversized exports only',async()=>{
 const base=fixture()
 const ids=Array.from({length:16},(_,i)=>'4:'+i)
 const build={...base,assets:ids.map((id,i)=>({id:(i<8?'desktop:':'mobile:')+id,node_id:id,breakpoint:i<8?'desktop':'mobile',image_ref:'shared-crop'})),
  issues:ids.map((id,i)=>({code:'asset-pending',node_id:id,breakpoint:i<8?'desktop':'mobile',severity:'blocked'}))} as any
 const manifests:URL[]=[]
 await retainBuildAssets([build],'fixture-token',async(input,init)=>{
  const url=new URL(input.toString())
  if(url.hostname==='api.figma.com'){
   manifests.push(url)
   if(url.searchParams.get('version')!=='v1'||new Headers(init?.headers).get('X-Figma-Token')!=='fixture-token')throw Error('Unpinned image request')
   const factor=url.searchParams.get('scale')
   return Response.json({images:Object.fromEntries(url.searchParams.get('ids')!.split(',').map(id=>[id,'https://s3.amazonaws.com/fixture/'+factor+'/'+id]))})
  }
  if(new Headers(init?.headers).has('X-Figma-Token')||new Headers(init?.headers).has('authorization'))throw Error('Credential crossed the CDN boundary')
  if(url.pathname==='/fixture/1/4:1')return new Response(png,{headers:{'Content-Length':'400000'}})
  return new Response(png)
 })
 if(!build.executable||build.assets.some((a:any)=>a.byte_length!==png.length))throw Error('Missing image')
 if(manifests.length!==2||manifests[1].searchParams.get('ids')!=='4:1'||build.assets[1].export_scale!==0.5)throw Error('Unexpected scale retry')
 if(build.issues.length!==1||build.issues[0].code!=='image-export-scale')throw Error('Scale not disclosed')
})
Deno.test('photo plates and decorative assets retain separate limits and one byte budget',async()=>{
 const build=fixture() as any
 build.assets=Array.from({length:32},(_,i)=>({id:'desktop:8:'+i,node_id:'8:'+i,breakpoint:'desktop',
   render_role:i<16?'paint':'artwork',...(i<16?{image_ref:'photo-'+i}:{})}))
 build.issues=build.assets.map((a:any)=>({node_id:a.node_id,severity:'blocked',code:'asset-pending',breakpoint:'desktop'}))
 await retainBuildAssets([build],'fixture-token',async input=>{
   const url=new URL(input.toString())
   if(url.hostname==='api.figma.com')return Response.json({images:Object.fromEntries(url.searchParams.get('ids')!.split(',').map(id=>[id,'https://s3.amazonaws.com/fixture/'+id]))})
   return new Response(png)
 })
 if(!build.executable||build.assets.some((a:any)=>a.byte_length!==png.length))throw Error('Expected every verified plate and mark to be retained')
 for(const role of ['artwork','photo']){
   const invalid=fixture() as any
   invalid.assets=Array.from({length:25},()=>role==='artwork'?{render_role:role}:{render_role:'paint',image_ref:'source'})
   let reason=''
   try{await retainBuildAssets([invalid],'fixture-token',()=>{throw Error('unexpected provider call')})}catch(e){reason=String(e)}
   if(!reason.includes('24 image placements and 24 decorative layers'))throw Error('Invalid role limit')
 }
})
Deno.test('one oversized image leaves the reviewed page visibly blocked and respects the bounded export plan',async()=>{
 const build=fixture()
 let rounds=0
 await retainBuildAssets([build],'fixture-token',async input=>{
  if(String(input).includes('api.figma.com')){
   rounds++;return Response.json({images:{'1:2':'https://s3.amazonaws.com/fixture/photo'}})
  }
  return new Response(new Uint8Array(360000))
 })
 if(rounds!==4||build.executable||build.issues[0].code!=='asset-pending'||!(build.issues[0] as any).message.includes('retained size budget'))throw Error('Oversized image was silently accepted')
})

import {originalWriter,readOriginal} from './originals.ts'
Deno.test('external original survives preview, save and authorized reopen without downsampling',async()=>{
 const page='11111111-1111-4111-8111-111111111111',files=new Map<string,Uint8Array>()
 const admin={storage:{from:()=>({
  upload:(path:string,bytes:Uint8Array)=>{if(files.has(path))return {error:{statusCode:'409'}};files.set(path,bytes);return {}},
  download:(path:string)=>({data:files.has(path)?new Blob([files.get(path)! as Uint8Array<ArrayBuffer>]):null})
 })}}
 const original=new Uint8Array(400000); original.set(png)
 const get=async(input:any)=>{
  const url=new URL(input)
  if(url.hostname!=='api.figma.com')return new Response(original)
  if(url.searchParams.get('scale')!=='1')throw Error('scale retry')
  return Response.json({images:{'1:2':'https://s3.amazonaws.com/sample'}})
 }
 for(let i=0;i<2;i++){
  const build=fixture()
  await retainBuildAssets([build],'test',get as typeof fetch,originalWriter(admin,page,page,[{page_id:page,build}]))
  const asset=build.assets[0] as any
  if(!build.executable||asset.bytes_base64||asset.byte_length!==400000||files.size!==1)throw Error('invalid retention')
  const db={rpc:()=>({data:[{id:page}]})},body={org:page,project:page,page_id:page,version_id:asset.workshop.version_id}
  const response=await readOriginal(db,admin,body,{})
  if((await response.arrayBuffer()).byteLength!==400000)throw Error('damaged original')
  for(const change of [{page_id:page.replace('1','2')},{project:'../other'}]){
   let refused=false;try{await readOriginal(db,admin,{...body,...change},{})}catch{refused=true}
   if(!refused)throw Error('cross-scope read')
  }
 }
})
