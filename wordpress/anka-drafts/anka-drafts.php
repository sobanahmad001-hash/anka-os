<?php
/**
 * Plugin Name: Anka Editable Staging Drafts (candidate)
 * Description: Explicitly scoped native-block drafts. No publication or theme changes.
 * Version: 0.3.0
 */
if (!defined('ABSPATH')) { exit; }
require_once __DIR__.'/native-preview.php';
require_once __DIR__.'/native-media.php';
require_once __DIR__.'/figma-layers.php';
require_once __DIR__.'/paired-draft.php';

// Deployment must supply ANKA_DRAFT_SCOPE as [organization_id, project_id, site_id]
// and ANKA_DRAFT_ADOPTIONS as [canonical-card-key => existing draft page ID].
// Dedicated WP application-password user needs only read + anka_edit_staging_drafts.
// No role/capability or adoption is provisioned automatically by this plugin.
function anka_draft_uuid($v) { return is_string($v) && preg_match('/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $v); }
function anka_draft_canonical($v) {
 if (is_array($v)) { if (!array_is_list($v)) { ksort($v, SORT_STRING); } foreach ($v as $k=>$x) { $v[$k]=anka_draft_canonical($x); } }
 return $v;
}
function anka_draft_hash($v) { return hash('sha256', json_encode(anka_draft_canonical($v), JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_LINE_TERMINATORS|JSON_THROW_ON_ERROR)); }
function anka_draft_permission() {
 if (anka_private_draft_context()) { return true; }
 $isolated=wp_get_environment_type()==='staging';
 // A live host can opt into draft-only authoring on an explicit card allowlist.
 // Never change the site's environment or grant publication capabilities.
 if (!$isolated && defined('ANKA_DRAFT_ONLY_ORIGIN') && defined('ANKA_DRAFT_ALLOWED_CARDS')) {
  $isolated=ANKA_DRAFT_ONLY_ORIGIN===untrailingslashit(home_url())
   && preg_match('~^https://[a-z0-9.-]+$~D',ANKA_DRAFT_ONLY_ORIGIN)
   && is_array(ANKA_DRAFT_ALLOWED_CARDS) && count(ANKA_DRAFT_ALLOWED_CARDS)>0;
 }
 if (!$isolated || !defined('ANKA_DRAFT_SCOPE') || !defined('ANKA_DRAFT_ADOPTIONS') || !current_user_can('anka_edit_staging_drafts')) { return new WP_Error('denied','Explicit draft grant required',array('status'=>403)); }
 // This endpoint uses WP application-password authentication, never an unverified bearer.
 if (!rest_get_authenticated_app_password()) { return new WP_Error('denied','Dedicated application password required',array('status'=>403)); }
 return true;
}
function anka_draft_scope($s) {
 $keys=is_array($s)?array_keys($s):array();sort($keys);
 if ($keys!==array('card_id','card_kind','organization_id','project_id') || !in_array($s['card_kind'],array('project_task','engagement_work_item'),true)) { throw new Exception('Exact card scope required'); }
 foreach (array('organization_id','project_id','card_id') as $k) { if (!anka_draft_uuid($s[$k])) { throw new Exception('UUID scope required'); } }
 $paired=anka_private_draft_context();
 if ($paired) {
  if ($paired['scope']!=$s) { throw new Exception('Different paired Work card'); }
  return implode(':',array($s['organization_id'],$s['project_id'],$s['card_kind'],$s['card_id']));
 }
 if ($s['organization_id']!==ANKA_DRAFT_SCOPE['organization_id'] || $s['project_id']!==ANKA_DRAFT_SCOPE['project_id']) { throw new Exception('Other project denied'); }
 $key=$s['organization_id'].':'.$s['project_id'].':'.$s['card_kind'].':'.$s['card_id'];
 if (wp_get_environment_type()!=='staging' && (!defined('ANKA_DRAFT_ALLOWED_CARDS') || !in_array($key,ANKA_DRAFT_ALLOWED_CARDS,true))) { throw new Exception('Card not enabled for draft-only authoring'); }
 return $key;
}
function anka_draft_install() {
 global $wpdb;
 // Separate transactional journal; unique card and request keys survive process restarts.
 $wpdb->query("CREATE TABLE IF NOT EXISTS {$wpdb->prefix}anka_draft_bindings (card_key varchar(180) NOT NULL PRIMARY KEY,post_id bigint unsigned NOT NULL UNIQUE) ENGINE=InnoDB");
 $wpdb->query("CREATE TABLE IF NOT EXISTS {$wpdb->prefix}anka_draft_receipts (request_id char(36) NOT NULL PRIMARY KEY, command_sha char(64) NOT NULL, receipt longtext NOT NULL) ENGINE=InnoDB");
}
register_activation_hook(__FILE__,'anka_draft_install');
function anka_draft_protected_html($blocks) {
 // Raw bytes, including delimiters, remain immutable. Parser paths also prevent
 // moving protected markup into a different container or changing its order.
 preg_match_all('/<!-- wp:html(?:\s+\{[^\r\n]*?\})?\s*-->.*?<!-- \/wp:html\s*-->/s',$blocks,$matches);
 $paths=array();
 $walk=function($nodes,$path) use (&$walk,&$paths) {
  foreach ($nodes as $i=>$b) {
   $here=$path.'/'.$i;
   if ($b['blockName']==='core/html') { $paths[]=$here; }
   $walk($b['innerBlocks'],$here);
  }
 };
 $walk(parse_blocks($blocks),'');
 if (count($paths)!==count($matches[0])) { throw new Exception('Malformed protected HTML'); }
 return array('raw'=>$matches[0],'paths'=>$paths);
}
function anka_draft_blocks($blocks,$existing='',$scope=null,$post_id=0,$figma=false) {
 if (!is_string($blocks) || strlen($blocks)>($figma?300000:160000) || !has_blocks($blocks)) { throw new Exception('Native blocks required'); }
 $protected=anka_draft_protected_html($blocks);
 if ($protected!==anka_draft_protected_html($existing)) { throw new Exception('Existing HTML and CSS are immutable'); }
 // Validate only editable native content; never broadly allow HTML or CSS.
 foreach ($protected['raw'] as $raw) { $blocks=str_replace($raw,'',$blocks); }
 $allowed=array('core/group','core/columns','core/column','core/heading','core/paragraph','core/buttons','core/button','core/separator','core/spacer','core/list','core/list-item','core/details','anka/figma-layer');
 if ($scope!==null && $post_id>0) { $allowed[]='core/image'; $allowed[]='core/video'; }
 if ($scope!==null) {
  // Preserve functional content such as an existing form or shortcode. A native
  // draft with unsupported content needs an explicit integration before rewrites.
  $inspect_existing=function($nodes) use (&$inspect_existing,$allowed,$post_id) {
   foreach ($nodes as $node) {
    if ($node['blockName']===null && trim($node['innerHTML'])==='') {continue;}
    if ($node['blockName']!=='core/html' && !in_array($node['blockName'],$allowed,true)) {throw new Exception('Existing functional blocks require review');}
    if ($node['blockName']==='core/video') { anka_native_media_validate_video($node,$post_id); }
    $inspect_existing($node['innerBlocks']);
   }
  };
  $inspect_existing(parse_blocks($existing));
 }
 $walk=function($nodes) use (&$walk,$allowed,$scope,$post_id) {
  foreach ($nodes as $b) {
   if ($b['blockName']===null && trim($b['innerHTML'])==='') { continue; }
   if (!in_array($b['blockName'],$allowed,true)) { throw new Exception('Unsupported or dynamic block'); }
   if ($b['blockName']==='core/image') { anka_native_media_validate_block($b,$scope,$post_id); }
   if ($b['blockName']==='core/video') { anka_native_media_validate_video($b,$post_id); }
   if ($b['blockName']==='anka/figma-layer') { anka_figma_attributes($b['attrs']); }
   if (isset($b['attrs']['metadata']['bindings']) || isset($b['attrs']['ref']) || isset($b['attrs']['lock'])) { throw new Exception('External bindings and locks unavailable'); }
   $walk($b['innerBlocks']);
  }
 };
 $walk(parse_blocks($blocks));
 // Strictly reject rather than silently sanitizing executable or external embeds.
 if (preg_match('/<(script|iframe|object|embed|form|input|style|link|svg)\b|\son[a-z]+\s*=|javascript\s*:|data\s*:|url\s*\(/i',$blocks) || wp_kses_post($blocks)!==$blocks) { throw new Exception('Unsafe block markup'); }
}
function anka_draft_snapshot($post,$scope) {
 if (!$post || $post->post_type!=='page' || $post->post_status!=='draft') { throw new Exception('Only an existing draft page is writable'); }
 $origin=untrailingslashit(home_url());
 if (!preg_match('~^https://[a-z0-9.-]+$~D',$origin)) { throw new Exception('HTTPS canonical staging origin required'); }
 $version=anka_draft_hash(array('title'=>$post->post_title,'blocks'=>$post->post_content,'status'=>$post->post_status,'modified'=>$post->post_modified_gmt));
 $snapshot=array('scope'=>$scope,'site_id'=>anka_draft_resolved_site(),'origin'=>$origin,'post_id'=>(int)$post->ID,'status'=>'draft','title'=>$post->post_title,'blocks'=>$post->post_content,'version'=>$version,'editor_url'=>$origin.'/wp-admin/post.php?post='.$post->ID. '&action=edit');
 $snapshot['native_style_signature']=anka_native_style_signature();
 $snapshot['figma_renderer']='anka-figma-blocks-v1';
 $snapshot['figma_paint_layers']=true;
 $snapshot['workspace_interactions']='anka-native-interactions-v1';
 return $snapshot;
}
function anka_draft_handle($request,$save,$preview=false) {
 global $wpdb;
 $transaction=false;$lock=null;$post_id=0;$protect_filter=null;$restore_filter=null;
 try {
  $request_bytes=strlen($request->get_body());
  if ($request_bytes>600000) { throw new Exception('Request too large'); }
  $x=$request->get_json_params();$keys=is_array($x)?array_keys($x):array();sort($keys);
  $expected=$save?array('blocks','change_summary','expected_version','request_id','scope','title'):array('scope');
  if ($preview) {
   $expected=array('blocks_sha256','expected_version','scope');
   foreach(array('blocks_sha256','expected_version') as $field) {
    if(!is_string($x[$field]??null)||!preg_match('/^[a-f0-9]{64}$/D',$x[$field])) {throw new Exception('Exact saved preview required');}
   }
  }
  $layout=$save && array_key_exists('expected_layout',$x) ? $x['expected_layout'] : null;
  if ($layout!==null) {
   $expected[]='expected_layout';sort($expected);
   if (!is_array($layout) || array_diff(array_keys($layout),array('post_id','style_signature','figma_renderer')) || count($layout)<2 || !is_int($layout['post_id']??null) || $layout['post_id']<1
       || !is_string($layout['style_signature']??null) || !preg_match('/^[0-9a-f]{64}$/D',$layout['style_signature'])
       || !is_string($x['expected_version']??null)) { throw new Exception('Existing reviewed draft required'); }
   if(isset($layout['figma_renderer'])&&$layout['figma_renderer']!=='anka-figma-blocks-v1')throw new Exception('Unsupported Figma renderer');
  }
  $figma=$save && ($layout['figma_renderer']??null)==='anka-figma-blocks-v1';
  if (!$figma && $request_bytes>200000) { throw new Exception('Request too large'); }
  if ($keys!==$expected) { throw new Exception('Exact request required'); }
  $card=anka_draft_scope($x['scope']);
  if ($save) {
   if (!anka_draft_uuid($x['request_id']) || !is_string($x['title']) || trim($x['title'])==='' || mb_strlen($x['title'])>240 || !is_string($x['change_summary']) || trim($x['change_summary'])==='' || mb_strlen($x['change_summary'])>1000) { throw new Exception('Bounded supplied title and change summary required'); }
   if ($x['expected_version']!==null && (!is_string($x['expected_version']) || !preg_match('/^[a-f0-9]{64}$/D',$x['expected_version']))) { throw new Exception('Current version required'); }
   $sha=anka_draft_hash($x);
  }
  $tables=array($wpdb->posts,$wpdb->postmeta,$wpdb->prefix.'anka_draft_bindings',$wpdb->prefix.'anka_draft_receipts');
  foreach ($tables as $table) {
   $engine=$wpdb->get_var($wpdb->prepare('SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s',$table));
   if ($engine!=='InnoDB') { throw new Exception('Transactional storage required'); }
  }
  $lock='anka-draft-'.hash('sha256',$card);
  // MySQL lock names are bounded to 64 bytes.
  $lock=substr($lock,0,64);
  if ((string)$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s,5)',$lock))!=='1') { throw new Exception('Draft busy; retain request'); }
  if ($wpdb->query('START TRANSACTION')===false) { throw new Exception('Transaction unavailable'); }$transaction=true;
  $binding=$wpdb->prefix.'anka_draft_bindings';$journal=$wpdb->prefix.'anka_draft_receipts';
  $post_id=(int)$wpdb->get_var($wpdb->prepare("SELECT post_id FROM $binding WHERE card_key=%s FOR UPDATE",$card));
  $paired=anka_private_draft_context();
  if ($paired && $post_id!==$paired['post_id']) { throw new Exception('Paired draft is missing'); }
  $adopt=$paired ? null : (ANKA_DRAFT_ADOPTIONS[$card]??null);
  if (!$post_id && $adopt!==null) {
   $post_id=(int)$adopt;
   $row=$wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE",$post_id));
   anka_draft_snapshot($row,$x['scope']);
   if ($save && $wpdb->insert($binding,array('card_key'=>$card,'post_id'=>$post_id))!==1) { throw new Exception('Draft already bound'); }
  }
  if ($save) {
   $prior=$wpdb->get_row($wpdb->prepare("SELECT command_sha,receipt FROM $journal WHERE request_id=%s",$x['request_id']));
   if ($prior) {
    if (!hash_equals($prior->command_sha,$sha)) { throw new Exception('Request payload conflict'); }
    $receipt=json_decode($prior->receipt,true,512,JSON_THROW_ON_ERROR);
    if ($receipt['post_id']!==$post_id || $receipt['scope']!==$x['scope']) { throw new Exception('Receipt scope conflict'); }
    // Return historical verified receipt even if a newer edit exists; never resave it.
    $wpdb->query('COMMIT');$transaction=false;return $receipt;
   }
  }
  if ($post_id) {
   $row=$wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE",$post_id));
   $before=anka_draft_snapshot($row,$x['scope']);
   if ($layout!==null && ($post_id!==$layout['post_id'] || ($before['native_style_signature']??null)!==$layout['style_signature'] || (isset($layout['figma_renderer'])&&($before['figma_renderer']??null)!==$layout['figma_renderer']))) { throw new Exception('Installed draft layout changed'); }
   if ($save && $x['expected_version']!==$before['version']) { throw new Exception('Concurrent edit: reopen current draft'); }
  } elseif (!$save || $x['expected_version']!==null) { throw new Exception('No bound draft; create requires null version'); }
  if (!$save) {
   $wpdb->query('COMMIT');$transaction=false;
   if(!$preview) {return $before;}
   if($before['version']!==$x['expected_version'] || hash('sha256',$before['blocks'])!==$x['blocks_sha256']) {throw new Exception('Draft changed before preview');}
   anka_draft_blocks($before['blocks'],'',$x['scope'],$post_id,true);
   return array('scope'=>$x['scope'],'site_id'=>$before['site_id'],'origin'=>$before['origin'],'post_id'=>$post_id,
    'version'=>$before['version'],'blocks_sha256'=>$x['blocks_sha256'],'html'=>anka_figma_preview_document($before['blocks'],$before['origin']));
  }
  // Compare with the locked server revision, after recovery and stale checks.
  anka_draft_blocks($x['blocks'],$post_id?$before['blocks']:'',$layout===null?null:$x['scope'],$post_id,$figma);
  $args=array('post_type'=>'page','post_status'=>'draft','post_title'=>$x['title'],'post_content'=>$x['blocks']);
  if ($post_id) { $args['ID']=$post_id; }
  if ($paired) { $args['post_name']=$row->post_name; }
  // Keep normal WordPress sanitization for all editable content. Restore only
  // exact server-owned protected bytes, during this one write, after KSES.
  $restore=array();
  foreach (anka_draft_protected_html($x['blocks'])['raw'] as $i=>$raw) {
   $marker='<!-- anka-preserved-'.bin2hex(random_bytes(16)).'-'.$i.' -->';
   $restore[wp_slash($marker)]=wp_slash($raw);
   $args['post_content']=str_replace($raw,$marker,$args['post_content']);
  }
  $restore_filter=static function($content) use ($restore) { return strtr($content,$restore); };
  $original=wp_slash($x['blocks']);$masked=wp_slash($args['post_content']);
  $protect_filter=static function($content) use ($original,$masked) { return $content===$original?$masked:$content; };
  // Revision writes pass through the same filters; protect only this exact
  // validated content, never arbitrary content from another write or hook.
  add_filter('content_save_pre',$protect_filter,0);
  add_filter('content_save_pre',$restore_filter,PHP_INT_MAX);
  $saved=wp_insert_post(wp_slash($args),true);
  if (is_wp_error($saved) || !$saved) { throw new Exception('Draft write failed'); }$post_id=(int)$saved;
  if (!$wpdb->get_var($wpdb->prepare("SELECT post_id FROM $binding WHERE card_key=%s",$card)) && $wpdb->insert($binding,array('card_key'=>$card,'post_id'=>$post_id))!==1) { throw new Exception('Binding conflict'); }
  clean_post_cache($post_id);
  $row=$wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->posts} WHERE ID=%d",$post_id));
  $receipt=anka_draft_snapshot($row,$x['scope']);
  if ($receipt['title']!==$x['title'] || $receipt['blocks']!==$x['blocks']) { throw new Exception('WordPress altered supplied blocks'); }
  // Use the public revision API; a no-op may reuse an exact existing revision.
  wp_save_post_revision($post_id);
  $revision=0;
  foreach (wp_get_post_revisions($post_id,array('posts_per_page'=>1)) as $r) {
   if ($r->post_title===$x['title'] && $r->post_content===$x['blocks']) { $revision=(int)$r->ID; }
  }
  if (!$revision) { throw new Exception('Verified revision unavailable'); }
  $receipt+=array('request_id'=>$x['request_id'],'command_sha256'=>$sha,'revision_id'=>(int)$revision,'change_summary'=>$x['change_summary']);
  if ($wpdb->insert($journal,array('request_id'=>$x['request_id'],'command_sha'=>$sha,'receipt'=>wp_json_encode($receipt)))!==1) { throw new Exception('Receipt conflict'); }
  if ($wpdb->query('COMMIT')===false) { throw new Exception('Uncertain commit; retain request'); }$transaction=false;
  return $receipt;
 } catch (Throwable $e) {
  if ($transaction) { $wpdb->query('ROLLBACK'); }
  if ($post_id) { clean_post_cache($post_id); }
  return new WP_Error('anka_draft_failed',$e->getMessage(),array('status'=>409));
 } finally {
  if ($protect_filter!==null) { remove_filter('content_save_pre',$protect_filter,0); }
  if ($restore_filter!==null) { remove_filter('content_save_pre',$restore_filter,PHP_INT_MAX); }
  if ($lock!==null) { $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)',$lock)); }
 }
}
// Read-only bootstrap for a new, not-yet-bound card. No staging environment
// claim, draft creation, adoption, page content or credential in this response.
function anka_draft_inspect($request) {
 try {
  $permission=anka_draft_permission();
  if (is_wp_error($permission)) { return $permission; }
  $x=$request->get_json_params();
  if (strlen($request->get_body())>2000 || !is_array($x) || array_keys($x)!==array('scope')) { throw new Exception('Exact scope required'); }
  anka_draft_scope($x['scope']);
  if (current_user_can('publish_pages') || current_user_can('edit_pages') || current_user_can('manage_options')) { throw new Exception('Dedicated draft-only account required'); }
  return array('protocol'=>'anka-drafts-v1','scope'=>$x['scope'],'origin'=>untrailingslashit(home_url()),
   'site_id'=>anka_draft_resolved_site(),'draft_only'=>true,'can_publish'=>false,'can_edit_pages'=>false);
 } catch (Throwable $e) { return new WP_Error('anka_draft_inspection_failed',$e->getMessage(),array('status'=>409)); }
}
add_action('rest_api_init',static function() {
 register_rest_route('anka-drafts/v1','/inspect',array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>'anka_draft_inspect'));
 register_rest_route('anka-drafts/v1','/figma_preview',array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>static function($r){return anka_draft_handle($r,false,true);}));
 foreach (array('read'=>false,'save'=>true) as $path=>$save) {
  register_rest_route('anka-drafts/v1','/'.$path,array('methods'=>'POST','permission_callback'=>'anka_draft_permission','callback'=>static function($r) use ($save) { return anka_draft_handle($r,$save); }));
 }
});
