<?php
if (!defined('ABSPATH')) { exit; }
function anka_figma_attributes($a) {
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
function anka_figma_render($attributes,$content) {
 try{$a=anka_figma_attributes($attributes);}catch(Throwable $e){return '<p>Unsupported Figma layer. Review this block.</p>';}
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
function anka_figma_register_layers(){
 wp_register_script('anka-figma-editor',plugins_url('figma-layers.js',__FILE__),array('wp-blocks','wp-element','wp-block-editor','wp-components'),'2',true);
 register_block_type('anka/figma-layer',array('api_version'=>3,'editor_script'=>'anka-figma-editor','render_callback'=>'anka_figma_render','attributes'=>array(
  'nodeId'=>array('type'=>'string'),'kind'=>array('type'=>'string'),'style'=>array('type'=>'object'),'text'=>array('type'=>'string'),'markerColor'=>array('type'=>'string'),'summary'=>array('type'=>'string'),'open'=>array('type'=>'boolean'),'menu'=>array('type'=>'boolean'),'level'=>array('type'=>'number'),'href'=>array('type'=>'string'))));
}
add_action('init','anka_figma_register_layers');
add_action('wp_enqueue_scripts',static function(){
 if(is_singular('page')&&get_post_status(get_queried_object_id())==='draft'&&current_user_can('read_post',get_queried_object_id()))wp_enqueue_style('anka-figma-layers',plugins_url('figma-layers.css',__FILE__),array(),'1');
});

// Render the verified stored blocks with the same WordPress layer renderer as the page.
function anka_figma_preview_document($blocks,$origin) {
 $root=parse_blocks($blocks)[0]??array();
 if(($root['blockName']??'')!=='core/group'||!in_array('anka-figma-page',explode(' ',$root['attrs']['className']??''),true)) {
  throw new Exception('Save the reviewed Figma design into this draft first.');
 }
 $css=file_get_contents(__DIR__.'/figma-layers.css');
 if(!is_string($css)||strlen($css)>20000) {throw new Exception('Figma presentation unavailable.');}
 $out='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'.
  '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src '.esc_attr($origin).'; media-src '.esc_attr($origin).'; style-src &#39;unsafe-inline&#39;; form-action &#39;none&#39;; base-uri &#39;none&#39;">'.
  '<style>body{margin:0;background:white}a{pointer-events:none}'.$css.'</style></head><body>'.do_blocks($blocks).'</body></html>';
 if(strlen($out)>320000) {throw new Exception('Rendered preview exceeds its display limit.');}
 return $out;
}
