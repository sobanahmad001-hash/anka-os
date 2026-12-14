<?php
// Runs only on the disposable WordPress/MariaDB database from run-editable-wordpress.sh.
define('WP_ENVIRONMENT_TYPE','production');define('WP_INSTALLING',true);
define('ANKA_PUBLICATION_ENABLED',true);define('ANKA_PUBLICATION_SITE_ID','cccccccc-1111-4111-8111-111111111111');
require '/var/www/html/wp-load.php';
require '/candidate/wordpress/anka-publication/anka-publication.php';
require '/candidate/wordpress/anka-drafts/anka-drafts.php';
function paired_check($ok,$name){if(!$ok){throw new Exception($name);} echo 'PASS '.$name.PHP_EOL;}
global $wpdb;
update_option('permalink_structure','/%postname%/');$GLOBALS['wp_rewrite']->init();
$scope=array('organization_id'=>wp_generate_uuid4(),'project_id'=>wp_generate_uuid4(),'card_kind'=>'engagement_work_item','card_id'=>wp_generate_uuid4());
$path='/cctv-installation-birmingham/';
$a=array('scope'=>$scope,'site_id'=>ANKA_PUBLICATION_SITE_ID,'page_id'=>wp_generate_uuid4(),'title'=>'CCTV installation','path'=>$path,'post_id'=>null);
$public=wp_insert_post(array('post_status'=>'publish','post_type'=>'page','post_title'=>'CCTV installation','post_name'=>'cctv-installation-birmingham','post_content'=>'Original public content'));
wp_set_current_user(1);
$agent=anka_private_draft_agent($scope['project_id'],true);
wp_set_current_user($agent->ID);
$post=anka_private_draft_post($a,$scope,true);
paired_check($post!==$public && get_post_status($post)==='draft','existing matching public page is never adopted');
paired_check(anka_private_draft_post($a,$scope,true)===$post,'bootstrap retry reopens one private draft');
$wrong=$a;$wrong['path']='/another/';
try{anka_private_draft_post($wrong,$scope,true);$refused=false;}catch(Exception $e){$refused=true;}
paired_check($refused,'changed page path refuses existing binding');
$GLOBALS['anka_private_draft_call']=array('scope'=>$scope,'site_id'=>$a['site_id'],'post_id'=>$post,'agent_id'=>(int)$agent->ID);
paired_check(anka_draft_permission()===true && !current_user_can('edit_pages') && !current_user_can('anka_publish_packages'),'draft operations run with the narrow draft editor');
function paired_req($value){$r=new WP_REST_Request('POST');$r->set_header('Content-Type','application/json');$r->set_body(wp_json_encode($value));return $r;}
$read=anka_draft_handle(paired_req(array('scope'=>$scope)),false);
paired_check(!is_wp_error($read)&&$read['post_id']===$post,'private draft opens through the existing receiver');
$command=array('scope'=>$scope,'request_id'=>wp_generate_uuid4(),'expected_version'=>$read['version'],'title'=>'Updated CCTV copy',
    'blocks'=>"<!-- wp:paragraph -->\n<p>Private saved wording.</p>\n<!-- /wp:paragraph -->",'change_summary'=>'Synthetic private draft check');
$saved=anka_draft_handle(paired_req($command),true);
paired_check(!is_wp_error($saved)&&$saved['post_id']===$post&&$saved['status']==='draft','existing receiver saves exact private draft');
paired_check(anka_draft_handle(paired_req($command),true)===$saved,'same private save returns original receipt');
$inspection=anka_publication_post($post);
paired_check(strpos($inspection['path'],'/anka-private-')===0 && $inspection['post_status']==='draft','saved draft has a distinct inspectable publication inventory path');
$other=$scope;$other['card_id']=wp_generate_uuid4();
paired_check(is_wp_error(anka_draft_handle(paired_req(array('scope'=>$other)),false)),'other card denied');
unset($GLOBALS['anka_private_draft_call']);
paired_check(is_wp_error(anka_draft_permission()),'ordinary unbound request has no card access');
if(get_bloginfo('version')==='7.1.3' && PHP_MAJOR_VERSION===8 && PHP_MINOR_VERSION===3){
    add_role('anka_publication_agent','Anka Publication Agent',array('read'=>true,'anka_publish_packages'=>true));
    $login='anka_pair_'.substr(hash('sha256',$scope['project_id'].':production'),0,32);
    $pub=wp_insert_user(array('user_login'=>$login,'user_pass'=>wp_generate_password(64),'role'=>'anka_publication_agent'));
    wp_set_current_user($pub);
    $GLOBALS['wp_rest_application_password_uuid']=wp_generate_uuid4();
    $proof=anka_private_draft_request(paired_req(array('authority'=>$a,'operation'=>'bootstrap','command'=>null)));
    paired_check(!is_wp_error($proof)&&$proof->get_data()['post_id']===$post,'paired production receiver returns the exact site/page grant');
    paired_check(get_current_user_id()===$pub,'original user restored after scoped call');
    $wrong=$a;$wrong['scope']['project_id']=wp_generate_uuid4();
    paired_check(is_wp_error(anka_private_draft_request(paired_req(array('authority'=>$wrong,'operation'=>'bootstrap','command'=>null)))),'other paired project denied');
} else {
    paired_check(is_wp_error(anka_publication_permission()),'unsupported publication runtime fails closed');
}
paired_check(get_post($public)->post_content==='Original public content'&&get_post($public)->post_status==='publish','public page content and status preserved');
wp_set_current_user(1);wp_update_post(array('ID'=>$post,'post_status'=>'publish'));
try{anka_private_draft_post($a,$scope,true);$refused=false;}catch(Exception $e){$refused=true;}
paired_check($refused,'a manually published draft cannot be re-adopted');
echo 'Paired private draft checks finished on WordPress '.get_bloginfo('version').' / PHP '.PHP_VERSION.PHP_EOL;
