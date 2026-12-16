import {figmaSiteCandidate} from '../supabase/functions/_shared/figmaSiteTheme.js'
const siteTheme=process.argv.includes('--theme')
// Disposable WordPress only; no client credentials or external networking.
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {websiteNativeSnapshotChecksum as digest} from '../supabase/functions/_shared/websiteNativeDesign.js'
import {buildWebsitePublicationBundle} from '../supabase/functions/_shared/websitePublicationBundle.js'
import {reviewWebsitePublication,reviewWebsiteRollback} from '../supabase/functions/_shared/websitePublicationReview.js'
import {publicationCommand,rollbackCommand} from '../supabase/functions/_shared/websitePublicationCommand.js'
import {checkExpiredClosure} from './check-expired-publication-wordpress.mjs'
const figma=process.argv.includes('--figma');
const video=figma&&process.argv.includes('--figma-video')
const runtime=resolve(process.argv[2]),out=resolve(process.argv[3]);await mkdir(out,{recursive:true})
const {runCLI}=await import(pathToFileURL(resolve(runtime,'node_modules/@wp-playground/cli/index.js')))
const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),origin='https://publication.example.test',site=id(1),checks=[]
const server=await runCLI({command:'server',php:'8.3',wp:process.env.ANKA_FIXTURE_WORDPRESS_ZIP_URL||'7.1.3',port:video?5248:siteTheme?5252:5241,workers:1,login:false,blueprint:{features:{networking:false},steps:[{step:'defineWpConfigConsts',consts:{WP_ENVIRONMENT_TYPE:'production',ANKA_PUBLICATION_SITE_ID:site,ANKA_PUBLICATION_ENABLED:true,DISABLE_WP_CRON:true,WP_HTTP_BLOCK_EXTERNAL:true,AUTOMATIC_UPDATER_DISABLED:true}}]}})
await server.playground.defineConstant('WP_HOME',origin);await server.playground.defineConstant('WP_SITEURL',origin)
const run=async code=>{const r=await server.playground.run({code:'<?php require "/wordpress/wp-load.php";'+code});assert.equal(r.exitCode,0,r.errors);return r.text}
const literal=value=>JSON.stringify(Buffer.from(JSON.stringify(value)).toString('base64'))
async function copyTree(local,remote){await server.playground.mkdir(remote);for(const e of await readdir(local,{withFileTypes:true})){const p=resolve(local,e.name),q=remote+'/'+e.name;if(e.isDirectory())await copyTree(p,q);else await server.playground.writeFile(q,await readFile(p))}}
try{
 await copyTree(resolve('wordpress/anka-publication'),'/wordpress/wp-content/plugins/anka-publication')
 const expectedCore=process.env.ANKA_FIXTURE_WORDPRESS_VERSION||'7.1.3'
 const scopedLogin='anka_pair_'+createHash('sha256').update(id(3)+':production').digest('hex').slice(0,32)
 const actor=JSON.parse(await run('require_once ABSPATH."wp-admin/includes/plugin.php";activate_plugin("anka-publication/anka-publication.php");$id=wp_insert_user(array("user_login"=>'+JSON.stringify(expectedCore==='7.1.5'?scopedLogin:'synthetic-design-publisher')+',"user_pass"=>wp_generate_password(32),"role"=>"anka_publication_agent"));update_option("permalink_structure","/%postname%/");echo json_encode(array("id"=>$id,"wordpress"=>get_bloginfo("version"),"php"=>PHP_VERSION));'))
 assert.equal(actor.wordpress,expectedCore);assert.ok(actor.php.startsWith('8.3.'))
 if(expectedCore==='7.1.5'){
  // The installed-connector fixture submits the real administrator consent form.
  const consent=JSON.parse(await run('wp_set_current_user('+actor.id+');$denied=is_wp_error(anka_publication_permission());update_option("anka_publication_715_consent",array("project"=>'+JSON.stringify(id(3))+',"site"=>ANKA_PUBLICATION_SITE_ID,"receiver"=>get_current_user_id()),false);echo json_encode(array($denied,anka_publication_permission()===true));'))
  assert.deepEqual(consent,[true,true]);checks.push('dedicated receiver gains publication only with the matching project consent')
 }
 let mediaBlock=''
 await checkExpiredClosure({run,id,site,origin,actor:actor.id,version:expectedCore})
 checks.push('expired publication closure and competing admission preserve the unmodified site, original journal and project consent')
 if(video){
  const mp4=await readFile(resolve(process.env.ANKA_FIXTURE_MP4_PATH))
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOe+3KsAAAAASUVORK5CYII=','base64')
  const files=[mp4,png].map((bytes,i)=>({mime:i?'image/png':'video/mp4',name:i?'fixture-poster.png':'fixture-clip.mp4',base64:bytes.toString('base64'),checksum:createHash('sha256').update(bytes).digest('hex')}))
  // Only the pure receiver validator is needed when publishing a saved source.
  await server.playground.mkdir('/wordpress/wp-content/mu-plugins')
  await server.playground.writeFile('/wordpress/wp-content/mu-plugins/fixture-native-media.php',await readFile(resolve('wordpress/anka-drafts/native-media.php')))
  const media=JSON.parse(await run('$files=json_decode(base64_decode('+literal(files)+'),true);$host=get_posts(array("post_type"=>"page","post_status"=>"publish"))[0]->ID;$r=array();foreach($files as $f){$u=wp_upload_bits($f["name"],null,base64_decode($f["base64"]));$id=wp_insert_attachment(array("post_title"=>$f["name"],"post_mime_type"=>$f["mime"],"post_status"=>"inherit"),$u["file"],$host);$r[]=anka_media_proof(anka_media_candidate($id,$host));}echo json_encode($r);'))
  assert.deepEqual(media.map(item=>item.checksum),files.map(f=>f.checksum))
  const [clip,poster]=media,classes='anka-video-sha-'+clip.checksum+'-poster-'+poster.attachment_id+'-'+poster.checksum
  mediaBlock='<!-- wp:video '+JSON.stringify({id:clip.attachment_id,className:classes})+' -->\n<figure class="wp-block-video '+classes+'"><video controls="controls" preload="metadata" src="'+clip.url+'" poster="'+poster.url+'"></video></figure>\n<!-- /wp:video -->\n'
  assert.equal(await run('$block=base64_decode('+JSON.stringify(Buffer.from(mediaBlock).toString('base64'))+');$n=parse_blocks($block)[0];anka_native_media_validate_video($n,0);echo wp_kses_post($block)===$block?"ok":"changed";'),'ok')
 }
 const figmaLayer=(id,copy)=>'<!-- wp:anka/figma-layer '+JSON.stringify({nodeId:id,kind:'heading',level:1,text:copy})+' -->\n\n<!-- /wp:anka/figma-layer -->'+mediaBlock;
 const group=(classes,inner)=>'<!-- wp:group '+JSON.stringify({className:classes})+' --><div class="wp-block-group '+classes+'">'+inner+'</div><!-- /wp:group -->';
 function frame(prefix,title){
  let body=figmaLayer(prefix+':1',title)
  if(process.argv.includes('--large-figma')&&prefix==='1'){
   for(let i=0;i<115;i++)body+=figmaLayer('8:'+i,'Fixture page copy '.repeat(112))
  }
  if(!siteTheme)return body
  const layer=(nodeId,inner)=>'<!-- wp:anka/figma-layer '+JSON.stringify({kind:'group',nodeId})+' -->'+inner+'<!-- /wp:anka/figma-layer -->'
  const nav='<!-- wp:anka/figma-layer '+JSON.stringify({kind:'paragraph',nodeId:prefix+':3',text:'Book an appointment',href:'/contact/'})+' -->\n\n<!-- /wp:anka/figma-layer -->'
  return layer(prefix+':2',nav)+body+layer(prefix+':4',figmaLayer(prefix+':5','Fixture contact information'))
 }
 const blocks=figma?group('anka-native-page anka-figma-page',group('anka-figma-desktop',frame('1','Exact saved fixture design'))+group('anka-figma-mobile',frame('2','Mobile fixture heading'))):'<!-- wp:group {"className":"anka-native-page an-background-ffffff an-ink-111111 an-body-arial an-heading-georgia an-width-1100 an-gutter-24 an-unit-8 an-bodyw-400 an-headingw-700"} --><div class="wp-block-group anka-native-page an-background-ffffff an-ink-111111 an-body-arial an-heading-georgia an-width-1100 an-gutter-24 an-unit-8 an-bodyw-400 an-headingw-700"><!-- wp:heading {"level":1} --><h1 class="wp-block-heading">Exact saved fixture design</h1><!-- /wp:heading --><!-- wp:paragraph --><p>Reviewed fixture copy.</p><!-- /wp:paragraph --></div><!-- /wp:group -->'
 if(process.argv.includes('--large-figma')){
  assert.ok(Buffer.byteLength(blocks)>230000&&Buffer.byteLength(blocks)<=300000)
  checks.push('large Figma draft exercised at '+Buffer.byteLength(blocks)+' UTF-8 bytes')
 }
 const title='Exact saved fixture design'
 const draft=JSON.parse(await run('$data=json_decode(base64_decode('+literal({title,blocks})+'),true);$id=wp_insert_post(wp_slash(array("post_type"=>"page","post_status"=>"draft","post_name"=>"design-source","post_title"=>$data["title"],"post_content"=>$data["blocks"])),true);$p=get_post($id);echo json_encode(array("id"=>$id,"version"=>anka_publication_digest((object)array("title"=>$p->post_title,"blocks"=>$p->post_content,"status"=>$p->post_status,"modified"=>$p->post_modified_gmt))));'))
 await run('foreach(get_posts(array("post_type"=>"page","post_status"=>"publish")) as $p){update_post_meta($p->ID,"_anka_meta_description","Existing reviewed SEO description");}')
 const before=JSON.parse(await run('wp_set_current_user('+actor.id+');echo json_encode(array("inventory"=>anka_publication_inventory(),"theme"=>get_stylesheet(),"capability"=>anka_published_design_capability()));'))
 const target=before.inventory.posts.find(p=>p.post_type==='page'&&p.post_status==='publish')
 assert.ok(target)
 if(figma){
  const guarded=await run('$id='+target.post_id+';update_post_meta($id,"_elementor_edit_mode","builder");try{anka_publication_existing_figma_page($id);echo "allowed";}catch(Exception $e){echo "protected";}finally{delete_post_meta($id,"_elementor_edit_mode");}')
  assert.equal(guarded,'protected');checks.push('an Elementor destination remains protected even after site opt-in')
 }
 if(figma){
  await server.playground.writeFile('/wordpress/wp-content/plugins/anka-publication/fixture-figma-preview.php',await readFile(resolve('wordpress/anka-drafts/figma-layers.php')));
  await server.playground.writeFile('/wordpress/wp-content/plugins/anka-publication/figma-layers.css',await readFile(resolve('wordpress/anka-drafts/figma-layers.css')));
  const html=await run('require_once WP_PLUGIN_DIR."/anka-publication/fixture-figma-preview.php";$post=get_post('+draft.id+');echo anka_figma_preview_document($post->post_content,untrailingslashit(home_url()));');
  assert.ok(html.includes('data-figma-node="2:1"'));assert.ok(html.includes('Exact saved fixture design'));assert.ok(html.includes('default-src'));if(video){assert.ok(html.includes('<video controls'));assert.ok(html.includes('poster="'));checks.push('private WordPress preview plays the retained clip with its separate poster on both breakpoints')};await writeFile(resolve(out,'private-draft-preview.html'),html);
  const denies=await run('global $wpdb;$wpdb->query("START TRANSACTION");$id=wp_insert_post(array("post_type"=>"page","post_status"=>"draft","post_title"=>"protected","post_content"=>"[contact-form-7]"));try{anka_publication_existing_figma_page($id);echo "allowed";}catch(Throwable $e){echo "denied";}$wpdb->query("ROLLBACK");');
  assert.equal(denies,'denied');checks.push('WordPress renders the stored Figma draft privately and a functional destination is protected');
 }
 const targetContent=()=>run('$p=get_post('+target.post_id+');$r=array();foreach(array("post_title","post_content","post_excerpt","post_name","post_parent","post_status") as $key){$r[$key]=$p->$key;}foreach(array("_wp_page_template","_anka_meta_description","_anka_publication_page_id") as $key){$r[$key]=get_post_meta($p->ID,$key,false);}echo json_encode($r);')
 const originalContent=JSON.parse(await targetContent())
 const scope={organization_id:id(2),project_id:id(3),page_id:id(4),work_item_id:id(5),page_revision:1,page_url:origin+target.path+'/'},reply=id(6)
 const manifest={schema:'anka-page-design-publication-v1',scope,reply_id:reply,payload_checksum:'a'.repeat(64),draft_approval_id:id(7),reviewed_images:[],target_id:id(8),site_id:site,origin,source_draft:{post_id:draft.id,version:draft.version},page:{path:target.path,title,post_content:blocks,blocks_sha256:createHash('sha256').update(blocks).digest('hex')},renderer:figma?'anka-figma-blocks-v1':'anka-native-desktop-mobile-v1'}
 if(siteTheme)manifest.figma_theme={shell:{desktop:{header:'1:2',footer:'1:4'},mobile:{header:'2:2',footer:'2:4'}},background:'#fbfaf9',ink:'#203040',font:'Arial'}
 const proof={manifest,source_sha256:await digest(manifest),renderer_sha256:figma?await run('echo anka_published_figma_checksum();'):before.capability.renderer_sha256}
 const selected={page_id:scope.page_id,page_key:'fixture-page',job_id:id(9),package_sha256:proof.source_sha256,path:target.path,operation:'replace',post_id:target.post_id,expected_post_revision:target.revision,expected_post_sha256:target.sha256}
 const review={scope:{organization_id:id(2),project_id:id(3),engagement_id:id(10)},target:{site_id:site,origin,target_id:id(8)},inspection:before.inventory,site_version_id:reply,pages:[selected],theme_change:{mode:'retain',expected_sha256:before.inventory.theme_sha256,reviewed_sha256:before.inventory.theme_sha256,sitewide_impact_acknowledged:false,affected_posts:[]}}
 Object.assign(selected,{source_review_sha256:proof.source_sha256,site_version_id:reply,qa:{kind:'website_design',receipt_id:id(20),reply_id:reply,page_id:scope.page_id,source_sha256:proof.source_sha256,current:true},release_approval:{kind:'website_design',id:id(21),qa_receipt_id:id(20),reply_id:reply,decision:'approved',current:true}})
 Object.assign(review.target,{connection_id:id(22),environment:'production',connection_revision:'2026-12-07T00:00:00Z'})
 const payload=await buildWebsitePublicationBundle({source_kind:'website_design',native_design:proof,site_version_id:reply,pages:[selected],retained_theme_sha256:before.inventory.theme_sha256,theme_mode:siteTheme?'replace':'retain'})
 if(siteTheme){
  const savedBlocks=await run('echo get_post('+draft.id+')->post_content;')
  assert.equal(savedBlocks,blocks,'The stored WordPress draft must match the reviewed source')
  const candidate=await figmaSiteCandidate(manifest)
  const runPreview=async(user,body)=>JSON.parse(await run('wp_set_current_user('+user+');$request=new WP_REST_Request("POST","/anka-publish/v1/figma-theme-preview");$request->set_header("content-type","application/json");$request->set_body(base64_decode('+literal(body)+'));$r=rest_do_request($request);echo wp_json_encode(array("status"=>$r->get_status(),"data"=>$r->get_data()));'));
  assert.equal((await runPreview(0,{manifest,...candidate})).status,403)
  const preview=await runPreview(actor.id,{manifest,...candidate});assert.equal(preview.status,200,JSON.stringify(preview))
  assert.equal(preview.data.theme_sha256,payload.theme.theme_sha256);assert.ok(preview.data.html.includes('Book an appointment'));assert.ok(preview.data.html.includes('href="/contact/"'))
  assert.equal((await runPreview(actor.id,{manifest,...candidate,body:'substitution'})).status,409)
  await writeFile(resolve(out,'private-theme-preview.html'),preview.data.html)
  assert.equal(await run('echo get_stylesheet();'),before.theme)
  checks.push('six-file project theme preview rendered by WordPress, original theme still active, foreign and altered previews refused');
  const previewChecksum=await digest({source:proof.source_sha256,theme:preview.data.theme_sha256,version:preview.data.version,site:preview.data.site_id,inventory:before.inventory.inventory_sha256,html:preview.data.html})
  Object.assign(review.theme_change,{mode:'replace',sitewide_impact_acknowledged:true,figma_preview_sha256:previewChecksum,reviewed_sha256:candidate.theme.theme_sha256,
   affected_posts:before.inventory.posts.map(({post_id,revision,sha256})=>({post_id,revision,sha256}))})
 }
 const reviewed=await reviewWebsitePublication(review),now=new Date().toISOString()
 const command=await publicationCommand({id:id(23),created_by:id(24),created_at:now,snapshot:review,review_sha256:reviewed.review_sha256},{id:id(12),request_id:id(11),review_id:id(23),created_by:id(24),created_at:now},payload,id(24))
 const execute=async(c,user=actor.id)=>JSON.parse(await run('wp_set_current_user('+user+');$c=json_decode(base64_decode('+literal(c)+'),true);try{echo json_encode(array("ok"=>true,"receipt"=>anka_publication_execute($c)));}catch(Throwable $e){echo json_encode(array("ok"=>false,"error"=>$e->getMessage()));}'))
 assert.equal((await execute(command,0)).ok,false);checks.push('anonymous publication denied')
 const stale=structuredClone(command);stale.bundle.design_source.manifest.source_draft.version='f'.repeat(64);stale.bundle.design_source.source_sha256=await digest(stale.bundle.design_source.manifest);const{payload_sha256:_p,...p}=stale.bundle;stale.bundle.payload_sha256=await digest(p);const{command_sha256:_c,...c}=stale;stale.command_sha256=await digest(c);assert.equal((await execute(stale)).ok,false);checks.push('changed source proof rejected before admission')
 const result=await execute(command);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.receipt.status,'succeeded')
 const after=JSON.parse(await run('wp_set_current_user('+actor.id+');global $wpdb;echo json_encode(array("inventory"=>anka_publication_inventory(),"theme"=>get_stylesheet(),"rows"=>$wpdb->get_results("SELECT * FROM ".$wpdb->posts." ORDER BY ID",ARRAY_A)));'))
 if(siteTheme){assert.notEqual(after.theme,before.theme);assert.equal(after.inventory.theme_sha256,payload.theme.theme_sha256);checks.push('reviewed six-file theme activated and fingerprint verified');}
 else{assert.equal(after.theme,before.theme);assert.equal(after.inventory.theme_sha256,before.inventory.theme_sha256);}assert.equal(after.inventory.posts.find(p=>p.post_id===draft.id).post_status,'draft');checks.push('exact design published with source draft retained')
 assert.equal(await run('echo get_post_meta('+target.post_id+',"_anka_meta_description",true);'),'Existing reviewed SEO description');checks.push('existing SEO metadata preserved')
 for(const post of before.inventory.posts.filter(p=>p.post_id!==target.post_id))assert.deepEqual(after.inventory.posts.find(p=>p.post_id===post.post_id),post);checks.push('every unselected page remains byte-identical')
 assert.deepEqual((await execute(command)).receipt,result.receipt);assert.deepEqual(JSON.parse(await run('global $wpdb;echo json_encode($wpdb->get_results("SELECT * FROM ".$wpdb->posts." ORDER BY ID",ARRAY_A));')),after.rows);checks.push('identical publication retry returns one receipt without another revision')
 const rendered=await server.playground.run({scriptPath:'/wordpress/index.php',relativeUri:target.path+'/',protocol:'https',method:'GET',$_SERVER:{HTTP_HOST:new URL(origin).host,SERVER_NAME:new URL(origin).hostname,SERVER_PORT:'443',HTTPS:'on',REQUEST_URI:target.path+'/'}})
 assert.equal(rendered.httpStatusCode,200);assert.ok(rendered.text.includes('Exact saved fixture design'));if(siteTheme){assert.ok(rendered.text.includes('anka-project-shell'));assert.ok(rendered.text.includes('anka-figma-site-body'));assert.equal(rendered.text.split('Book an appointment').length-1,2);assert.equal(rendered.text.split('Fixture contact information').length-1,2);assert.ok(rendered.text.includes('href="/contact/"'));checks.push('one shared header and footer per viewport with working navigation link');}
 else{assert.ok(rendered.text.includes('anka-published-design'));assert.ok(rendered.text.includes('native-preview.css'));}checks.push('anonymous public page renders exact native content and scoped renderer')
 if(figma){
  assert.ok(siteTheme||rendered.text.includes('figma-layers.css'));assert.ok(rendered.text.includes('data-figma-node="1:1"'));assert.ok(rendered.text.includes('Mobile fixture heading'));checks.push('published desktop/mobile Figma layers render with the draft editor disabled');
  if(video){assert.match(rendered.text,/<video[^>]+controls[^>]+src="[^"]+fixture-clip\.mp4"[^>]+poster="[^"]+fixture-poster\.png"/);checks.push('anonymous public page retains local MP4 playback controls and the approved PNG poster')}
 }
 await writeFile(resolve(out,'published-fixture.html'),rendered.text)
 const outcome=JSON.parse(await run('wp_set_current_user('+actor.id+');$r=rest_do_request(new WP_REST_Request("GET","/anka-publish/v1/requests/'+command.request_id+'"));echo json_encode($r->get_data());'))
 const {original_theme_sha256,...retained}=outcome.rollback
 const rollbackReview=await reviewWebsiteRollback({scope:review.scope,target:review.target,inspection:after.inventory,retained,theme_change:{mode:'restore',expected_sha256:after.inventory.theme_sha256,reviewed_sha256:original_theme_sha256,sitewide_impact_acknowledged:true,affected_posts:after.inventory.posts.map(({post_id,revision,sha256})=>({post_id,revision,sha256}))}})
 const rollbackTime=new Date().toISOString(),rollback=await rollbackCommand({id:id(31),kind:'rollback',created_by:id(24),created_at:rollbackTime,snapshot:rollbackReview.snapshot,review_sha256:rollbackReview.review_sha256},{id:id(32),request_id:id(33),review_id:id(31),created_by:id(24),created_at:rollbackTime},id(24))
 const restored=JSON.parse(await run('wp_set_current_user('+actor.id+');$c=json_decode(base64_decode('+literal(rollback)+'),true);$r=anka_publication_rollback($c);echo json_encode(array("receipt"=>$r,"inventory"=>anka_publication_inventory()));'))
 assert.equal(restored.receipt.status,'succeeded');assert.deepEqual(JSON.parse(await targetContent()),originalContent);for(const post of before.inventory.posts.filter(p=>p.post_id!==target.post_id))assert.deepEqual(restored.inventory.posts.find(p=>p.post_id===post.post_id),post);assert.equal(restored.inventory.theme_sha256,before.inventory.theme_sha256);checks.push('explicit exact rollback restores original content and metadata')
 await writeFile(resolve(out,'design-verification.json'),JSON.stringify({checks,wordpress:actor.wordpress,php:actor.php,fixtureWritesOnly:true,clientPublication:false,networking:false},null,2));console.log(JSON.stringify({passed:checks.length}))
}finally{await server[Symbol.asyncDispose]()}

