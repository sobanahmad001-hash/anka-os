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
const runtime=resolve(process.argv[2]),out=resolve(process.argv[3]);await mkdir(out,{recursive:true})
const {runCLI}=await import(pathToFileURL(resolve(runtime,'node_modules/@wp-playground/cli/index.js')))
const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),origin='https://publication.example.test',site=id(1),checks=[]
const server=await runCLI({command:'server',php:'8.3',wp:process.env.ANKA_FIXTURE_WORDPRESS_ZIP_URL||'7.1.3',port:5241,workers:1,login:false,blueprint:{features:{networking:false},steps:[{step:'defineWpConfigConsts',consts:{WP_ENVIRONMENT_TYPE:'production',ANKA_PUBLICATION_SITE_ID:site,ANKA_PUBLICATION_ENABLED:true,DISABLE_WP_CRON:true,WP_HTTP_BLOCK_EXTERNAL:true,AUTOMATIC_UPDATER_DISABLED:true}}]}})
await server.playground.defineConstant('WP_HOME',origin);await server.playground.defineConstant('WP_SITEURL',origin)
const run=async code=>{const r=await server.playground.run({code:'<?php require "/wordpress/wp-load.php";'+code});assert.equal(r.exitCode,0,r.errors);return r.text}
const literal=value=>JSON.stringify(Buffer.from(JSON.stringify(value)).toString('base64'))
async function copyTree(local,remote){await server.playground.mkdir(remote);for(const e of await readdir(local,{withFileTypes:true})){const p=resolve(local,e.name),q=remote+'/'+e.name;if(e.isDirectory())await copyTree(p,q);else await server.playground.writeFile(q,await readFile(p))}}
try{
 await copyTree(resolve('wordpress/anka-publication'),'/wordpress/wp-content/plugins/anka-publication')
 const actor=JSON.parse(await run('require_once ABSPATH."wp-admin/includes/plugin.php";activate_plugin("anka-publication/anka-publication.php");$id=wp_insert_user(array("user_login"=>"synthetic-design-publisher","user_pass"=>wp_generate_password(32),"role"=>"anka_publication_agent"));update_option("permalink_structure","/%postname%/");echo json_encode(array("id"=>$id,"wordpress"=>get_bloginfo("version"),"php"=>PHP_VERSION));'))
 assert.equal(actor.wordpress,'7.1.3');assert.ok(actor.php.startsWith('8.3.'))
 const blocks='<!-- wp:group {"className":"anka-native-page an-background-ffffff an-ink-111111 an-body-arial an-heading-georgia an-width-1100 an-gutter-24 an-unit-8 an-bodyw-400 an-headingw-700"} --><div class="wp-block-group anka-native-page an-background-ffffff an-ink-111111 an-body-arial an-heading-georgia an-width-1100 an-gutter-24 an-unit-8 an-bodyw-400 an-headingw-700"><!-- wp:heading {"level":1} --><h1 class="wp-block-heading">Exact saved fixture design</h1><!-- /wp:heading --><!-- wp:paragraph --><p>Reviewed fixture copy.</p><!-- /wp:paragraph --></div><!-- /wp:group -->'
 const title='Exact saved fixture design'
 const draft=JSON.parse(await run('$data=json_decode(base64_decode('+literal({title,blocks})+'),true);$id=wp_insert_post(wp_slash(array("post_type"=>"page","post_status"=>"draft","post_name"=>"design-source","post_title"=>$data["title"],"post_content"=>$data["blocks"])),true);$p=get_post($id);echo json_encode(array("id"=>$id,"version"=>anka_publication_digest((object)array("title"=>$p->post_title,"blocks"=>$p->post_content,"status"=>$p->post_status,"modified"=>$p->post_modified_gmt))));'))
 await run('foreach(get_posts(array("post_type"=>"page","post_status"=>"publish")) as $p){update_post_meta($p->ID,"_anka_meta_description","Existing reviewed SEO description");}')
 const before=JSON.parse(await run('wp_set_current_user('+actor.id+');echo json_encode(array("inventory"=>anka_publication_inventory(),"theme"=>get_stylesheet(),"capability"=>anka_published_design_capability()));'))
 const target=before.inventory.posts.find(p=>p.post_type==='page'&&p.post_status==='publish')
 assert.ok(target)
 const targetContent=()=>run('$p=get_post('+target.post_id+');$r=array();foreach(array("post_title","post_content","post_excerpt","post_name","post_parent","post_status") as $key){$r[$key]=$p->$key;}foreach(array("_wp_page_template","_anka_meta_description","_anka_publication_page_id") as $key){$r[$key]=get_post_meta($p->ID,$key,false);}echo json_encode($r);')
 const originalContent=JSON.parse(await targetContent())
 const scope={organization_id:id(2),project_id:id(3),page_id:id(4),work_item_id:id(5),page_revision:1,page_url:origin+target.path+'/'},reply=id(6)
 const manifest={schema:'anka-page-design-publication-v1',scope,reply_id:reply,payload_checksum:'a'.repeat(64),draft_approval_id:id(7),reviewed_images:[],target_id:id(8),site_id:site,origin,source_draft:{post_id:draft.id,version:draft.version},page:{path:target.path,title,post_content:blocks,blocks_sha256:createHash('sha256').update(blocks).digest('hex')},renderer:'anka-native-desktop-mobile-v1'}
 const proof={manifest,source_sha256:await digest(manifest),renderer_sha256:before.capability.renderer_sha256}
 const selected={page_id:scope.page_id,page_key:'fixture-page',job_id:id(9),package_sha256:proof.source_sha256,path:target.path,operation:'replace',post_id:target.post_id,expected_post_revision:target.revision,expected_post_sha256:target.sha256}
 const review={scope:{organization_id:id(2),project_id:id(3),engagement_id:id(10)},target:{site_id:site,origin,target_id:id(8)},inspection:before.inventory,site_version_id:reply,pages:[selected],theme_change:{mode:'retain',expected_sha256:before.inventory.theme_sha256,reviewed_sha256:before.inventory.theme_sha256,sitewide_impact_acknowledged:false,affected_posts:[]}}
 Object.assign(selected,{source_review_sha256:proof.source_sha256,site_version_id:reply,qa:{kind:'website_design',receipt_id:id(20),reply_id:reply,page_id:scope.page_id,source_sha256:proof.source_sha256,current:true},release_approval:{kind:'website_design',id:id(21),qa_receipt_id:id(20),reply_id:reply,decision:'approved',current:true}})
 Object.assign(review.target,{connection_id:id(22),environment:'production',connection_revision:'2026-12-07T00:00:00Z'})
 const reviewed=await reviewWebsitePublication(review),now=new Date().toISOString()
 const payload=await buildWebsitePublicationBundle({source_kind:'website_design',native_design:proof,site_version_id:reply,pages:[selected],retained_theme_sha256:before.inventory.theme_sha256})
 const command=await publicationCommand({id:id(23),created_by:id(24),created_at:now,snapshot:review,review_sha256:reviewed.review_sha256},{id:id(12),request_id:id(11),review_id:id(23),created_by:id(24),created_at:now},payload,id(24))
 const execute=async(c,user=actor.id)=>JSON.parse(await run('wp_set_current_user('+user+');$c=json_decode(base64_decode('+literal(c)+'),true);try{echo json_encode(array("ok"=>true,"receipt"=>anka_publication_execute($c)));}catch(Throwable $e){echo json_encode(array("ok"=>false,"error"=>$e->getMessage()));}'))
 assert.equal((await execute(command,0)).ok,false);checks.push('anonymous publication denied')
 const stale=structuredClone(command);stale.bundle.design_source.manifest.source_draft.version='f'.repeat(64);stale.bundle.design_source.source_sha256=await digest(stale.bundle.design_source.manifest);const{payload_sha256:_p,...p}=stale.bundle;stale.bundle.payload_sha256=await digest(p);const{command_sha256:_c,...c}=stale;stale.command_sha256=await digest(c);assert.equal((await execute(stale)).ok,false);checks.push('changed source proof rejected before admission')
 const result=await execute(command);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.receipt.status,'succeeded')
 const after=JSON.parse(await run('wp_set_current_user('+actor.id+');global $wpdb;echo json_encode(array("inventory"=>anka_publication_inventory(),"theme"=>get_stylesheet(),"rows"=>$wpdb->get_results("SELECT * FROM ".$wpdb->posts." ORDER BY ID",ARRAY_A)));'))
 assert.equal(after.theme,before.theme);assert.equal(after.inventory.theme_sha256,before.inventory.theme_sha256);assert.equal(after.inventory.posts.find(p=>p.post_id===draft.id).post_status,'draft');checks.push('exact design published while source draft and active theme remain unchanged')
 assert.equal(await run('echo get_post_meta('+target.post_id+',"_anka_meta_description",true);'),'Existing reviewed SEO description');checks.push('existing SEO metadata preserved')
 for(const post of before.inventory.posts.filter(p=>p.post_id!==target.post_id))assert.deepEqual(after.inventory.posts.find(p=>p.post_id===post.post_id),post);checks.push('every unselected page remains byte-identical')
 assert.deepEqual((await execute(command)).receipt,result.receipt);assert.deepEqual(JSON.parse(await run('global $wpdb;echo json_encode($wpdb->get_results("SELECT * FROM ".$wpdb->posts." ORDER BY ID",ARRAY_A));')),after.rows);checks.push('identical publication retry returns one receipt without another revision')
 const rendered=await server.playground.run({scriptPath:'/wordpress/index.php',relativeUri:target.path+'/',protocol:'https',method:'GET',$_SERVER:{HTTP_HOST:new URL(origin).host,SERVER_NAME:new URL(origin).hostname,SERVER_PORT:'443',HTTPS:'on',REQUEST_URI:target.path+'/'}})
 assert.equal(rendered.httpStatusCode,200);assert.ok(rendered.text.includes('Exact saved fixture design'));assert.ok(rendered.text.includes('anka-published-design'));assert.ok(rendered.text.includes('native-preview.css'));checks.push('anonymous public page renders exact native content and scoped renderer')
 await writeFile(resolve(out,'published-fixture.html'),rendered.text)
 const outcome=JSON.parse(await run('wp_set_current_user('+actor.id+');$r=rest_do_request(new WP_REST_Request("GET","/anka-publish/v1/requests/'+command.request_id+'"));echo json_encode($r->get_data());'))
 const {original_theme_sha256,...retained}=outcome.rollback
 const rollbackReview=await reviewWebsiteRollback({scope:review.scope,target:review.target,inspection:after.inventory,retained,theme_change:{mode:'restore',expected_sha256:after.inventory.theme_sha256,reviewed_sha256:original_theme_sha256,sitewide_impact_acknowledged:true,affected_posts:after.inventory.posts.map(({post_id,revision,sha256})=>({post_id,revision,sha256}))}})
 const rollbackTime=new Date().toISOString(),rollback=await rollbackCommand({id:id(31),kind:'rollback',created_by:id(24),created_at:rollbackTime,snapshot:rollbackReview.snapshot,review_sha256:rollbackReview.review_sha256},{id:id(32),request_id:id(33),review_id:id(31),created_by:id(24),created_at:rollbackTime},id(24))
 const restored=JSON.parse(await run('wp_set_current_user('+actor.id+');$c=json_decode(base64_decode('+literal(rollback)+'),true);$r=anka_publication_rollback($c);echo json_encode(array("receipt"=>$r,"inventory"=>anka_publication_inventory()));'))
 assert.equal(restored.receipt.status,'succeeded');assert.deepEqual(JSON.parse(await targetContent()),originalContent);for(const post of before.inventory.posts.filter(p=>p.post_id!==target.post_id))assert.deepEqual(restored.inventory.posts.find(p=>p.post_id===post.post_id),post);assert.equal(restored.inventory.theme_sha256,before.inventory.theme_sha256);checks.push('explicit exact rollback restores original content and metadata')
 await writeFile(resolve(out,'design-verification.json'),JSON.stringify({checks,wordpress:actor.wordpress,php:actor.php,fixtureWritesOnly:true,clientPublication:false,networking:false},null,2));console.log(JSON.stringify({passed:checks.length}))
}finally{await server[Symbol.asyncDispose]()}

