<?php
if (!defined('ABSPATH')) { exit; }
require_once __DIR__.'/design-renderer.php';
require_once __DIR__.'/design-overlay.php';
require_once __DIR__.'/design-renderer/figma-layer.php';
require_once __DIR__.'/design-renderer/figma-site-theme.php';

// Additive compiler: exact saved native content, with no shared-theme writes.
// Called by the original publisher before journal admission and again inside
// its transaction. Original retry, backup, row CAS and recovery stay unchanged.
function anka_design_publication_theme_payload($command) {
 $identity=anka_publication_journal_identity($command);$bundle=$command['bundle']??null;$review=$command['review_snapshot']??null;
 if($identity['kind']!=='publication'||!is_array($bundle)||!is_array($review)||!hash_equals($identity['review_sha256'],anka_publication_digest((object)$review))){throw new Exception('Exact design publication review required.');}
 $keys=array_keys($bundle);sort($keys);
 if($keys!==array('compiler','design_source','pages','payload_sha256','site_version_id','theme')||$bundle['compiler']!=='anka-page-design-publication-v1'){throw new Exception('Exact saved-design compiler required.');}
 $unsigned=$bundle;unset($unsigned['payload_sha256']);
 if(!is_string($bundle['payload_sha256'])||!hash_equals($bundle['payload_sha256'],anka_publication_digest((object)$unsigned))){throw new Exception('Design publication payload changed.');}
 $proof=$bundle['design_source'];$source=$proof['manifest']??null;
 if(!is_array($source)||($source['schema']??null)!=='anka-page-design-publication-v1'||!hash_equals($proof['source_sha256']??'',anka_publication_digest((object)$source))||($proof['renderer_sha256']??null)!==(($source['renderer']??'')==='anka-figma-blocks-v1'?anka_published_figma_checksum():anka_published_design_renderer_checksum())){throw new Exception('Exact source and renderer checksum required.');}
 if(($source['site_id']??null)!==ANKA_PUBLICATION_SITE_ID||($source['origin']??null)!==untrailingslashit(home_url())||($source['target_id']??null)!==($review['target']['target_id']??null)||($source['reply_id']??null)!==$bundle['site_version_id']||$bundle['site_version_id']!==($review['site_version_id']??null)){throw new Exception('Design source target or version differs.');}
 foreach(array('organization_id','project_id') as $key){if(($source['scope'][$key]??null)!==($review['scope'][$key]??null)){throw new Exception('Design publication belongs to another project.');}}
 foreach(array('page_id','work_item_id') as $key){if(!anka_publication_uuid($source['scope'][$key]??null)){throw new Exception('Canonical page card required.');}}
 $theme=$bundle['theme'];$current_theme=anka_publication_theme();$site_theme=!empty($theme['files']);
 if($site_theme) {
  if(($source['renderer']??'')!=='anka-figma-blocks-v1'||empty($source['figma_theme']))throw new Exception('An approved Figma theme is required.');
  $mode=$review['theme_change']['mode']??'';
  if(!in_array($mode,array('replace','retain'),true)||$review['theme_change']['expected_sha256']!==$current_theme||
    ($mode==='retain'&&$current_theme!==$theme['theme_sha256'])||($mode==='replace'&&
     ($review['theme_change']['sitewide_impact_acknowledged']!==true||!preg_match('/^[a-f0-9]{64}$/D',$review['theme_change']['figma_preview_sha256']??'')))) {
   throw new Exception('Review the current theme and all affected pages.');
  }
  $theme=anka_publication_fixed_theme($theme,$review['theme_change']['reviewed_sha256']);
 }elseif(($review['theme_change']['mode']??null)!=='retain'||($review['theme_change']['affected_posts']??null)!==array()||
   !is_array($theme)||count($theme)!==3||($theme['file_hashes']??null)!==array()||($theme['theme_sha256']??null)!==$current_theme||
   ($review['theme_change']['reviewed_sha256']??null)!==$current_theme||($review['theme_change']['expected_sha256']??null)!==$current_theme){
  throw new Exception('Exact unchanged site theme required.');
 }
 if(!is_array($bundle['pages'])||count($bundle['pages'])!==1||!is_array($review['pages']??null)||count($review['pages'])!==1){throw new Exception('One selected design page required.');}
 $page=$bundle['pages'][0];$selected=$review['pages'][0];
 if(($page['meta_description']??null)!==''){throw new Exception('Saved design publication preserves existing SEO metadata.');}
 $qa=$selected['qa']??array();$approval=$selected['release_approval']??array();
 if(($qa['kind']??null)!=='website_design'||!anka_publication_uuid($qa['receipt_id']??null)||($qa['reply_id']??null)!==$source['reply_id']||($qa['page_id']??null)!==$source['scope']['page_id']||($qa['source_sha256']??null)!==$proof['source_sha256']||($qa['current']??null)!==true||($approval['kind']??null)!=='website_design'||!anka_publication_uuid($approval['id']??null)||($approval['qa_receipt_id']??null)!==$qa['receipt_id']||($approval['reply_id']??null)!==$source['reply_id']||($approval['decision']??null)!=='approved'||($approval['current']??null)!==true){throw new Exception('Separate exact saved-design QA and publication approval required.');}
 foreach(array('page_id','page_key','job_id','package_sha256') as $key){if(($page[$key]??null)!==($selected[$key]??null)){throw new Exception('Reviewed page source differs.');}}
 if(($page['page_id']??null)!==$source['scope']['page_id']||($selected['path']??null)!==($source['page']['path']??null)||($page['title']??null)!==($source['page']['title']??null)||(!$site_theme&&($page['post_content']??null)!==($source['page']['post_content']??null))||($page['package_sha256']??null)!==$proof['source_sha256']){throw new Exception('Exact reviewed design content required.');}
 $blocks=$source['page']['post_content'];
 if($site_theme)anka_figma_site_projection($source,$theme,$page['post_content']);
 $max_bytes=($source['renderer']??'')==='anka-figma-blocks-v1'?ANKA_FIGMA_PUBLICATION_BLOCK_BYTES:80000;
 if(!is_string($blocks)||strlen($blocks)>$max_bytes||!hash_equals($source['page']['blocks_sha256']??'',hash('sha256',$blocks))||preg_match('/<(script|iframe|object|embed|form|input|style|link|svg)\b|\son[a-z]+\s*=|javascript\s*:|data\s*:/i',$blocks)||wp_kses_post($blocks)!==$blocks){throw new Exception('Bounded editable native content required.');}
 $nodes=parse_blocks($blocks);$first=$nodes[0]??array();
 if(($first['blockName']??null)!=='core/group'||!in_array('anka-native-page',explode(' ',$first['attrs']['className']??''),true)){throw new Exception('Exact native page root required.');}
 $figma=($source['renderer']??'')==='anka-figma-blocks-v1';
 $allowed=array('core/group','core/heading','core/paragraph','core/image','core/buttons','core/button','core/separator','core/spacer','core/list','core/list-item','core/details');
 if($figma){
  if(!in_array('anka-figma-page',explode(' ',$first['attrs']['className']??''),true)) {throw new Exception('Reviewed Figma root required.');}
  $allowed=array('core/group','core/image','core/video','anka/figma-layer');
  if(($selected['operation']??'')==='replace') {
   if(($selected['post_id']??0)===($source['source_draft']['post_id']??0)) {throw new Exception('The retained source draft cannot be the live destination.');}
   if (anka_overlay_proposal($source,$selected,$command) === null) {
    anka_publication_existing_figma_page($selected['post_id'],$source['source_draft']['post_id']??0);
   }
  }
 }
 $walk=function($nodes)use(&$walk,$allowed,$source){foreach($nodes as $node){if($node['blockName']===null&&trim($node['innerHTML'])===''){continue;}if(!in_array($node['blockName'],$allowed,true)||isset($node['attrs']['metadata']['bindings'])||isset($node['attrs']['ref'])){throw new Exception('Unsupported publication block.');}if($node['blockName']==='anka/figma-layer')anka_published_figma_attributes($node['attrs']);if($node['blockName']==='core/video'){if(!function_exists('anka_native_media_validate_video'))throw new Exception('The current Anka draft receiver is required to verify the media.');anka_native_media_validate_video($node,$source['source_draft']['post_id']??0);}$walk($node['innerBlocks']);}};$walk($nodes);
 $draft_id=$source['source_draft']['post_id']??null;$draft=is_int($draft_id)?get_post($draft_id):null;
 if(!$draft||$draft->post_type!=='page'||$draft->post_status!=='draft'||$draft->post_title!==$page['title']||$draft->post_content!==$blocks){throw new Exception('Reviewed draft source changed before publication.');}
 $version=anka_publication_digest((object)array('title'=>$draft->post_title,'blocks'=>$draft->post_content,'status'=>$draft->post_status,'modified'=>$draft->post_modified_gmt));
 if(($source['source_draft']['version']??null)!==$version){throw new Exception('Reviewed draft source version changed.');}
 return $theme;
}

