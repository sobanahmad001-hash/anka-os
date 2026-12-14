<?php
// Disposable WordPress fixture only. No client identities or remote requests.
define('WP_INSTALLING',true);
require '/var/www/html/wp-load.php';
require_once '/candidate/wordpress/anka-drafts/anka-drafts.php';
anka_figma_register_layers();
function figma_check($ok,$message){if(!$ok)throw new Exception($message);echo "PASS $message\n";}
$faq_id='I801:22;811:73';
$faq_attrs=array('nodeId'=>$faq_id,'kind'=>'paragraph','text'=>'Fixture FAQ');
figma_check(anka_figma_attributes($faq_attrs)['nodeId']===$faq_id
 && strpos(anka_figma_render($faq_attrs,''),'data-figma-node="'.$faq_id.'"')!==false,'instance child identity survives WordPress draft render');
function figma_call($action,$body){$r=new WP_REST_Request('POST','/anka-drafts/v1/'.$action);$r->set_header('Content-Type','application/json');$r->set_body(wp_json_encode($body));return anka_draft_handle($r,$action==='save');}
wp_set_current_user(1);update_option('home','https://figma-fixture.example.test');update_option('siteurl','https://figma-fixture.example.test');
$one=wp_insert_post(array('post_type'=>'page','post_status'=>'draft','post_title'=>'Buyer fixture'));
$two=wp_insert_post(array('post_type'=>'page','post_status'=>'draft','post_title'=>'Seller fixture'));
$public=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Unrelated live fixture','post_content'=>'Preserve this content'));
$org=wp_generate_uuid4();$project=wp_generate_uuid4();$site=wp_generate_uuid4();
$scopes=array(array('organization_id'=>$org,'project_id'=>$project,'card_kind'=>'engagement_work_item','card_id'=>wp_generate_uuid4()),array('organization_id'=>$org,'project_id'=>$project,'card_kind'=>'engagement_work_item','card_id'=>wp_generate_uuid4()));
define('ANKA_DRAFT_SCOPE',array('organization_id'=>$org,'project_id'=>$project,'site_id'=>$site));
define('ANKA_DRAFT_ADOPTIONS',array(implode(':',array_values($scopes[0]))=>$one,implode(':',array_values($scopes[1]))=>$two));
$actor=wp_create_user('figma_fixture_actor','disposable-fixture-only');$u=new WP_User($actor);$u->set_role('subscriber');$u->add_cap('anka_edit_staging_drafts');wp_set_current_user($actor);$GLOBALS['wp_rest_application_password_uuid']=wp_generate_uuid4();
$blocks=file_get_contents('/tmp/anka-figma-generated-blocks');
if(wp_kses_post($blocks)!==$blocks){echo json_encode(array('expected_blocks'=>$blocks,'sanitized_blocks'=>wp_kses_post($blocks)));throw new Exception('Figma block serialization differs from WordPress');}
foreach($scopes as $index=>$scope){
 $before=figma_call('read',array('scope'=>$scope));figma_check(!is_wp_error($before),'read exact fixture target');
 $command=array('scope'=>$scope,'request_id'=>wp_generate_uuid4(),'expected_version'=>$before['version'],'title'=>$index?'Seller fixture':'Buyer fixture','blocks'=>$blocks,'change_summary'=>'Figma fixture source only','expected_layout'=>array('post_id'=>$before['post_id'],'style_signature'=>anka_native_style_signature(),'figma_renderer'=>'anka-figma-blocks-v1'));
 $saved=figma_call('save',$command);figma_check(!is_wp_error($saved),is_wp_error($saved)?$saved->get_error_message():'saved editable source');
 $retry=figma_call('save',$command);figma_check($saved===$retry,'identical retry returns the same revision');
 $read=figma_call('read',array('scope'=>$scope));figma_check($read['blocks']===$blocks&&$read['status']==='draft','reopen exact draft blocks');
 $rendered=do_blocks($blocks);figma_check(strpos($rendered,'Buyer &lt;guide&gt;')!==false&&strpos($rendered,'font-size:28px')!==false&&strpos($rendered,'/contact/')!==false,'real WordPress renders exact text, mobile typography and CTA');
 $stale=$command;$stale['request_id']=wp_generate_uuid4();figma_check(is_wp_error(figma_call('save',$stale)),'stale revision denied');
}
$foreign=$scopes[0];$foreign['project_id']=wp_generate_uuid4();figma_check(is_wp_error(figma_call('read',array('scope'=>$foreign))),'cross-project target denied');
$bad=array('nodeId'=>'1:1','kind'=>'paragraph','style'=>array('color'=>'red;position:fixed'),'text'=>'Injected');try{anka_figma_attributes($bad);throw new Exception('TEST unsafe style allowed');}catch(Throwable $e){if(strpos($e->getMessage(),'TEST')===0)throw $e;}
figma_check(get_post($public)->post_content==='Preserve this content'&&get_post($public)->post_status==='publish','unrelated published page unchanged');
echo json_encode(array('passed'=>true,'pages'=>2,'published'=>false,'rendered_base64'=>base64_encode(do_blocks($blocks))));
