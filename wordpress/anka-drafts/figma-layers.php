<?php
if (!defined('ABSPATH')) { exit; }
function anka_figma_attributes($a) {
 $allowed=array('nodeId','kind','style','text','level','href');
 if(!array_key_exists('style',$a))$a['style']=array();
 if(array_diff(array_keys($a),$allowed)||!preg_match('/^[0-9]+:[0-9]+$/D',$a['nodeId']??'')||!in_array($a['kind']??'',array('group','paragraph','heading','image'),true))throw new Exception('Typed Figma layer required');
 $keys=array('boxSizing','minWidth','maxWidth','backgroundColor','color','opacity','borderRadius','borderStyle','borderColor','borderWidth','fontSize','fontWeight','fontFamily','lineHeight','letterSpacing','textAlign','whiteSpace','margin','width','height','display','flexDirection','gap','flexWrap','alignItems','justifyContent','padding','minHeight','flexGrow');
 if(!is_array($a['style']??null)||array_diff(array_keys($a['style']),$keys))throw new Exception('Unsupported Figma style');
 foreach($a['style'] as $value)if(!is_scalar($value)||!preg_match('/^[\w #.,%+-]{0,120}$/D',(string)$value))throw new Exception('Unsafe Figma style');
 if(isset($a['text'])&&(!is_string($a['text'])||strlen($a['text'])>64000))throw new Exception('Bounded Figma text required');
 if($a['kind']==='heading'&&(!is_int($a['level']??null)||$a['level']<1||$a['level']>6))throw new Exception('Heading level required');
 if(isset($a['href'])&&!preg_match('~^(https://[^\s<>"\x27\\\\]+|/(?!/)[^\s<>"\x27\\\\]*|\#[a-zA-Z][\w-]*)$~D',$a['href']))throw new Exception('Safe Figma link required');
 return $a;
}
function anka_figma_render($attributes,$content) {
 try{$a=anka_figma_attributes($attributes);}catch(Throwable $e){return '<p>Unsupported Figma layer. Review this block.</p>';}
 $style='';foreach($a['style'] as $key=>$value){$key=preg_replace_callback('/[A-Z]/',static function($m){return '-'.strtolower($m[0]);},$key);$style.=$key.':'.$value.';';}
 $kind=$a['kind'];$tag=$kind==='heading'?'h'.$a['level']:($kind==='paragraph'?'p':'div');
 if(in_array($kind,array('heading','paragraph'),true)){$content=esc_html(html_entity_decode($a['text']??'',ENT_QUOTES|ENT_HTML5,'UTF-8'));if(isset($a['href']))$content='<a href="'.esc_url($a['href']).'">'.$content.'</a>';}
 return '<'.$tag.' data-figma-node="'.esc_attr($a['nodeId']).'" style="'.esc_attr($style).'">'.$content.'</'.$tag.'>';
}
function anka_figma_register_layers(){
 wp_register_script('anka-figma-editor',plugins_url('figma-layers.js',__FILE__),array('wp-blocks','wp-element','wp-block-editor','wp-components'),'1',true);
 register_block_type('anka/figma-layer',array('api_version'=>3,'editor_script'=>'anka-figma-editor','render_callback'=>'anka_figma_render','attributes'=>array(
  'nodeId'=>array('type'=>'string'),'kind'=>array('type'=>'string'),'style'=>array('type'=>'object'),'text'=>array('type'=>'string'),'level'=>array('type'=>'number'),'href'=>array('type'=>'string'))));
}
add_action('init','anka_figma_register_layers');
add_action('wp_enqueue_scripts',static function(){
 if(is_singular('page')&&get_post_status(get_queried_object_id())==='draft'&&current_user_can('read_post',get_queried_object_id()))wp_enqueue_style('anka-figma-layers',plugins_url('figma-layers.css',__FILE__),array(),'1');
});
