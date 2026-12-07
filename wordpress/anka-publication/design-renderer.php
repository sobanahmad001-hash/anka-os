<?php
if (!defined('ABSPATH')) { exit; }

// Published rendering is limited to a managed publication page. Installing this
// adapter does not publish a draft or change any site's front-page settings.
function anka_published_design_visible($post) {
 if (!$post || $post->post_type!=='page' || $post->post_status!=='publish') { return false; }
 $managed=get_post_meta($post->ID,'_anka_publication_page_id',true);
 if (!anka_publication_uuid($managed)) { return false; }
 $blocks=parse_blocks($post->post_content);$first=$blocks[0]??array();
 return ($first['blockName']??null)==='core/group' && in_array('anka-native-page',explode(' ',$first['attrs']['className']??''),true);
}

function anka_published_design_renderer_checksum() {
 $files=array('design-renderer.php','design-renderer/native-preview.php','design-renderer/native-preview.css','design-renderer/native-page-template.php','design-renderer/fonts/libre-baskerville.ttf','design-renderer/fonts/dm-sans.ttf');
 $hashes=array();foreach($files as $file){$path=__DIR__.'/'.$file;if(!is_file($path)||is_link($path)){throw new Exception('Exact reviewed native renderer package unavailable.');}$hashes[$file]=hash_file('sha256',$path);}
 return anka_publication_digest((object)$hashes);
}

function anka_published_design_capability() {
 return array('protocol'=>'anka-page-design-publication-v1','renderer_sha256'=>anka_published_design_renderer_checksum(),'retain_theme'=>true);
}

require_once __DIR__.'/design-renderer/native-preview.php';

