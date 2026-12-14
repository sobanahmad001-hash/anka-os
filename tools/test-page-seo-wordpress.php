<?php
// WordPress rendering fixture, sharing only the disposable container database.
define('WP_ENVIRONMENT_TYPE','production');define('WP_INSTALLING',true);
define('ANKA_PUBLICATION_ENABLED',true);define('ANKA_PUBLICATION_SITE_ID','cccccccc-1111-4111-8111-111111111111');
require '/var/www/html/wp-load.php';require '/candidate/wordpress/anka-publication/anka-publication.php';
function test_seo($ok,$name){if(!$ok){throw new Exception($name);} echo 'PASS '.$name.PHP_EOL;}
wp_set_current_user(1);update_option('permalink_structure','/%postname%/');$GLOBALS['wp_rewrite']->init();
$parent=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Our services','post_name'=>'qa-services'));
$page_id=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'CCTV','post_name'=>'cctv','post_parent'=>$parent,'post_content'=>'Visible page body.'));
$source=anka_page_seo_inspect($page_id);$url=get_permalink($page_id);
$fields=array('title'=>'CCTV service in Birmingham','description'=>'Approved search description','canonical'=>$url,'indexing'=>'noindex','schema'=>'WebPage','breadcrumbs'=>'hierarchy');
$body=array('site_id'=>ANKA_PUBLICATION_SITE_ID,'path'=>$source['path'],'page_id'=>wp_generate_uuid4(),'managed_page_id'=>'',
 'version_id'=>wp_generate_uuid4(),'version'=>1,'fields'=>$fields,'expected'=>$source['fingerprint']);
update_post_meta($page_id,'_anka_meta_description','Original theme description');
$body['expected']=anka_page_seo_inspect($page_id)['fingerprint'];
$saved=anka_page_seo_apply($page_id,$body);
test_seo($saved['version_id']===$body['version_id']&&$saved['fields']===$fields,'native page SEO saved in actual WordPress');
test_seo(anka_page_seo_apply($page_id,$body)===$saved,'same SEO version returns the original receipt');
// Reproduce the installed Anka theme adapter so the override has to coexist with its previous metadata.
add_action('wp_head',static function(){
 $old=get_post_meta(get_queried_object_id(),'_anka_meta_description',true);
 if($old!==''){echo '<meta name="description" content="'.esc_attr($old).'">';}
},1);
wp_set_current_user(0);
$GLOBALS['wp_the_query']=new WP_Query(array('page_id'=>$page_id));$GLOBALS['wp_query']=$GLOBALS['wp_the_query'];
do_action('wp',$GLOBALS['wp']);
ob_start();wp_head();$head=ob_get_clean();
test_seo(wp_get_document_title()===$fields['title'],'public document resolves approved search title');
test_seo(substr_count($head,'name="description"')===1&&strpos($head,$fields['description'])!==false,'public head emits one approved meta description');
test_seo(wp_get_canonical_url($page_id)===$url&&isset(apply_filters('wp_robots',array())['noindex']),'public canonical and indexing directive match');
preg_match('~<script type="application/ld\+json">(.+?)</script>~s',$head,$m);
$graph=json_decode($m[1]??'{}',true)['@graph']??array();
test_seo(in_array('WebPage',array_column($graph,'@type'),true)&&in_array('BreadcrumbList',array_column($graph,'@type'),true),'public head contains page and breadcrumb schema');
$GLOBALS['wp_query']->the_post();$content=apply_filters('the_content',get_the_content());wp_reset_postdata();
test_seo(strpos($content,'data-anka-breadcrumbs')!==false&&strpos($content,'Our services')!==false&&strpos($content,'Visible page body.')!==false,'visible breadcrumbs follow the real parent and keep body content');
test_seo(get_post_meta($page_id,'_anka_meta_description',true)==='Original theme description','underlying theme defaults preserved');
