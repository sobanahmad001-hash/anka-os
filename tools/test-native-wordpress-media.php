<?php
// Run after test-editable-wordpress.php in its disposable container only.
define('WP_INSTALLING',true);
require '/var/www/html/wp-load.php';
require_once '/candidate/wordpress/anka-drafts/anka-drafts.php';
require_once '/candidate/wordpress/anka-drafts/native-media.php';
function media_check($ok,$message){if(!$ok)throw new Exception($message);echo "PASS $message\n";}
function media_call($action,$a){$r=new WP_REST_Request('POST','/anka-drafts/v1/'.$action);$r->set_header('Content-Type','application/json');$r->set_body(wp_json_encode($a));return $action==='read_media'?anka_media_read($r):anka_media_import($r);}
wp_set_current_user(1);
update_option('home','https://staging.example.test');
update_option('siteurl','https://staging.example.test');
$draft=wp_insert_post(array('post_type'=>'page','post_status'=>'draft','post_title'=>'Private asset fixture'));
$public=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Published asset fixture'));
$scope=array('organization_id'=>wp_generate_uuid4(),'project_id'=>wp_generate_uuid4(),'card_kind'=>'engagement_work_item','card_id'=>wp_generate_uuid4());
define('ANKA_DRAFT_SCOPE',array('organization_id'=>$scope['organization_id'],'project_id'=>$scope['project_id'],'site_id'=>wp_generate_uuid4()));
define('ANKA_DRAFT_ADOPTIONS',array(implode(':',array_values($scope))=>$draft));
$actor=wp_create_user('native_media_fixture','disposable-only-password');
$u=new WP_User($actor);$u->set_role('subscriber');$u->add_cap('anka_edit_staging_drafts');
wp_set_current_user($actor);$GLOBALS['wp_rest_application_password_uuid']=wp_generate_uuid4();
$png=base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQoAAAAASUVORK5CYII=');
$base=array('scope'=>$scope,'mime_type'=>'image/png','checksum'=>hash('sha256',$png),'byte_length'=>strlen($png),'bytes_base64'=>base64_encode($png));
$oldFile=wp_upload_bits('existing-media-fixture.png',null,$png);
$existing=wp_insert_attachment(array('post_title'=>'Existing courtyard','post_status'=>'inherit','post_mime_type'=>'image/png'),$oldFile['file'],$public);
$before=(int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type='attachment'");
$dup=media_call('import_media',$base);
media_check(!is_wp_error($dup)&&$dup['reused']&&$dup['item']['attachment_id']===$existing,'pre-existing image reused by checksum with same ID and URL');
$search=media_call('read_media',array('scope'=>$scope,'search'=>'Existing courtyard','offset'=>0));
media_check($search['items'][0]['url']===$dup['item']['url'],'existing site image is selectable by title');
$fail=$base;$fail['checksum']=str_repeat('0',64);
media_check(is_wp_error(media_call('import_media',$fail)),'corrupt checksum rejected');
$fail=$base;$fail['mime_type']='image/jpeg';
media_check(is_wp_error(media_call('import_media',$fail)),'wrong MIME rejected');
media_check($before===(int)$wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type='attachment'"),'failed imports created no records');
$png2=base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVQIHWP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC');
$base['checksum']=hash('sha256',$png2);$base['byte_length']=strlen($png2);$base['bytes_base64']=base64_encode($png2);
$first=media_call('import_media',$base);
if(is_wp_error($first))throw new Exception($first->get_error_message());
media_check(!$first['reused']&&get_post($first['item']['attachment_id'])->post_parent===$draft,'new original attached to exact draft');
$retry=media_call('import_media',$base);
media_check($retry['reused']&&$retry['item']===$first['item'],'identical transfer reuses ID, URL and checksum');
$proof=media_call('read_media',array('scope'=>$scope,'attachment_id'=>$first['item']['attachment_id']));
media_check($proof['items'][0]===$first['item'],'existing attachment reopens with same bytes');
$image=$first['item'];$class='anka-image-sha-'.$image['checksum'];
$block=array('blockName'=>'core/image','attrs'=>array('id'=>$image['attachment_id'],'className'=>$class),'innerHTML'=>'<figure class="wp-block-image '.$class.'"><img src="'.esc_url($image['url']).'" alt="Courtyard" class="wp-image-'.$image['attachment_id'].'" /></figure>');
media_check(anka_native_media_validate_block($block,$scope,$draft),'editable image matches exact checked attachment bytes and URL');
$serialized='<!-- wp:image '.wp_json_encode($block['attrs'])." -->\n".$block['innerHTML']."\n<!-- /wp:image -->\n";
anka_draft_blocks($serialized,'',$scope,$draft);
media_check(wp_kses_post($serialized)===$serialized,'complete editable image block survives the receiver and WordPress KSES byte-for-byte');
$bad=$block;$bad['innerHTML']=str_replace($image['url'],'https://other.example/foreign.png',$block['innerHTML']);
try{anka_native_media_validate_block($bad,$scope,$draft);$denied=false;}catch(Exception $e){$denied=true;}
media_check($denied,'foreign image URL rejected at save');
$other=wp_insert_post(array('post_type'=>'page','post_status'=>'private','post_title'=>'Foreign private photo fixture'));
wp_update_post(array('ID'=>$first['item']['attachment_id'],'post_parent'=>$other));
$hidden=media_call('read_media',array('scope'=>$scope,'attachment_id'=>$first['item']['attachment_id']));
media_check($hidden['items']===array(),'attachment on another private page stays hidden');

function original_call($args) {
 $r=new WP_REST_Request('POST','/anka-drafts/v1/read_media_original');
 $r->set_header('Content-Type','application/json');$r->set_body(wp_json_encode($args));
 return anka_media_original($r);
}
$lookup=array('scope'=>$scope,'attachment_id'=>$existing,'checksum'=>hash('sha256',$png));
$original=original_call($lookup);
media_check(!is_wp_error($original)&&$original->get_data()['bytes_base64']===base64_encode($png),'authorized original returns exact inspected disk bytes');
$wrong=$lookup;$wrong['checksum']=str_repeat('0',64);
media_check(is_wp_error(original_call($wrong)),'stale title-matched image checksum rejected');
$wrong=$lookup;$wrong['scope']['project_id']=wp_generate_uuid4();
media_check(is_wp_error(original_call($wrong)),'other project cannot read original bytes');
$wrong=$lookup;$wrong['attachment_id']=$first['item']['attachment_id'];$wrong['checksum']=$first['item']['checksum'];
media_check(is_wp_error(original_call($wrong)),'non-public image on another draft is ineligible');
