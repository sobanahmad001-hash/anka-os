<?php
if (!defined('ABSPATH')) {exit;}

// Matches the bounded private Figma draft. Native and arbitrary payloads keep their own limits.
const ANKA_FIGMA_PUBLICATION_BLOCK_BYTES=300000;

function anka_figma_site_group($class,$inner) {
 return '<!-- wp:group '.wp_json_encode(array('className'=>$class)).' --><div class="wp-block-group '.$class.'">'.$inner.'</div><!-- /wp:group -->';
}
function anka_figma_site_projection($source,$theme,$body) {
 $blocks=$source['page']['post_content'];$settings=$source['figma_theme'];$shell=$settings['shell']??null;
 if(!is_string($blocks)||strlen($blocks)>ANKA_FIGMA_PUBLICATION_BLOCK_BYTES||!is_array($shell)||!is_string($body))throw new Exception('Bounded saved Figma source required.');
 $ids=array();
 foreach(array('desktop','mobile') as $mode)foreach(array('header','footer') as $region){
  $id=$shell[$mode][$region]??'';
  if(!is_string($id)||strlen($id)>512||isset($ids[$id])||!preg_match('/^(?:[0-9]+:[0-9]+|I[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)+)$/D',$id))throw new Exception('Four unique reviewed header/footer layers required.');
  $ids[$id]=true;
 }
 preg_match_all('~<!-- (/?)wp:anka/figma-layer(?: (\{[^\n]*?\}))? -->~',$blocks,$matches,PREG_SET_ORDER|PREG_OFFSET_CAPTURE);
 $stack=array();$cuts=array();$parts=array();
 foreach($matches as $m){
  if($m[1][0]===''){
   $attrs=json_decode($m[2][0],true,64,JSON_THROW_ON_ERROR);
   $stack[]=array($attrs['nodeId']??'', $m[0][1]);continue;
  }
  if(!$stack)throw new Exception('Unbalanced Figma section.');
  list($id,$start)=array_pop($stack);if(!isset($ids[$id]))continue;
  if(isset($parts[$id]))throw new Exception('Duplicate shared section.');
  $end=$m[0][1]+strlen($m[0][0]);$fragment=substr($blocks,$start,$end-$start);$i=0;
  $parts[$id]=preg_replace_callback('/"nodeId":"(?:[0-9]+:[0-9]+|I[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)+)"/',static function()use(&$i){return '"nodeId":"0:'.(++$i).'"';},$fragment);
  $cuts[$start]=$end;
 }
 if($stack||count($parts)!==4)throw new Exception('Shared sections changed.');
 foreach(array('header','footer') as $region){
  $inner='';
  foreach(array('desktop','mobile') as $mode)$inner.=anka_figma_site_group('anka-figma-'.$mode,$parts[$shell[$mode][$region]]);
  if(($theme['files']['parts/'.$region.'.html']??'')!==anka_figma_site_group('anka-project-shell anka-figma-page',$inner))throw new Exception('Compiled shared section differs from source.');
 }
 krsort($cuts,SORT_NUMERIC);
 foreach($cuts as $start=>$end)$blocks=substr_replace($blocks,'',$start,$end-$start);
 $root='~^(<!-- wp:group \{"className":"anka-native-page anka-figma-page)("\} -->\s*<div class="wp-block-group anka-native-page anka-figma-page)(">)~';
 $marked=preg_replace($root,'$1 anka-figma-site-body$2 anka-figma-site-body$3',$blocks,1,$found);
 if($found!==1||$body!==$marked)
  throw new Exception('Compiled page body differs from approved copy and blocks.');
 if(hash('sha256',$theme['files']['style.css'])!=='095683c80fa67e1e965937f3ea73aced15c55c364a7cd9d94f3843e04cd9fe4d')
  throw new Exception('Unknown responsive theme stylesheet.');
 if(!preg_match('/^#[0-9a-f]{6}$/iD',$settings['background']??'')||!preg_match('/^#[0-9a-f]{6}$/iD',$settings['ink']??'')||
  !preg_match('/^[a-z\d ,_-]{1,80}$/iD',$settings['font']??''))throw new Exception('Invalid theme style.');
 $theme_json=array('version'=>3,'settings'=>array('appearanceTools'=>true,'color'=>array('palette'=>array(
  array('slug'=>'background','name'=>'Background','color'=>$settings['background']),array('slug'=>'text','name'=>'Text','color'=>$settings['ink'])))),
  'styles'=>array('color'=>array('background'=>$settings['background'],'text'=>$settings['ink']),'typography'=>array('fontFamily'=>$settings['font'])),
  'templateParts'=>array(array('name'=>'header','area'=>'header','title'=>'Site header'),array('name'=>'footer','area'=>'footer','title'=>'Site footer')));
 if(anka_publication_digest($theme_json)!==anka_publication_digest(json_decode($theme['files']['theme.json'],true,64,JSON_THROW_ON_ERROR)))throw new Exception('Theme settings differ from reviewed styles.');
}

