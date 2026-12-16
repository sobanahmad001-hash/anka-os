// Run against disposable WordPress with official plugin ZIPs. No client data or provider account.
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const [runtime,rankmath,elementor]=process.argv.slice(2)
if(!runtime||!rankmath||!elementor)throw Error('Pass the Playground runtime, Rank Math ZIP, then Elementor ZIP.')
const {runCLI}=await import(pathToFileURL(resolve(runtime,'node_modules/@wp-playground/cli/index.js')))
const site='00000000-0000-4000-8000-000000000777'
const server=await runCLI({command:'server',php:'8.3',wp:process.env.ANKA_FIXTURE_WORDPRESS_ZIP_URL||'https://wordpress.org/wordpress-7.1.5.zip',port:5289,workers:1,login:false,blueprint:{features:{networking:false},steps:[{step:'defineWpConfigConsts',consts:{WP_ENVIRONMENT_TYPE:'production',ANKA_PUBLICATION_SITE_ID:site,ANKA_PUBLICATION_ENABLED:true,DISABLE_WP_CRON:true,WP_HTTP_BLOCK_EXTERNAL:true,AUTOMATIC_UPDATER_DISABLED:true}}]}})
const pg=server.playground
const php=async code=>{const res=await pg.run({code:'<?php require "/wordpress/wp-load.php";'+code});assert.equal(res.exitCode,0,res.errors||res.text);return res.text}
async function copy(dir,dest){await pg.mkdir(dest);for(const file of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,file.name),remote=dest+'/'+file.name;if(file.isDirectory())await copy(path,remote);else await pg.writeFile(remote,await readFile(path))}}
const publicHome=async()=>{
  const r=await pg.run({scriptPath:'/wordpress/index.php',relativeUri:'/',protocol:'https',method:'GET',$_SERVER:{HTTP_HOST:'publication.example.test',SERVER_NAME:'publication.example.test',SERVER_PORT:'443',HTTPS:'on',REQUEST_URI:'/'}})
  assert.equal(r.httpStatusCode,200);return r.text
}
try{
  await pg.defineConstant('WP_HOME','https://publication.example.test')
  await pg.defineConstant('WP_SITEURL','https://publication.example.test')
  await copy(resolve('wordpress/anka-publication'),'/wordpress/wp-content/plugins/anka-publication')
  await pg.writeFile('/tmp/rank.zip',await readFile(rankmath));await pg.writeFile('/tmp/elementor.zip',await readFile(elementor))
  await php(`require_once ABSPATH.'wp-admin/includes/file.php';require_once ABSPATH.'wp-admin/includes/plugin.php';
    WP_Filesystem();foreach(['rank','elementor'] as $file){$r=unzip_file('/tmp/'.$file.'.zip',WP_PLUGIN_DIR);if(is_wp_error($r))throw new Exception($r->get_error_message());}
    foreach(['anka-publication/anka-publication.php','seo-by-rank-math/rank-math.php','elementor/elementor.php'] as $file){if(!file_exists(WP_PLUGIN_DIR.'/'.$file))throw new Exception('Plugin missing');}
    update_option('rank_math_registration_skip',1); // Use Rank Math's offline setup option in this fixture.
    update_option('active_plugins',['anka-publication/anka-publication.php','seo-by-rank-math/rank-math.php','elementor/elementor.php']);`)
  await php(`if(!defined('ELEMENTOR_VERSION')||!defined('RANK_MATH_VERSION'))throw new Exception('A real plugin did not load');
    wp_set_current_user(1);
    update_option('permalink_structure','/%postname%/');flush_rewrite_rules(false);
    $id=wp_insert_post(['post_type'=>'page','post_status'=>'publish','post_title'=>'Original homepage','post_name'=>'home','post_content'=>'Original page content']);
    update_option('show_on_front','page');update_option('page_on_front',$id);
    update_post_meta($id,'_elementor_edit_mode','builder');update_post_meta($id,'_elementor_data','[]');
    update_post_meta($id,'rank_math_title','Original Rank Math title');update_post_meta($id,'rank_math_description','Original Rank Math description');`)
  await pg.mkdir('/wordpress/wp-content/mu-plugins')
  await pg.writeFile('/wordpress/wp-content/mu-plugins/fixture.php',`<?php add_filter('anka_design_front_page_overlay_v1',static function($prior,$id){return get_option('fixture_spec');},10,2);
  add_filter('template_include',static function($template){if(is_front_page()&&anka_overlay_public_body((int)get_queried_object_id())!==null)return __DIR__.'/fixture-home.php';return $template;});`)
  await pg.writeFile('/wordpress/wp-content/mu-plugins/fixture-home.php',`<?php if(!did_action('template_redirect'))return;?><!doctype html><html><head><?php wp_head();?></head><body><?php echo do_blocks(anka_overlay_public_body((int)get_queried_object_id()));wp_footer();?></body></html>`)
  const original=await publicHome()
  const originalTitle=original.match(/<title>([^<]+)<\/title>/i)?.[1]
  assert.equal(originalTitle,'Original Rank Math title')
  assert.ok(original.includes('Original Rank Math description'),'Missing original Rank Math description')
  const setup=await php(`$id=(int)get_option('page_on_front');$source=wp_generate_uuid4();$spec=['post_id'=>$id,'path'=>'/','origin'=>untrailingslashit(home_url()),'site_id'=>ANKA_PUBLICATION_SITE_ID,'project_id'=>wp_generate_uuid4(),'page_id'=>$source,'reply_id'=>wp_generate_uuid4(),'draft_id'=>$id+300,'adapter_sha256'=>str_repeat('a',64)];
    update_option('fixture_spec',$spec);
    $blocks='<!-- wp:paragraph --><p>Reviewed public presentation</p><!-- /wp:paragraph -->';$r=['binding'=>$spec,'request_id'=>wp_generate_uuid4(),'blocks'=>$blocks,'blocks_sha256'=>hash('sha256',$blocks),'legacy_sha256'=>anka_overlay_legacy_hash($id,$spec)];
    add_option(anka_overlay_option($id),$r,'',false);
    $observed=anka_publication_post($id);$inspected=anka_page_seo_inspect($id);$fields=anka_page_seo_empty_fields();$fields['title']='Signed homepage title';$fields['description']='Signed homepage description';
    $body=['page_id'=>wp_generate_uuid4(),'site_id'=>ANKA_PUBLICATION_SITE_ID,'path'=>'/','managed_page_id'=>$source,'version_id'=>wp_generate_uuid4(),'version'=>1,'expected'=>$inspected['fingerprint'],'fields'=>$fields];
    try{anka_page_seo_apply($id,array_merge($body,['managed_page_id'=>wp_generate_uuid4()]));throw new Exception('Incorrect source accepted');}catch(Exception $e){if($e->getMessage()==='Incorrect source accepted')throw $e;}
    $saved=anka_page_seo_apply($id,$body);if(anka_page_seo_apply($id,$body)!==$saved)throw new Exception('Retry identity changed');
    if(anka_publication_post($id)!==$observed)throw new Exception('SEO changed the publication receipt identity');
    echo json_encode([get_bloginfo('version'),ELEMENTOR_VERSION,RANK_MATH_VERSION,$saved['provider']]);`)
  assert.equal(JSON.parse(setup).at(-1),'rankmath')
  const published=await publicHome()
  assert.match(published,/Reviewed public presentation/)
  assert.match(published,/<title>Signed homepage title<\/title>/i)
  assert.equal((published.match(/<meta[^>]+name=["']description["'][^>]+content=["']Signed homepage description["']/gi)||[]).length,1)
  await php(`$id=(int)get_option('page_on_front');$r=get_option(anka_overlay_option($id));anka_overlay_restore(['post_id'=>$id,'overlay_sha256'=>anka_publication_digest((object)$r)],$r['request_id']);
    if(anka_page_seo_inspect($id)['version_id']!==null || get_post_meta($id,'rank_math_title',true)!=='Original Rank Math title' || get_post_meta($id,'_elementor_data',true)!=='[]')throw new Exception('Original settings changed');`)
  const restored=await publicHome()
  assert.equal(restored.match(/<title>([^<]+)<\/title>/i)?.[1],originalTitle)
  assert.equal(restored.includes('Original Rank Math description'),original.includes('Original Rank Math description'));assert.doesNotMatch(restored,/Signed homepage (?:title|description)|Reviewed public presentation/)
  console.log('Verified real WordPress, Elementor, Rank Math, published home, SEO retry and presentation rollback:',setup)
}finally{await server[Symbol.asyncDispose]()}
