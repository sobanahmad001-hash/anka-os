<?php
if (!defined('ABSPATH')) { exit; }
function anka_published_figma_attributes($a) {
 $allowed=array('nodeId','kind','style','text','level','href');
 if(($a['kind']??null)==='disclosure'){
  $allowed=array('nodeId','kind','style','summary','open','menu','markerColor');
  if(isset($a['markerColor'])&&(!is_string($a['markerColor'])||!preg_match('/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/iD',$a['markerColor'])))throw new Exception('Invalid FAQ marker colour');
  if(isset($a['menu'])&&!is_bool($a['menu']))throw new Exception('Expected a navigation menu flag');
  $summary=$a['summary']??null;
  if(!is_string($summary)||strlen($summary)>6400||trim($summary)===''||!is_bool($a['open']??null))throw new Exception('FAQ question and initial state required');
 }
 if(!array_key_exists('style',$a))$a['style']=array();
 $id=$a['nodeId']??null;
 if(array_diff(array_keys($a),$allowed)||!is_string($id)||strlen($id)>512||!preg_match('/^(?:[0-9]+:[0-9]+|I[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)+)$/D',$id)||!in_array($a['kind']??'',array('group','paragraph','heading','image','paint','disclosure'),true))throw new Exception('Typed Figma layer required');
 $keys=array('backdropFilter','boxSizing','minWidth','maxWidth','backgroundColor','color','opacity','borderRadius','borderStyle','borderColor','borderWidth','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing','textAlign','whiteSpace','margin','width','height','display','flexDirection','gap','flexWrap','alignItems','justifyContent','padding','minHeight','flexGrow');
 $keys=array_merge($keys,array('position','left','top','overflow'));
 if(!is_array($a['style']??null)||array_diff(array_keys($a['style']),$keys))throw new Exception('Unsupported Figma style');
 $style=$a['style'];
 if((isset($style['position'])&&!in_array($style['position'],array('relative','absolute'),true))
    ||(isset($style['overflow'])&&!in_array($style['overflow'],array('hidden','visible'),true)))throw new Exception('Unsupported Figma positioning');
 foreach(array('left','top') as $key){
  if(isset($style[$key])&&(!is_string($style[$key])||!preg_match('/^-?[0-9]{1,5}(?:\.[0-9]{1,8})?px$/D',$style[$key])
      ||abs((float)$style[$key])>32768))throw new Exception('Bounded Figma pixel offset required');
 }
 foreach($a['style'] as $key=>$value){
  if($key==='backdropFilter'){
   if(!is_string($value)||!preg_match('/^blur\(([0-9]{1,3}(?:\.[0-9]{1,2})?)px\)$/D',$value,$m)||(float)$m[1]>128)throw new Exception('Bounded background blur required');
  }elseif(!is_scalar($value)||!preg_match('/^[\w #.,%+-]{0,120}$/D',(string)$value))throw new Exception('Unsafe Figma style');
 }
 if(isset($a['text'])&&(!is_string($a['text'])||strlen($a['text'])>64000))throw new Exception('Bounded Figma text required');
 if($a['kind']==='heading'&&(!is_int($a['level']??null)||$a['level']<1||$a['level']>6))throw new Exception('Heading level required');
 if(isset($a['href'])&&!preg_match('~^(https://[^\s<>"\x27\\\\]+|/(?!/)[^\s<>"\x27\\\\]*|\#[a-zA-Z][\w-]*)$~D',$a['href']))throw new Exception('Safe Figma link required');
 return $a;
}
function anka_published_figma_render($attributes,$content) {
 try{$a=anka_published_figma_attributes($attributes);}catch(Throwable $e){return '<p>Unsupported Figma layer. Review this block.</p>';}
 $style='';foreach($a['style'] as $key=>$value){$key=preg_replace_callback('/[A-Z]/',static function($m){return '-'.strtolower($m[0]);},$key);$style.=$key.':'.$value.';';}
 $kind=$a['kind'];$tag=$kind==='heading'?'h'.$a['level']:($kind==='paragraph'?'p':'div');
 $anchor='anka-layer-'.str_replace(array(':',';'),'-',$a['nodeId']);
 if($kind==='paint')return '<div data-figma-paint aria-hidden="true">'.$content.'</div>';
 if($kind==='disclosure'){
  $summary=esc_html(html_entity_decode($a['summary'],ENT_QUOTES|ENT_HTML5,'UTF-8'));
  if(!empty($a['menu'])){
   $menu='menu-'.$anchor;
   return '<div id="'.esc_attr($anchor).'" style="'.esc_attr($style).'"><button type="button" aria-haspopup="true" style="width:100%;height:100%;padding:0;font:inherit;color:inherit;background:transparent;border:0;cursor:pointer" popovertarget="'.esc_attr($menu).'">'.$summary.'</button><nav popover id="'.esc_attr($menu).'" aria-label="'.esc_attr(wp_strip_all_tags($summary)).'">'.$content.'<button type="button" popovertarget="'.esc_attr($menu).'" popovertargetaction="hide">Close menu</button></nav></div>';
  }
  $formatted=isset($a['markerColor']);
  if($formatted)$summary='<span>'.$summary.'</span><span data-faq-marker aria-hidden="true" style="color:'.esc_attr($a['markerColor']).'"></span>';
  $summaryTag=$formatted?'<summary style="min-height:'.esc_attr($a['style']['minHeight']??'44px').'">':'<summary>';
  return '<details'.($formatted?' data-figma-faq':'').' id="'.esc_attr($anchor).'" data-figma-node="'.esc_attr($a['nodeId']).'" style="'.esc_attr($style).'"'.($a['open']?' open':'').'>'.$summaryTag.$summary.'</summary>'.$content.'</details>';
 }
 if(in_array($kind,array('heading','paragraph'),true)){$content=esc_html(html_entity_decode($a['text']??'',ENT_QUOTES|ENT_HTML5,'UTF-8'));if(isset($a['href']))$content='<a href="'.esc_url($a['href']).'">'.$content.'</a>';}
 return '<'.$tag.' id="'.esc_attr($anchor).'" data-figma-node="'.esc_attr($a['nodeId']).'" style="'.esc_attr($style).'">'.$content.'</'.$tag.'>';
}

