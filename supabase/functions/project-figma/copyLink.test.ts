const equal=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
Deno.test('actual importer stores canonical approved copy and recovers original identity after newer copy exists',async()=>{
 const globals=globalThis as any,originalFetch=fetch,calls:any[]=[]
 const org='10000000-0000-4000-8000-000000000001',project='10000000-0000-4000-8000-000000000002',page='10000000-0000-4000-8000-000000000003',version='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000005'
 const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('Original wording'))),n=>n.toString(16).padStart(2,'0')).join('')
 let handler:any,approved=true,newer=false,receipt:any=null,providerCalls=0
 const approval={version_id:version,approval_id:'approval',title:'Copy',version:1}
 const client={auth:{getUser:async()=>({data:{user:{id:'actor'}}})},rpc:async(name:string,args:any)=>{
  calls.push({name,args})
  switch(name){
   case 'work_figma_settings':return {data:{revision:4,file:{id:'connection',file_key:'FixtureA'}}}
   case 'project_figma_token':return {data:{access_token:'fixture',revision:1}}
   case 'website_manual_inventory':return {data:[{id:page}]}
   case 'website_page_content_state':return {data:{approved:approved?[approval,...(newer?[{...approval,version_id:'new-version'}]:[])]:[],selected_approval:approved&&args.p_page===page&&args.p_version===version?approval:null}}
   case 'work_content_version':return {data:{id:version,body:'Original wording'}}
   case 'read_website_figma_build_request':return {data:receipt?[receipt]:[]}
   case 'commit_website_figma_builds':{
    const source=args.p_sources[0]
    receipt={id:source.id,author_id:'actor',evidence:{page_id:page,previous:null,binding_revision:4,build:source.build}}
    return {data:[receipt]}
   }
   default:throw Error('Unexpected RPC '+name)
  }
 },from:()=>{const q:any={select:()=>q,eq:()=>q,is:()=>q,maybeSingle:async()=>({data:{secret_name:null}})};return q}}
 globals.__copyFixtureClient=()=>client;globals.__copyFixtureServe=(fn:any)=>{handler=fn};globals.__copyFixtureEnv=()=>undefined
 globalThis.fetch=async()=>{providerCalls++;return Response.json({name:'Fixture',version:'figma-v1',document:{type:'DOCUMENT',children:[{id:'1:0',type:'CANVAS',name:'Page',children:[{id:'1:2',type:'FRAME',name:'Desktop',children:[]},{id:'1:3',type:'FRAME',name:'Mobile',children:[]}]}]}})}
 try{
  const url=new URL('./index.ts',import.meta.url)
  const source=(await Deno.readTextFile(url)).replace(/import \{ createClient \} from 'npm:[^']+'/,'const createClient=globalThis.__copyFixtureClient').replace(/from '(\.\.?\/[^']+)'/g,(_m,path)=>"from '"+new URL(path,url).href+"'").replace('Deno.serve(','globalThis.__copyFixtureServe(').replaceAll('Deno.env.get(','globalThis.__copyFixtureEnv(')
  await import('data:application/typescript;base64,'+btoa(source))
  const mapping={id,page_id:page,desktop:'1:2',mobile:'1:3',content_version_id:version}
  const invoke=(action:string,m:any)=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({org,project,revision:4,version:'figma-v1',action,mappings:[m]})}))
  const preview=await invoke('preview-build',mapping);equal(preview.status,200)
  equal((await preview.json()).sources[0].build.source.content,{version_id:version,approval_id:'approval',checksum})
  equal((await invoke('save-build',mapping)).status,409)
  equal((await invoke('save-build',{...mapping,content_checksum:checksum,page_id:org})).status,400)
  approved=false;equal((await invoke('save-build',{...mapping,content_checksum:checksum})).status,409)
  approved=true;equal((await invoke('save-build',{...mapping,content_checksum:checksum})).status,200)
  equal(receipt.evidence.build.source.content.checksum,checksum)
  newer=true;const before=providerCalls
  const recovered=await invoke('save-build',{...mapping,content_checksum:checksum});equal(recovered.status,200);equal((await recovered.json()).recovered,true);equal(providerCalls,before)
  equal((await invoke('save-build',{...mapping,content_checksum:'b'.repeat(64)})).status,409)
  equal((await invoke('save-build',{...mapping,content_version_id:org,content_checksum:checksum})).status,409)
  equal(calls.filter(c=>c.name==='commit_website_figma_builds').length,1)
 }finally{globalThis.fetch=originalFetch;delete globals.__copyFixtureClient;delete globals.__copyFixtureServe;delete globals.__copyFixtureEnv}
})
