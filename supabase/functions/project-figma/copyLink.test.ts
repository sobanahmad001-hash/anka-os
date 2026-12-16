const equal=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
Deno.test('external saved and corrected original frames require fresh source, exact wording and both layout confirmation',async()=>{
 const {externalDesign}=await import('./externalDesign.ts')
 const calls:any[]=[],body:any={project:'p',page:'c',original:'v',request:'r',action:'review-external-design',mode:'saved'}
 const state:any={page:'c',copy:'copy',original:'v',file:'Example',desktop:'1:2',mobile:'1:3',version:'1',checksum:'c'.repeat(64),
 copy_text:'Revised wording.',saved_desktop:['Prior wording.'],saved_mobile:['Prior wording.']}
 const db={rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:name==='page_figma_reference'?state:name==='website_manual_inventory'?[{path:'/'}]:'new-design'}}}
 const admin={rpc:async(name:string,args:any)=>{calls.push({name,args});return {error:null}}}
 const frame=(id:string,paragraph:string,image:string)=>({id,name:'Layout',type:'FRAME',layoutMode:'VERTICAL',children:[
  {id:paragraph,name:'Copy',type:'TEXT',characters:'Revised wording.'},
  {id:image,name:'Photo',type:'RECTANGLE',fills:[{type:'IMAGE',imageRef:'fixture-image'}]}]})
 const frames=[frame('1:2','2:2','2:5'),frame('1:3','3:1','3:6')]
 const source={frames,version:'2',document:{type:'DOCUMENT',id:'0:1',children:frames}}
 const run=()=>externalDesign(db,admin,'real-owner',body,'Example',async()=>source)
 async function rejects(message:string){try{await run()}catch(e){if(String(e).includes(message))return;throw e}throw Error('Expected rejection '+message)}
 await rejects('wording differs')
 state.saved_desktop=['Revised wording.'];const saved=await run();equal(saved.reference?.version,'1')
 body.mode='current';const current=await run();equal(current.reference?.version,'2');equal(current.mobile,['Revised wording.'])
 // A source menu can contribute wording beyond the ordinary Figma text layers.
 const menu:any={type:'CANVAS',name:'Anka · Website navigation',children:[{type:'TEXT',name:'Navigation for 1:2',
   characters:JSON.stringify([{source:'2:2',label:'Menu',items:[{label:'Homepage',path:'/'}]}])}]}
 source.document.children.push(menu);state.copy_text='Menu Homepage'
 equal((await run()).desktop,['Menu','Homepage'])
 source.document.children.pop();state.copy_text='Revised wording.'
 equal(calls.every(c=>['page_figma_reference','website_manual_inventory'].includes(c.name)),true)
 Object.assign(body,{confirmed:true,client_required:true,fingerprint:saved.fingerprint,action:'record-external-design'})
 await rejects('confirm the exact selection')
 body.fingerprint=current.fingerprint;body.confirmed=false;await rejects('confirm the exact selection')
 body.confirmed=true;body.actor='fake';equal(await run(),{design:'new-design'})
 equal(calls.at(-2).args.p_actor,'real-owner');equal(calls.at(-1).args.p_client_required,true)
 source.version='3';await rejects('confirm the exact selection')
 source.frames.pop();await rejects('frame is unavailable')
})
Deno.test('actual importer stores canonical approved copy and recovers original identity after newer copy exists',async()=>{
 const globals=globalThis as any,originalFetch=fetch,calls:any[]=[]
 const org='10000000-0000-4000-8000-000000000001',project='10000000-0000-4000-8000-000000000002',page='10000000-0000-4000-8000-000000000003',version='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000005'
 const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('Original wording'))),n=>n.toString(16).padStart(2,'0')).join('')
 let handler:any,approved=true,newer=false,receipt:any=null,providerCalls=0,team_design:any=null
 const approval={version_id:version,approval_id:'approval',title:'Copy',version:1}
 const client={auth:{getUser:async()=>({data:{user:{id:'actor'}}})},rpc:async(name:string,args:any)=>{
  calls.push({name,args})
  switch(name){
   case 'work_figma_settings':return {data:{revision:4,file:{id:'connection',file_key:'FixtureA'}}}
   case 'project_figma_token':return {data:{access_token:'fixture',revision:1}}
   case 'website_manual_inventory':return {data:[{id:page}]}
   case 'website_page_content_state':return {data:{team_design,approved:approved?[approval,...(newer?[{...approval,version_id:'new-version'}]:[])]:[],selected_approval:approved&&args.p_page===page&&args.p_version===version?approval:null}}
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
  team_design={status:'approved',version_id:id,file_key:'FixtureA',desktop_id:'1:2',mobile_id:'1:3'}
  equal((await invoke('preview-build',{...mapping,design_version_id:id})).status,200)
  team_design.file_key='Unrelated'
  equal((await invoke('preview-build',{...mapping,design_version_id:id})).status,409)
  team_design=null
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