// Keep previously published pages renderable when the draft editor is disabled.
add_action('init',static function() {
 $registry=WP_Block_Type_Registry::get_instance();
 if(!$registry->is_registered('anka/figma-layer')) {
  register_block_type('anka/figma-layer',array('api_version'=>3,'render_callback'=>'anka_published_figma_render',
   'attributes'=>array('nodeId'=>array('type'=>'string'),'kind'=>array('type'=>'string'),'style'=>array('type'=>'object'),
   'text'=>array('type'=>'string'),'markerColor'=>array('type'=>'string'),'summary'=>array('type'=>'string'),'open'=>array('type'=>'boolean'),'menu'=>array('type'=>'boolean'),'level'=>array('type'=>'number'),'href'=>array('type'=>'string'))));
 }
},90);
function anka_publication_existing_figma_page($post_id,$source_draft=0){
 $page=get_post($post_id);
 if(!$page||$page->post_type!=='page') {throw new Exception('Choose the exact existing page.');}
 $existing=$page->post_content;
 $verified_video=function($nodes) use (&$verified_video,&$existing,$source_draft){
  foreach($nodes as $node){
   if($node['blockName']==='core/video'){
    if(!$source_draft||!function_exists('anka_native_media_validate_video'))throw new Exception('Preserve the existing video before replacing this page.');
    anka_native_media_validate_video($node,$source_draft);
    $existing=str_replace(serialize_block($node),'',$existing);
   }else{$verified_video($node['innerBlocks']);}
  }
 };
 $verified_video(parse_blocks($existing));
 if(get_post_meta($page->ID,'_elementor_edit_mode',true)||get_post_meta($page->ID,'_elementor_data',true)||
   get_post_meta($page->ID,'_wp_page_template',true)&&get_post_meta($page->ID,'_wp_page_template',true)!=='default'||
   preg_match('/<(form|input|script|iframe|video|audio|select)\b|\[[a-zA-Z][a-zA-Z0-9_-]*(?:\s|\/?\])/i',$existing)) {
  throw new Exception('This page contains a form, interactive content or a custom template. Preserve it before replacing the layout.');
 }
 $walk=function($nodes) use (&$walk) {
  foreach($nodes as $node){
   $name=$node['blockName'];
   if($name===null||$name==='core/video'){continue;}
   if($name==='anka/figma-layer'){$walk($node['innerBlocks']);continue;}
   $known=array('core/group','core/columns','core/column','core/heading','core/paragraph','core/image','core/buttons','core/button','core/separator','core/spacer','core/list','core/list-item','core/details','core/quote','core/media-text','core/cover','core/table','core/gallery');
   if(!in_array($name,$known,true)) {throw new Exception('The destination uses a functional or custom block. Preserve that content before publication.');}
   $walk($node['innerBlocks']);
  }
 };
 $walk(parse_blocks($page->post_content));
}

add_action('wp_enqueue_scripts',static function() {
 if(!is_singular('page'))return;
 $page=get_queried_object();
 if(anka_published_design_visible($page)&&strpos($page->post_content,'anka-figma-page')!==false) {
  wp_enqueue_style('anka-published-figma',plugins_url('figma-layers.css',__FILE__),array(),'1');
 }
});


function anka_published_figma_checksum() {
 $hashes=array();
 foreach(array('figma-layer.php','figma-layers.css','figma-site-theme.php') as $file) {
  $hashes[$file]=hash_file('sha256',__DIR__.'/'.$file);
 }
 $hashes['page_template']=hash_file('sha256',__DIR__.'/native-page-template.php');
 return anka_publication_digest((object)$hashes);
}