// Custom block themes supply their own header, main and footer through the WP hierarchy.
// Keep the standalone design template available for page-only releases on existing themes.
add_filter('template_include',static function($template){
 if(is_singular('page')&&anka_published_design_visible(get_queried_object())&&strpos(get_queried_object()->post_content,'anka-figma-site-body')!==false)
  $GLOBALS['anka_figma_selected_theme_template']=$template;
 return $template;
},1);
add_filter('template_include',static function($template){return $GLOBALS['anka_figma_selected_theme_template']??$template;},PHP_INT_MAX);

function anka_figma_site_preview($request) {
 try {
  if(strlen($request->get_body())>1000000)throw new Exception('Bounded preview required.');
  $data=$request->get_json_params();$source=$data['manifest']??array();$theme=$data['theme']??array();$body=$data['body']??null;
  if(($source['site_id']??null)!==ANKA_PUBLICATION_SITE_ID||($source['origin']??null)!==untrailingslashit(home_url())||
   ($source['renderer']??'')!=='anka-figma-blocks-v1'||!anka_publication_uuid($source['reply_id']??null))throw new Exception('Invalid site source.');
  $draft=get_post($source['source_draft']['post_id']??0);
  if(!$draft||$draft->post_type!=='page'||$draft->post_status!=='draft'||$draft->post_content!==($source['page']['post_content']??null)||
   $draft->post_title!==$source['page']['title']||$source['source_draft']['version']!==anka_publication_digest((object)array('title'=>$draft->post_title,'blocks'=>$draft->post_content,'status'=>'draft','modified'=>$draft->post_modified_gmt)))
   throw new Exception('Reopen the verified local WordPress draft.');
  anka_publication_fixed_theme($theme,$theme['theme_sha256']??'');anka_figma_site_projection($source,$theme,$body);
  $safe=function($nodes)use(&$safe){foreach($nodes as $n){
   if($n['blockName']===null&&trim($n['innerHTML'])==='')continue;
   if(!in_array($n['blockName'],array('core/group','core/image','core/video','anka/figma-layer'),true)||isset($n['attrs']['metadata']['bindings']))throw new Exception('Unsupported shared layout block.');
   if($n['blockName']==='anka/figma-layer')anka_published_figma_attributes($n['attrs']);
   $safe($n['innerBlocks']);
  }};
  $safe(parse_blocks($draft->post_content));
  $style=$source['figma_theme'];
  $global='body{background:'.$style['background'].';color:'.$style['ink'].';font-family:'.$style['font'].'}';
  $origin=esc_attr($source['origin']);
  $html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src '.$origin.'; media-src '.$origin.'; style-src &#39;unsafe-inline&#39;; form-action &#39;none&#39;; base-uri &#39;none&#39;"><style>'.$theme['files']['style.css'].$global.'a{pointer-events:none}</style></head><body>'.
   '<header>'.do_blocks($theme['files']['parts/header.html']).'</header><main>'.do_blocks($body).'</main><footer>'.do_blocks($theme['files']['parts/footer.html']).'</footer></body></html>';
  if(strlen($html)>360000)throw new Exception('Theme preview exceeds its size limit.');
  $response=new WP_REST_Response(array('html'=>$html,'theme_sha256'=>$theme['theme_sha256'],'version'=>$source['source_draft']['version'],'site_id'=>ANKA_PUBLICATION_SITE_ID));$response->header('Cache-Control','private, no-store');return $response;
 }catch(Throwable $e){
  $known=array('Bounded preview required.','Invalid site source.','Reopen the verified local WordPress draft.','Bounded saved Figma source required.','Four unique reviewed header/footer layers required.','Unbalanced Figma section.','Duplicate shared section.','Shared sections changed.','Compiled shared section differs from source.','Compiled page body differs from approved copy and blocks.','Unknown responsive theme stylesheet.','Invalid theme style.','Theme settings differ from reviewed styles.','Unsupported shared layout block.','Theme preview exceeds its size limit.','Exact compiled theme manifest required.','Reviewed six-file theme checksum differs.','Unsafe or changed fixed theme file.','Only the fixed reviewed PHP runtime and post-content template are supported.','A supported compiled block theme is required.');
  $message=in_array($e->getMessage(),$known,true)?$e->getMessage():'Reopen the saved page and review the exact shared sections.';
  return new WP_Error('anka_theme_preview',$message,array('status'=>409));
 }
}
add_action('rest_api_init',static function(){
 register_rest_route('anka-publish/v1','/figma-theme-preview',array('methods'=>'POST','permission_callback'=>'anka_publication_permission','callback'=>'anka_figma_site_preview'));
});
