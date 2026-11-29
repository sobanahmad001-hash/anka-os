<?php
// Fresh PHP process, existing disposable database. Never a hosted site.
define('WP_ENVIRONMENT_TYPE','production');
define('WP_INSTALLING',true);
require '/var/www/html/wp-load.php';
require '/candidate/wordpress/anka-drafts/anka-drafts.php';
wp_set_current_user(1);
wp_get_current_user()->add_cap('anka_edit_staging_drafts');
$GLOBALS['wp_rest_application_password_uuid']='55555555-5555-4555-8555-555555555555';
$checks=0;
function verify_live_fixture($ok,$label){global $checks;if(!$ok){throw new Exception($label);} $checks++;echo "PASS $label\n";}
define('ANKA_DRAFT_SCOPE',array('organization_id'=>'11111111-1111-4111-8111-111111111111','project_id'=>'22222222-2222-4222-8222-222222222222','site_id'=>'33333333-3333-4333-8333-333333333333'));
define('ANKA_DRAFT_ADOPTIONS',array());
verify_live_fixture(is_wp_error(anka_draft_permission()),'live host denied by default');
$scope=array('organization_id'=>ANKA_DRAFT_SCOPE['organization_id'],'project_id'=>ANKA_DRAFT_SCOPE['project_id'],'card_kind'=>'engagement_work_item','card_id'=>'98989898-9898-4898-8898-989898989898');
define('ANKA_DRAFT_ONLY_ORIGIN','https://staging.example.test');
define('ANKA_DRAFT_ALLOWED_CARDS',array(implode(':',array_values($scope))));
verify_live_fixture(anka_draft_permission()===true,'exact origin opt-in permits draft route');
update_option('home','https://other.example.test');
verify_live_fixture(is_wp_error(anka_draft_permission()),'moved host denied');
update_option('home','https://staging.example.test');
$wrong=$scope;$wrong['card_id']='97979797-9797-4797-8797-979797979797';
try{anka_draft_scope($wrong);$denied=false;}catch(Exception $e){$denied=true;}
verify_live_fixture($denied,'other card denied');
$public=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Existing public page','post_content'=>'Keep public content'));
$cmd=array('scope'=>$scope,'request_id'=>'96969696-9696-4696-8696-969696969696','expected_version'=>null,'title'=>'Synthetic private draft','blocks'=>'<!-- wp:paragraph --><p>Fixture only</p><!-- /wp:paragraph -->','change_summary'=>'Disposable acceptance');
function live_call($cmd){$r=new WP_REST_Request('POST','/anka-drafts/v1/save');$r->set_body(wp_json_encode($cmd));$r->set_header('Content-Type','application/json');return anka_draft_handle($r,true);}
$first=live_call($cmd);verify_live_fixture(!is_wp_error($first)&&$first['status']==='draft','live host creates only draft');
$count=count(wp_get_post_revisions($first['post_id']));
verify_live_fixture(live_call($cmd)===$first&&count(wp_get_post_revisions($first['post_id']))===$count,'retry preserves revision and receipt');
verify_live_fixture(get_post($public)->post_status==='publish'&&get_post($public)->post_content==='Keep public content','public page unchanged');
wp_update_post(array('ID'=>$first['post_id'],'post_status'=>'publish'));
$cmd['request_id']='95959595-9595-4595-8595-959595959595';$cmd['expected_version']=$first['version'];
verify_live_fixture(is_wp_error(live_call($cmd)),'bound page published by human cannot be edited');
echo json_encode(array('checks'=>$checks,'passed'=>true))."\n";
