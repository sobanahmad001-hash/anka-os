<?php
/**
 * Plugin Name: Anka Figma Review
 * Description: Responsive draft rendering and six-width publication checks for the Anka WordPress connector.
 * Version: 1.1.1
 * Requires PHP: 8.0
 */
namespace Anka\FigmaReview;
defined('ABSPATH') || exit;

function profile(){
 static $data=null;
 if($data===null){
  $path=__DIR__.'/profile.json';
  $data=is_file($path)?(json_decode(file_get_contents($path),true)?:array()):array();
 }
 return $data;
}
function signature($post){
 return hash('sha256',implode('|',array($post->ID,$post->post_modified_gmt,$post->post_title,$post->post_content,
  hash_file('sha256',__FILE__),hash_file('sha256',__DIR__.'/flow.css'),hash_file('sha256',__DIR__.'/review.js'),
  wp_json_encode(profile()))));
}
function candidate($id){
 $post=get_post($id);
 return $id&&$post&&$post->post_type==='page'&&$post->post_status==='draft'&&str_contains($post->post_content,'anka-figma-page')?$post:null;
}
function index_layers($block,&$map){
 if(($block['blockName']??'')==='anka/figma-layer')$map[$block['attrs']['nodeId']]=$block;
 foreach($block['innerBlocks']??array() as $child)index_layers($child,$map);
}
// Optional migration plan. Only the draft may preview replacement images.
// Copy, links and menus are read from the current typed WordPress blocks.
function compose($node,$map){
 $id=$node['id'];$block=$map[$id]??null;
 if(!$block&&empty($node['generated']))throw new \Exception('Stale layout');
 $a=$block['attrs']??array('kind'=>'group','nodeId'=>$id);
 $a['style']=$node['style'];
 if(isset($node['level'])){$a['level']=$node['level'];$a['kind']='heading';}
 $body='';
 if(in_array($a['kind'],array('image','paint'),true)){
  $img=profile()['images'][$id]??null;
  if($img){
   $src=plugins_url(basename($img['file']),__FILE__);
   $body='<figure><img decoding="async" width="'.(int)$img['width'].'" height="'.(int)$img['height'].'" src="'.esc_url($src).'" alt="'.esc_attr($img['alt']).'"></figure>';
  }else foreach($block['innerBlocks'] as $inner)$body.=render_block($inner);
 }else foreach($node['children']??array() as $child)$body.=compose($child,$map);
 return anka_figma_render($a,$body);
}
function profile_matches($id){
 return $id&&$id===(int)(profile()['draft']??0)&&candidate($id)&&!str_contains((string)get_post_field('post_content',$id,'raw'),'"margin":"0 auto"')&&current_user_can('edit_post',$id);
}
add_filter('render_block_core/group',static function($html,$block){
 if(!in_array('anka-figma-page',explode(' ',$block['attrs']['className']??''),true))return $html;
 $id=(int)get_queried_object_id();
 if(profile_matches($id)&&function_exists('anka_figma_render')){
  $map=array();index_layers($block,$map);
  $plan=profile()['frames'];
  if(isset($map[$plan['desktop']['id']],$map[$plan['mobile']['id']])){
   try{
    $out='';
    foreach(array('desktop','mobile') as $mode)$out.='<div class="anka-figma-'.$mode.'">'.compose($plan[$mode],$map).'</div>';
    $html='<div class="anka-figma-page anka-flow" data-migration="preview">'.$out.'</div>';
   }catch(\Throwable $e){return '<p>Refresh the draft layout before review.</p>';}
  }
 }
 // The signed preview endpoint uses do_blocks without wp_head.
 if(str_contains($html,'margin:0 auto;')||str_contains($html,'data-migration="preview"')){
  $html='<style>'.file_get_contents(__DIR__.'/flow.css').'</style>'.$html;
 }
 return $html;
},20,2);

