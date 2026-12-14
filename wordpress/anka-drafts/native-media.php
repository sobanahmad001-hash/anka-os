<?php
// Same project, card, application-password and draft binding as the native page receiver.
if (!defined('ABSPATH')) { exit; }
const ANKA_NATIVE_IMAGE_MAX=12582912;

function anka_media_binding($scope) {
 global $wpdb;
 $allowed=anka_draft_permission();
 if(is_wp_error($allowed))throw new Exception('Draft permission required');
 if(current_user_can('manage_options') || current_user_can('publish_pages') || current_user_can('edit_pages'))throw new Exception('Dedicated draft account required');
 $card=anka_draft_scope($scope);
 $id=(int)$wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}anka_draft_bindings WHERE card_key=%s",$card));
 $paired=anka_private_draft_context();
 if($paired && $id!==$paired['post_id'])throw new Exception('Paired draft is missing');
 if(!$id&&!$paired)$id=(int)(ANKA_DRAFT_ADOPTIONS[$card]??0);
 $post=get_post($id);
 if(!$id || !$post || $post->post_type!=='page' || $post->post_status!=='draft')throw new Exception('Existing bound draft required');
 return array('scope'=>$scope,'site_id'=>anka_draft_resolved_site(),'origin'=>untrailingslashit(home_url()),'post_id'=>$id);
}

function anka_media_candidate($id,$bound) {
 $a=get_post($id);
 if(!$a || $a->post_type!=='attachment' || $a->post_status!=='inherit' || !in_array($a->post_mime_type,array('image/jpeg','image/png','video/mp4'),true))return null;
 $parent=get_post((int)$a->post_parent);
 if(!$a->post_parent || !$parent || ($parent->ID!==$bound && (!is_post_publicly_viewable($parent)||$parent->post_password!=='')))return null;
 $file=realpath(get_attached_file($id,true)?:'');
 $base=realpath(wp_get_upload_dir()['basedir']);
 $url=wp_get_attachment_url($id);
 if(!$file || !$base || strpos($file,$base.DIRECTORY_SEPARATOR)!==0 || !is_file($file) || !is_readable($file) || !is_string($url)
 || strpos($url,untrailingslashit(home_url()).'/')!==0 || wp_parse_url($url,PHP_URL_QUERY)!==null || wp_parse_url($url,PHP_URL_FRAGMENT)!==null)return null;
 $size=filesize($file);
 if(!$size || $size>ANKA_NATIVE_IMAGE_MAX)return null;
 if($a->post_mime_type==='video/mp4'){
  if($size>10485760||!anka_web_mp4_header(file_get_contents($file,false,null,0,16)))return null;
 }elseif(wp_get_image_mime($file)!==$a->post_mime_type)return null;
 return array('attachment_id'=>(int)$id,'url'=>$url,'mime_type'=>$a->post_mime_type,'byte_length'=>$size,
 'title'=>$a->post_title,'alt'=>(string)get_post_meta($id,'_wp_attachment_image_alt',true),'file'=>$file);
}

function anka_web_mp4_header($bytes){
 return is_string($bytes)&&strlen($bytes)>=16&&substr($bytes,4,4)==='ftyp'&&in_array(substr($bytes,8,4),array('isom','iso2','mp41','mp42','avc1','M4V ','dash'),true);
}

function anka_media_proof($candidate) {
 $candidate['checksum']=hash_file('sha256',$candidate['file']);
 unset($candidate['file']);
 if(!$candidate['checksum'])throw new Exception('Could not verify original bytes');
 return $candidate;
}

function anka_media_find_checksum($bound,$checksum,$size=null) {
 global $wpdb;
 $after=0;$total=0;$examined=0;
 do {
  $ids=$wpdb->get_col($wpdb->prepare("SELECT ID FROM {$wpdb->posts} WHERE post_type='attachment' AND post_status='inherit' AND post_mime_type IN ('image/jpeg','image/png','video/mp4') AND ID>%d ORDER BY ID LIMIT 100",$after));
  foreach($ids as $id){
   $after=(int)$id;
   if(++$examined>5000)throw new Exception('Media inventory is too large for a checksum scan. Choose an existing attachment instead.');
   $candidate=anka_media_candidate($after,$bound);
   if(!$candidate || ($size!==null && $candidate['byte_length']!==$size))continue;
   $total+=$candidate['byte_length'];
   if($total>134217728)throw new Exception('Choose an existing attachment or narrow the image size before importing.');
   $proof=anka_media_proof($candidate);
   if(hash_equals($proof['checksum'],$checksum))return $proof;
  }
 } while(count($ids)===100);
 return null;
}

function anka_media_read($request) {
 try{
  $args=$request->get_json_params();
  if(strlen($request->get_body())>4000 || !is_array($args))throw new Exception('Bounded media read required');
  $scope=anka_media_binding($args['scope']??null);$keys=array_keys($args);sort($keys);$more=false;
  if($keys===array('attachment_id','scope') && is_int($args['attachment_id']) && $args['attachment_id']>0){
   $item=anka_media_candidate($args['attachment_id'],$scope['post_id']);$items=$item?array(anka_media_proof($item)):array();
  }elseif(in_array($keys,array(array('checksum','scope'),array('byte_length','checksum','scope')),true)
   && is_string($args['checksum']) && preg_match('/^[0-9a-f]{64}$/D',$args['checksum'])){
   $size=$args['byte_length']??null;
   if($size!==null && (!is_int($size)||$size<1||$size>ANKA_NATIVE_IMAGE_MAX))throw new Exception('Invalid image size');
   $item=anka_media_find_checksum($scope['post_id'],$args['checksum'],$size);$items=$item?array($item):array();
  }elseif($keys===array('offset','scope','search') && is_int($args['offset']) && $args['offset']>=0 && $args['offset']<=50000 && is_string($args['search']) && mb_strlen($args['search'])<=120){
   global $wpdb;
   $ids=$wpdb->get_col($wpdb->prepare("SELECT a.ID FROM {$wpdb->posts} a JOIN {$wpdb->posts} p ON p.ID=a.post_parent WHERE a.post_type='attachment' AND a.post_status='inherit' AND a.post_mime_type IN ('image/jpeg','image/png') AND (a.post_parent=%d OR (p.post_status='publish' AND p.post_password='')) AND a.post_title LIKE %s ORDER BY a.ID DESC LIMIT 13 OFFSET %d",$scope['post_id'],'%'.$wpdb->esc_like($args['search']).'%',$args['offset']));
   $more=count($ids)>12;$items=array();
   foreach(array_slice($ids,0,12) as $id)if($item=anka_media_candidate((int)$id,$scope['post_id']))$items[]=anka_media_proof($item);
  }else throw new Exception('Unsupported media read');
  return $scope+array('items'=>$items,'has_more'=>$more);
 }catch(Throwable $e){return new WP_Error('anka_media_read_failed',$e->getMessage(),array('status'=>409));}
}

function anka_media_original($request) {
 try {
  $args=$request->get_json_params();
  if(!is_array($args)||strlen($request->get_body())>4000)throw new Exception('Bounded media reference required');
  $keys=array_keys($args);sort($keys);
  if($keys!==array('attachment_id','checksum','scope')||!is_int($args['attachment_id'])||$args['attachment_id']<1
    ||!is_string($args['checksum'])||!preg_match('/^[a-f0-9]{64}$/D',$args['checksum']))throw new Exception('Exact original reference required');
  $scope=anka_media_binding($args['scope']);
  $candidate=anka_media_candidate($args['attachment_id'],$scope['post_id']);
  if(!$candidate)throw new Exception('Original is unavailable for this draft');
  $bytes=file_get_contents($candidate['file'],false,null,0,ANKA_NATIVE_IMAGE_MAX+1);
  if(!is_string($bytes)||strlen($bytes)!==$candidate['byte_length']||!hash_equals($args['checksum'],hash('sha256',$bytes)))throw new Exception('Original image changed');
  unset($candidate['file']);
  $candidate['checksum']=$args['checksum'];
  $response=new WP_REST_Response($scope+array('item'=>$candidate,'bytes_base64'=>base64_encode($bytes)));
  $response->header('Cache-Control','private, no-store');
  return $response;
 }catch(Throwable $e){return new WP_Error('anka_media_original_failed',$e->getMessage(),array('status'=>409));}
}