add_action('wp_enqueue_scripts',static function(){
 $id=(int)get_queried_object_id();
 if(!is_singular('page'))return;
 $content=(string)get_post_field('post_content',$id,'raw');
 if(!str_contains($content,'anka-figma-page')||(!profile_matches($id)&&!str_contains($content,'"margin":"0 auto"')))return;
 foreach(profile()['fonts']??array() as $key=>$url){
  if(wp_parse_url($url,PHP_URL_HOST)==='fonts.googleapis.com'&&str_starts_with($url,'https://'))
   wp_enqueue_style('anka-font-'.sanitize_key($key),$url,array(),null);
 }
});
add_action('admin_menu',static function(){
 add_management_page('Anka Figma review','Anka Figma review','edit_pages','anka-flow',__NAMESPACE__.'\\review');
});
function review(){
 echo '<div class="wrap"><h1>Anka Figma review</h1><p>Review saved drafts before release. Each change requires a new run.</p>';
 $selected=absint($_GET['draft']??0);
 foreach(get_posts(array('post_type'=>'page','post_status'=>'draft','s'=>'anka-figma-page','numberposts'=>100)) as $page){
  if(!current_user_can('edit_post',$page->ID))continue;
  echo '<p><a class="button" href="'.esc_url(add_query_arg(array('page'=>'anka-flow','draft'=>$page->ID),admin_url('tools.php'))).'">'.esc_html($page->post_title).' · '.(int)$page->ID.'</a></p>';
 }
 $post=candidate($selected);
 if($post&&current_user_can('edit_post',$selected)){
  $legacy=profile_matches($selected);
  if($legacy)echo '<p>Recovery preview. Save a new full-resolution version in Anka before publishing. The signed source is unchanged.</p>';
  $config=array('url'=>get_preview_post_link($post),'draft'=>$selected,'token'=>wp_create_nonce('anka-flow-'.signature($post)),
    'reference'=>$legacy?profile()['reference']:null,'legacy'=>$legacy);
  wp_enqueue_script('anka-review',plugins_url('review.js',__FILE__),array(),filemtime(__DIR__.'/review.js'),true);
  wp_localize_script('anka-review','ankaReview',$config);
  echo '<button class="button button-primary" id="anka-run">Check six widths</button><div role="status" id="anka-results"></div><div id="anka-preview" style="overflow:auto"></div>';
 }
 echo '</div>';
}
add_action('wp_ajax_anka_flow_review',static function(){
 $id=absint($_POST['draft']??0);$post=candidate($id);
 if(!$post||!current_user_can('edit_post',$id))wp_send_json_error(null,403);
 $signature=signature($post);
 check_ajax_referer('anka-flow-'.$signature,'token');
 $report=json_decode(wp_unslash($_POST['report']??''),true);
 if(!is_array($report)||array_column($report,'width')!==array(1920,1440,1024,768,390,360))wp_send_json_error(null,400);
 $passed=!profile_matches($id);
 foreach($report as $row)if(($row['errors']??null)!==array()||!is_int($row['images']??null)||($row['headings']??0)!==1)$passed=false;
 update_post_meta($id,'_anka_flow_review',array('signature'=>$signature,'time'=>time(),'passed'=>$passed,'reviewer'=>get_current_user_id()));
 wp_send_json_success(array('passed'=>$passed));
});

// Only gate new Figma publications. Preserve receipt lookup, rollback and unrelated routes.
add_filter('rest_request_before_callbacks',static function($result,$handler,$request){
 if($result!==null||strtolower(rtrim($request->get_route(),'/'))!=='/anka-publish/v1/publish'||strlen($request->get_body())>6291456)return $result;
 $command=json_decode($request->get_body(),true);
 $source=$command['bundle']['design_source']['manifest']??array();
 if(($source['renderer']??'')!=='anka-figma-blocks-v1')return $result;
 $rid=$command['request_id']??'';
 if(is_string($rid)&&preg_match('/^[a-f0-9-]{36}$/iD',$rid)&&get_option('anka_publication_request_'.$rid))return $result;
 $id=absint($source['source_draft']['post_id']??0);$post=candidate($id);
 $receipt=get_post_meta($id,'_anka_flow_review',true);
 if(!$post||empty($receipt['passed'])||($receipt['time']??0)<time()-86400||($receipt['signature']??'')!==signature($post))
  return new \WP_Error('anka_review_required','Run Tools → Anka Figma review on this exact draft and resolve all failures before release.',array('status'=>409));
 return $result;
},10,3);

// Derive a content-addressed WebP beside new PNG originals. Keep the signed
// attachment, original metadata, and serialized block data untouched.
function derivative($id){
 if(get_post_mime_type($id)!=='image/png')return null;
 $file=get_attached_file($id);
 if(!$file||!preg_match('/^anka-[0-9a-f]{24}(-[0-9]+)?\.png$/D',basename($file)))return null;
 return substr($file,0,-4).'-flow.webp';
}
add_filter('wp_update_attachment_metadata',static function($data,$id){
 $dest=derivative($id);
 if(!$dest||is_file($dest)||empty($data['width'])||$data['width']<160||$data['width']*($data['height']??0)>6000000)return $data;
 try{
  $editor=wp_get_image_editor(get_attached_file($id));
  if(!is_wp_error($editor)&&$editor->supports_mime_type('image/webp')){
   $editor->set_quality(90);
   $editor->save($dest,'image/webp');
  }
 }catch(\Throwable $e){/* Keep serving the original. */}
 return $data;
},10,2);
add_action('delete_attachment',static function($id){
 $file=derivative($id);
 if($file&&is_file($file))wp_delete_file($file);
});
add_filter('render_block_core/image',static function($html,$block){
 if(!str_contains($block['attrs']['className']??'','anka-image-sha-'))return $html;
 $id=absint($block['attrs']['id']??0);
 if(!$id)return $html;
 $dest=derivative($id);
 if(!$dest||!is_file($dest)||filesize($dest)>=filesize(get_attached_file($id)))return $html;
 $original=wp_get_attachment_url($id);
 if(!$original||!str_ends_with($original,'.png'))return $html;
 $img=new \WP_HTML_Tag_Processor($html);
 if(!$img->next_tag('img')||$img->get_attribute('src')!==$original)return $html;
 $img->set_attribute('src',substr($original,0,-4).'-flow.webp');
 $img->remove_attribute('srcset');
 return $img->get_updated_html();
},20,2);