function anka_media_import($request) {
 global $wpdb;
 $lock=null;$created=null;$id=0;$committed=false;
 try{
  if(strlen($request->get_body())>17000000)throw new Exception('Image exceeds import limit');
  $a=$request->get_json_params();$keys=is_array($a)?array_keys($a):array();sort($keys);
  if($keys!==array('byte_length','bytes_base64','checksum','mime_type','scope'))throw new Exception('Exact image import required');
  $binding=anka_media_binding($a['scope']);$sha=$a['checksum'];$size=$a['byte_length'];$mime=$a['mime_type'];
  if(!is_string($sha)||!preg_match('/^[0-9a-f]{64}$/D',$sha)||!is_int($size)||$size<1||$size>ANKA_NATIVE_IMAGE_MAX||!in_array($mime,array('image/jpeg','image/png','video/mp4'),true)||!is_string($a['bytes_base64'])||strlen($a['bytes_base64'])!==4*(int)ceil($size/3))throw new Exception('Invalid media metadata');
  $bytes=base64_decode($a['bytes_base64'],true);
  if($bytes===false||strlen($bytes)!==$size||!hash_equals($sha,hash('sha256',$bytes)))throw new Exception('Original image checksum mismatch');
  $video=$mime==='video/mp4';
  if($video){
   if($size>10485760||!anka_web_mp4_header($bytes))throw new Exception('Readable MP4 up to 10 MiB required');
  }else{
   $dimensions=@getimagesizefromstring($bytes);
   if(!$dimensions||$dimensions['mime']!==$mime||$dimensions[0]<1||$dimensions[1]<1||$dimensions[0]*$dimensions[1]>32000000)throw new Exception('Readable PNG or JPEG within pixel limit required');
  }
  $lock='anka-img-'.substr($sha,0,54);
  if((string)$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s,5)',$lock))!=='1')throw new Exception('Image busy. Retry the same image.');
  $binding=anka_media_binding($a['scope']);
  $old=anka_media_find_checksum($binding['post_id'],$sha,$size);
  if($old)return $binding+array('item'=>$old,'reused'=>true);
  $result=wp_upload_bits('anka-'.substr($sha,0,24).($video?'.mp4':($mime==='image/jpeg'?'.jpg':'.png')),null,$bytes);
  if($result['error'])throw new Exception('WordPress media storage failed');
  $created=$result['file'];
  if($video){
   require_once ABSPATH.'wp-admin/includes/media.php';
   $metadata=wp_read_video_metadata($created);
   if(empty($metadata['width'])||empty($metadata['height'])||empty($metadata['fileformat'])||empty($metadata['length']))throw new Exception('A playable video track with dimensions and duration is required');
  }else{$metadata=array('width'=>$dimensions[0],'height'=>$dimensions[1],'file'=>_wp_relative_upload_path($created),'sizes'=>array(),'filesize'=>$size);}
  $id=wp_insert_attachment(array('post_title'=>'Website media '.substr($sha,0,12),'post_mime_type'=>$mime,'post_status'=>'inherit'),$created,$binding['post_id'],true);
  if(is_wp_error($id)){ $id=0;throw new Exception('WordPress image attachment failed');}
  wp_update_attachment_metadata($id,$metadata);
  $candidate=anka_media_candidate($id,$binding['post_id']);
  if(!$candidate)throw new Exception('Uploaded image could not be reopened');
  $item=anka_media_proof($candidate);
  if(!hash_equals($sha,$item['checksum']) || $item['byte_length']!==$size)throw new Exception('Reopened image changed');
  $committed=true;
  return $binding+array('item'=>$item,'reused'=>false);
 }catch(Throwable $e){return new WP_Error('anka_media_import_failed',$e->getMessage(),array('status'=>409));}
 finally{
  if(!$committed&&$id)wp_delete_attachment($id,true);
  if(!$committed&&$created&&file_exists($created))wp_delete_file($created);
  if($lock!==null)$wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)',$lock));
 }
}

function anka_native_media_validate_block($block,$scope,$post_id) {
 $binding=anka_media_binding($scope);$attrs=$block['attrs']??array();$id=$attrs['id']??null;
 if($binding['post_id']!==$post_id || !is_int($id) || !$id || ($block['blockName']??'')!=='core/image'
 || !preg_match('/^anka-image-sha-([0-9a-f]{64})$/D',$attrs['className']??'',$match))throw new Exception('Exact approved attachment required');
 $candidate=anka_media_candidate($id,$post_id);
 if(!$candidate || !in_array($candidate['mime_type'],array('image/png','image/jpeg'),true)||!hash_equals($match[1],anka_media_proof($candidate)['checksum']))throw new Exception('Attachment changed before save');
 $tags=new WP_HTML_Tag_Processor($block['innerHTML']??'');
 if(!$tags->next_tag() || $tags->get_tag()!=='FIGURE' || !$tags->next_tag() || $tags->get_tag()!=='IMG'
 || $tags->get_attribute('src')!==$candidate['url'] || !is_string($tags->get_attribute('alt')) || $tags->get_attribute('srcset')!==null)throw new Exception('Exact approved local image required');
 foreach($tags->get_attribute_names_with_prefix('') as $name){
  if(!in_array(strtolower($name),array('src','alt','class','width','height','decoding','loading'),true))throw new Exception('Unexpected image attribute');
 }
 if($tags->next_tag())throw new Exception('Unexpected image markup');
 return true;
}

// Reused by draft saving and by the publisher's comparison with the reviewed source draft.
function anka_native_media_validate_video($block,$post_id) {
 $a=$block['attrs']??array();$id=$a['id']??null;
 if(($block['blockName']??'')!=='core/video'||!is_int($id)||$id<1||array_diff(array_keys($a),array('id','className'))||
 !preg_match('/^anka-video-sha-([0-9a-f]{64})-poster-([1-9][0-9]{0,17})-([0-9a-f]{64})$/D',$a['className']??'',$proof))throw new Exception('Exact approved clip and poster required');
 $clip=anka_media_candidate($id,$post_id);$poster=anka_media_candidate((int)$proof[2],$post_id);
 if(!$clip||!$poster||$clip['mime_type']!=='video/mp4'||$poster['mime_type']!=='image/png'||
 !hash_equals($proof[1],anka_media_proof($clip)['checksum'])||!hash_equals($proof[3],anka_media_proof($poster)['checksum']))throw new Exception('Clip or poster changed');
 $tags=new WP_HTML_Tag_Processor($block['innerHTML']??'');
 if(!$tags->next_tag()||$tags->get_tag()!=='FIGURE'||$tags->get_attribute('class')!=='wp-block-video '.$a['className']||
 array_diff($tags->get_attribute_names_with_prefix(''),array('class'))||!$tags->next_tag()||$tags->get_tag()!=='VIDEO'||
 $tags->get_attribute('src')!==$clip['url']||$tags->get_attribute('poster')!==$poster['url']||$tags->get_attribute('controls')===null||
 $tags->get_attribute('preload')!=='metadata'||array_diff($tags->get_attribute_names_with_prefix(''),array('controls','preload','src','poster'))||
 $tags->next_tag())throw new Exception('The reviewed video markup or local media URL changed');
 return true;
}

add_action('rest_api_init',static function(){
 register_rest_route('anka-drafts/v1','/read_media_original',array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>'anka_media_original'));
 register_rest_route('anka-drafts/v1','/read_media',array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>'anka_media_read'));
 register_rest_route('anka-drafts/v1','/import_media',array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>'anka_media_import'));
});
