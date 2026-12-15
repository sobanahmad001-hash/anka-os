<?php
// Run only inside run-installed-connector.sh's disposable WordPress container.
const FIXTURE_SITE='https://anka-connector.test';
if (PHP_SAPI!=='cli' || !is_file('/tmp/anka-local-site.crt') || !is_file('/tmp/anka-local-signing')) { exit(2); }
$_SERVER['HTTPS']='on';
$_SERVER['HTTP_HOST']='anka-connector.test';
if (($argv[1]??'')==='install-site') { define('WP_INSTALLING',true); }
require '/var/www/html/wp-load.php';
function installed_check($condition,$label) {
    if (!$condition) { throw new RuntimeException($label); }
    echo "PASS $label\n";
}
if (($argv[1]??'')==='install-site') {
    require_once ABSPATH.'wp-admin/includes/upgrade.php';
    if (is_blog_installed()) { throw new RuntimeException('A new disposable database is required.'); }
    $password=bin2hex(random_bytes(24));
    wp_install('Local connector test','local_qa_owner','local-qa@example.invalid',false,'',$password);
    file_put_contents('/tmp/anka-local-owner',$password); chmod('/tmp/anka-local-owner',0600);
    update_option('home',FIXTURE_SITE); update_option('siteurl',FIXTURE_SITE);
    update_option('permalink_structure','/%postname%/');
    $public=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_name'=>'services','post_title'=>'Our services','post_content'=>'Original public services copy.'),true);
    installed_check(!is_wp_error($public)&&$public>0,'disposable public destination exists before activation'); exit;
}
if (($argv[1]??'')!=='verify') { exit(2); }
function installed_http($path,$options=array()) {
    $url=str_starts_with($path,FIXTURE_SITE.'/')?$path:FIXTURE_SITE.'/'.ltrim($path,'/');
    if (parse_url($url,PHP_URL_HOST)!=='anka-connector.test') {throw new RuntimeException('Fixture origin required.');}
    $curl=curl_init($url);
    $base=array(CURLOPT_RETURNTRANSFER=>true,CURLOPT_TIMEOUT=>40,CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_RESOLVE=>array('anka-connector.test:443:127.0.0.1'),CURLOPT_CAINFO=>'/tmp/anka-local-site.crt',CURLOPT_PROXY=>'');
    curl_setopt_array($curl,$options+$base);
    $body=curl_exec($curl);$status=curl_getinfo($curl,CURLINFO_HTTP_CODE);
    if ($body===false) {throw new RuntimeException('Fixture HTTPS request failed: '.curl_error($curl));}
    return array($status,$body);
}
function installed_nonce($html,$name='_wpnonce') {
    if (!preg_match('/name="'.preg_quote($name,'/').'"\s+value="([^"]+)"/',$html,$match)) {
        throw new RuntimeException('Expected WordPress form nonce was absent.');
    }
    return html_entity_decode($match[1],ENT_QUOTES|ENT_HTML5,'UTF-8');
}
function installed_rest($route,$payload,$headers=array(),$auth=null) {
    $options=array(CURLOPT_POSTFIELDS=>wp_json_encode($payload,JSON_UNESCAPED_SLASHES),CURLOPT_HTTPHEADER=>array_merge(array('Content-Type: application/json'),$headers));
    if ($auth!==null) { $options[CURLOPT_USERPWD]=$auth; $options[CURLOPT_HTTPAUTH]=CURLAUTH_BASIC; }
    list($status,$body)=installed_http('/?rest_route='.$route,$options);
    return array($status,json_decode($body,true)?:array());
}
global $wpdb;
$public_state=static fn()=>$wpdb->get_results("SELECT ID,post_name,post_title,post_content,post_status FROM {$wpdb->posts} WHERE post_type='page' AND post_status='publish' ORDER BY ID",ARRAY_A);
$before=$public_state();
$jar='/tmp/anka-owner-cookiejar';
$cookie=array(CURLOPT_COOKIEFILE=>$jar,CURLOPT_COOKIEJAR=>$jar);
installed_http('wp-login.php',$cookie);
list($status)=installed_http('wp-login.php',$cookie+array(CURLOPT_POSTFIELDS=>http_build_query(array('log'=>'local_qa_owner',
    'pwd'=>file_get_contents('/tmp/anka-local-owner'),'redirect_to'=>FIXTURE_SITE.'/wp-admin/','wp-submit'=>'Log In','testcookie'=>1))));
installed_check($status===302,'site administrator signed in over local HTTPS');
list($status,$form)=installed_http('wp-admin/plugin-install.php?tab=upload',$cookie);
installed_check($status===200&&str_contains($form,'name="pluginzip"'),'ordinary WordPress upload form is available');
list($status,$uploaded)=installed_http('wp-admin/update.php?action=upload-plugin',$cookie+array(CURLOPT_POSTFIELDS=>array(
    '_wpnonce'=>installed_nonce(substr($form,strpos($form,'action="'.esc_url(admin_url('update.php?action=upload-plugin')).'"'))),
    'pluginzip'=>new CURLFile('/tmp/anka-connector.zip','application/zip','anka-connector.zip'),'install-plugin-submit'=>'Install Now')));
installed_check($status===200&&str_contains($uploaded,'Plugin installed successfully'),'combined ZIP installed through WordPress Plugin Upgrader');
preg_match('~href="([^"]+action=activate(?:&amp;|&)plugin=anka-connector[^"]+)"~',$uploaded,$match);
installed_check(!empty($match[1]),'installed ZIP exposes Activate Plugin action');
$activation=html_entity_decode($match[1],ENT_QUOTES|ENT_HTML5,'UTF-8');
parse_str((string)parse_url($activation,PHP_URL_QUERY),$chosen);
installed_check(($chosen['plugin']??'')==='anka-connector/anka-connector.php','the uploader selects the combined connector entry');
if (str_starts_with($activation,'plugins.php?')) { $activation='/wp-admin/'.$activation; }
list($status,$active_page)=installed_http($activation,$cookie);
if ($status>=400 && preg_match('~<div class="wp-die-message">(.*?)</div>~s',$active_page,$notice)) {
    echo 'WordPress activation message: '.substr(trim(wp_strip_all_tags($notice[1])),0,250)."\n";
}
wp_cache_flush(); // The upload and activation ran in separate PHP web requests.
installed_check($status===302&&in_array('anka-connector/anka-connector.php',get_option('active_plugins'),true),'packaged connector activated via its WordPress action (HTTP '.$status.')');
$project=wp_generate_uuid4();$code=bin2hex(random_bytes(32));$verifier=bin2hex(random_bytes(32));
$consent='/wp-admin/tools.php?'.http_build_query(array('page'=>'anka-pair','project_id'=>$project,'project_name'=>'Local first-draft pilot','mode'=>'production','code'=>$code,'challenge'=>hash('sha256',$verifier)));
list($status,$form)=installed_http($consent,$cookie);
installed_check($status===200&&str_contains($form,'Approve connection')&&str_contains($form,'Local first-draft pilot'),'site administrator sees the named project consent form');
list($status,$approved)=installed_http($consent,$cookie+array(CURLOPT_POSTFIELDS=>http_build_query(array('approve'=>'yes','_wpnonce'=>installed_nonce(substr($form,strpos($form,'<form method="post">'))),'_wp_http_referer'=>$consent))));
installed_check($status===200&&str_contains($approved,'Connection approved'),'site administrator confirms the project with the actual form nonce');
$exchange=array('project_id'=>$project,'mode'=>'production','code'=>$code,'verifier'=>$verifier);
$time=(string)time();
$message="anka-pair-v1\n".$time."\n".FIXTURE_SITE."\n".wp_json_encode($exchange,JSON_UNESCAPED_SLASHES);
$headers=array('X-Anka-Pairing-Time: '.$time,'X-Anka-Pairing-Signature: '.base64_encode(sodium_crypto_sign_detached($message,file_get_contents('/tmp/anka-local-signing'))));
list($status,$response)=installed_rest('/anka-pair/v1/exchange',$exchange,$headers);
installed_check($status===200&&($response['project_id']??'')===$project&&($response['base_url']??'')===FIXTURE_SITE&&strlen($response['application_password']??'')===24,'signed exchange returns the project receiver credential');
wp_cache_flush(); wp_roles()->for_site(get_current_blog_id());
$receiver=get_user_by('login',$response['username']);
installed_check($receiver&&$receiver->roles===array('anka_publication_agent')&&get_role('anka_publication_agent')->capabilities==array('read'=>true,'anka_publish_packages'=>true)&&!user_can($receiver,'edit_pages')&&!user_can($receiver,'manage_options'),'exchanged account has only the dedicated receiver role');
$auth=$response['username'].':'.$response['application_password'];
$get_auth=array(CURLOPT_USERPWD=>$auth,CURLOPT_HTTPAUTH=>CURLAUTH_BASIC);
list($identity_status,$identity_body)=installed_http('/?rest_route=/anka-publish/v1/identity',$get_auth);
$identity=json_decode($identity_body,true);
$draft_only=get_bloginfo('version')==='7.1.5';
installed_check($identity_status===200 && $identity['wordpress_version']===get_bloginfo('version') &&
    $identity['publication_enabled']===!$draft_only,'identity reports the actual WordPress version and publication scope');
if($draft_only){
    foreach(array('/publish','/rollback','/figma-theme-preview') as $live_route){
        list($blocked,$reason)=installed_rest('/anka-publish/v1'.$live_route,array(),array(),$auth);
        installed_check($blocked===403 && $reason['code']==='anka_publication_runtime','draft-only runtime refuses '.$live_route);
    }
    list($inventory_status)=installed_http('/?rest_route=/anka-publish/v1/inventory',$get_auth);
    installed_check($inventory_status===403,'publication inventory is disabled on the draft-only runtime');
    $settings='/wp-admin/tools.php?page=anka-pair';
    list($status,$form)=installed_http($settings,$cookie);
    installed_check($status===200 && str_contains($form,'Anka publication settings'),'site administrator can open the scope control');
    $form_nonce=installed_nonce($form);
    $change_scope=static function($choice,$project_id,$nonce)use($settings,$cookie){
      return installed_http($settings,$cookie+array(CURLOPT_POSTFIELDS=>http_build_query(array('_wpnonce'=>$nonce,'publication_scope'=>$choice,'project_id'=>$project_id))));
    };
    $change_scope('live',$project,'invalid');
    list(,$bad_nonce_identity)=installed_http('/?rest_route=/anka-publish/v1/identity',$get_auth);
    installed_check(json_decode($bad_nonce_identity,true)['publication_enabled']===false,'invalid settings nonce cannot enable live operations');
    $change_scope('live',wp_generate_uuid4(),$form_nonce);
    list(,$check_body)=installed_http('/?rest_route=/anka-publish/v1/identity',$get_auth);
    installed_check(json_decode($check_body,true)['publication_enabled']===false,'an unpaired project cannot obtain publication access');
    $change_scope('live',$project,$form_nonce);
    list($status,$enabled_body)=installed_http('/?rest_route=/anka-publish/v1/identity',$get_auth);
    installed_check($status===200 && json_decode($enabled_body,true)['publication_enabled']===true,'explicit admin opt-in enables only this receiver');
    list($inventory_status)=installed_http('/?rest_route=/anka-publish/v1/inventory',$get_auth);
    installed_check($inventory_status===200,'approved receiver can read the publication inventory (HTTP '.$inventory_status.')');
    $change_scope('draft',$project,$form_nonce);
    list(,$revoked_body)=installed_http('/?rest_route=/anka-publish/v1/identity',$get_auth);
    installed_check(json_decode($revoked_body,true)['publication_enabled']===false,'revocation is effective on the next authenticated request');
    list($inventory_status)=installed_http('/?rest_route=/anka-publish/v1/inventory',$get_auth);
    installed_check($inventory_status===403,'revoked publication inventory access is denied');
}
list($status)=installed_rest('/anka-pair/v1/exchange',$exchange,$headers);
installed_check($status===403,'used signed consent cannot issue a second application password');
$scope=array('organization_id'=>wp_generate_uuid4(),'project_id'=>$project,'card_kind'=>'engagement_work_item','card_id'=>wp_generate_uuid4());
$authority=array('scope'=>$scope,'site_id'=>get_option('anka_connector_production_site_id'),'page_id'=>wp_generate_uuid4(),'title'=>'Services','path'=>'/services/','post_id'=>null);
$body=array('authority'=>$authority,'operation'=>'bootstrap','command'=>null);
list($status,$first)=installed_rest('/anka-publish/v1/private-draft',$body,array(),$auth);
installed_check($status===200&&($first['status']??'')==='draft'&&($first['page_id']??'')===$authority['page_id'],'exchanged credential creates one private draft through the packaged receiver');
list($status,$second)=installed_rest('/anka-publish/v1/private-draft',$body,array(),$auth);
installed_check($status===200&&$second['post_id']===$first['post_id'],'bootstrap reopens the same private page over a new request');
$authority['post_id']=$first['post_id'];
list($status,$read)=installed_rest('/anka-publish/v1/private-draft',array('authority'=>$authority,'operation'=>'read','command'=>array('scope'=>$scope)),array(),$auth);
installed_check($status===200&&($read['post_id']??null)===$first['post_id']&&($read['status']??'')==='draft','receiver reads the private draft using only the project credential');
$save=array('scope'=>$scope,'request_id'=>wp_generate_uuid4(),'expected_version'=>$read['version'],'title'=>'Private services copy',
    'blocks'=>"<!-- wp:paragraph -->\n<p>Verified fixture wording.</p>\n<!-- /wp:paragraph -->",'change_summary'=>'Private draft compatibility check');
$envelope=array('authority'=>$authority,'operation'=>'save','command'=>$save);
list($status,$saved)=installed_rest('/anka-publish/v1/private-draft',$envelope,array(),$auth);
installed_check($status===200 && $saved['status']==='draft' && $saved['post_id']===$first['post_id'],'saved version belongs to the same unpublished draft');
list($status,$retried)=installed_rest('/anka-publish/v1/private-draft',$envelope,array(),$auth);
installed_check($status===200 && $retried===$saved,'same save request returns the original receipt');
list($status,$reopened)=installed_rest('/anka-publish/v1/private-draft',array('authority'=>$authority,'operation'=>'read','command'=>array('scope'=>$scope)),array(),$auth);
installed_check($status===200 && $reopened['status']==='draft' && $reopened['post_id']===$saved['post_id'] && $reopened['version']===$saved['version'] &&
    $reopened['blocks']===$save['blocks'],'a new request reopens the saved private wording');
// Exercise the real private HTTP receiver above the former standalone page limit.
// Each imported PNG has a distinct pixel and is attached to this bound draft.
$call_draft=static function($operation,$command) use($authority,$auth){
    return installed_rest('/anka-publish/v1/private-draft',array('authority'=>$authority,'operation'=>$operation,'command'=>$command),array(),$auth);
};
$png_chunk=static function($type,$data){return pack('N',strlen($data)).$type.$data.pack('N',crc32($type.$data));};
$block=static function($type,$attrs,$inner){
    return '<!-- wp:'.$type.' '.serialize_block_attributes($attrs).' -->'."\n".$inner."\n".'<!-- /wp:'.$type.' -->'."\n";
};
$images='';$ids=array();
for($i=0;$i<16;$i++){
    $png="\x89PNG\r\n\x1a\n".$png_chunk('IHDR',pack('NNCCCCC',1,1,8,6,0,0,0)).
        $png_chunk('IDAT',gzcompress(pack('CCCCC',0,$i,20,80,255))).$png_chunk('IEND','');
    $sha=hash('sha256',$png);
    list($status,$media)=$call_draft('import_media',array('scope'=>$scope,'checksum'=>$sha,'byte_length'=>strlen($png),
        'mime_type'=>'image/png','bytes_base64'=>base64_encode($png)));
    if($status!==200||($media['item']['checksum']??'')!==$sha)throw new Exception('Scoped PNG import failed at placement '.$i);
    $item=$media['item'];$id=$item['attachment_id'];$ids[]=$id;$class='anka-image-sha-'.$sha;
    $image=$block('image',array('id'=>$id,'className'=>$class),'<figure class="wp-block-image '.$class.'"><img src="'.esc_url($item['url']).'" alt="Fixture image '.$i.'" class="wp-image-'.$id.'" /></figure>');
    $images.=$block('anka/figma-layer',array('nodeId'=>'50:'.($i+1),'kind'=>'image',
        'style'=>array('position'=>'absolute','left'=>'-12.5px','top'=>'16px')),$image);
}
installed_check(count(array_unique($ids))===16,'sixteen exact PNG originals attached to one private page');
$copy='';
for($i=0;$i<540;$i++){
    $copy.=$block('anka/figma-layer',array('nodeId'=>'60:'.($i+1),'kind'=>'paragraph','text'=>str_repeat('Fixture page text. ',16),
        'style'=>array('fontSize'=>'18px','lineHeight'=>'24px')),'');
}
$answer=$block('anka/figma-layer',array('nodeId'=>'I70:1;70:3;70:5','kind'=>'paragraph','text'=>'Exact expanded answer.'),'');
$faq=$block('anka/figma-layer',array('nodeId'=>'I70:1;70:2','kind'=>'disclosure','summary'=>'When do we reply?','open'=>false),$answer);
$blocks=$block('group',array('className'=>'anka-figma-page'),'<div class="wp-block-group anka-figma-page">'.$images.$copy.$faq.'</div>');
installed_check(strlen($blocks)>210000&&strlen($blocks)<=300000,'large fixture stays inside the bounded Figma layout contract');
$large=array_merge($save,array('request_id'=>wp_generate_uuid4(),'expected_version'=>$reopened['version'],'blocks'=>$blocks));
list($status)=$call_draft('save',$large);
installed_check($status===409,'large page is refused without an exact Figma layout');
$large['expected_layout']=array('post_id'=>$reopened['post_id'],'style_signature'=>$reopened['native_style_signature'],'figma_renderer'=>'anka-figma-blocks-v1');
list($status,$layout)=$call_draft('save',$large);
installed_check($status===200&&$layout['blocks']===$blocks,'scoped Figma receipt preserves the full large page'.($status===200?'':' ('.($layout['message']??'request failed').')'));
list($status,$again)=$call_draft('save',$large);
installed_check($status===200&&$again===$layout,'large Figma retry returns its original revision');
list($status,$reread)=$call_draft('read',array('scope'=>$scope));
installed_check($status===200&&$reread['status']==='draft'&&$reread['blocks']===$blocks&&$reread['version']===$layout['version'],'reopened large page retains the exact private revision');
list($status,$preview)=$call_draft('figma_preview',array('scope'=>$scope,'expected_version'=>$layout['version'],'blocks_sha256'=>hash('sha256',$blocks)));
$html=$preview['html']??'';
installed_check($status===200&&strlen($html)>0,'private preview renders the exact saved revision'.($status===200?'':' ('.($preview['message']??'request failed').')'));
$dom=new DOMDocument();$dom->loadHTML($html,LIBXML_NOERROR|LIBXML_NOWARNING|LIBXML_NONET);$xpath=new DOMXPath($dom);
installed_check($xpath->query('//img')->length===16,'private preview includes sixteen original images');
installed_check(str_contains($xpath->evaluate('string(//*[@data-figma-node="50:1"]/@style)'),'position:absolute;left:-12.5px;top:16px;'),'exact bounded image positioning survives the native render');
$closed=$xpath->query('//details[@data-figma-node="I70:1;70:2" and not(@open)]');
installed_check($closed->length===1&&$xpath->evaluate('string(summary)',$closed->item(0))==='When do we reply?'&&str_contains($closed->item(0)->textContent,'Exact expanded answer.'),'preview contains the exact closed native FAQ with its expanded answer');
$wrong=$body;$wrong['authority']['scope']['project_id']=wp_generate_uuid4();
list($status)=installed_rest('/anka-publish/v1/private-draft',$wrong,array(),$auth);
installed_check($status===409,'same credential is denied on another project');
installed_check((int)$wpdb->get_var("SELECT count(*) FROM {$wpdb->prefix}anka_draft_bindings")===1&&$before===$public_state(),'one private Work binding and byte-identical public pages');
// Run the scoped overlay checks on a disposable front page after the existing isolation checks.
// This CLI request loaded WordPress before the separate browser request activated the plugin.
require_once WP_PLUGIN_DIR.'/anka-connector/anka-connector.php';
$unpublished_parent=wp_insert_post(array('post_type'=>'page','post_status'=>'draft','post_name'=>'named-media-fixture','post_title'=>'Private source'));
$draft_photo=wp_insert_attachment(array('post_title'=>'Scoped fixture photo','post_name'=>'scoped-fixture-photo','post_mime_type'=>'image/png','post_status'=>'inherit'),false,$unpublished_parent);
$query_path='/?attachment_id='.$draft_photo;
installed_check(get_permalink($draft_photo)===untrailingslashit(home_url()).$query_path,'WordPress returns its ID query permalink for media parented to a draft');
$media_state=anka_publication_post($draft_photo);
installed_check($media_state['path']===$query_path && $media_state['post_type']==='attachment' && in_array($media_state,anka_publication_inventory()['posts'],true),'complete inventory retains the exact draft media record and checksum');
$bad_media=static function($url,$id)use($draft_photo){return $id===$draft_photo?home_url('/?attachment_id='.($id+1)):$url;};
add_filter('attachment_link',$bad_media,10,2);
$denied=false;try{anka_publication_post($draft_photo);}catch(Throwable $error){$denied=true;}
remove_filter('attachment_link',$bad_media,10);
installed_check($denied && anka_publication_post($draft_photo)===$media_state,'mismatched media query is rejected and restoring it retains the exact receipt');
register_post_type('elementor_library',array('public'=>true,'publicly_queryable'=>true,'query_var'=>'elementor_library','rewrite'=>false));
$library_id=wp_insert_post(array('post_type'=>'elementor_library','post_status'=>'publish','post_title'=>'Template fixture','post_name'=>'template-fixture'));
$template=anka_publication_post($library_id);
installed_check($template['path']==='/?elementor_library=template-fixture' && $template['post_name']==='template-fixture' && in_array($template,anka_publication_inventory()['posts'],true),'published Elementor query matches the stored slug and stays in inventory');
$bad_template=static function($url,$post)use($library_id){return $post->ID===$library_id?home_url('/?elementor_library=other'):$url;};
add_filter('post_type_link',$bad_template,10,2);
$denied=false;try{anka_publication_post($library_id);}catch(Throwable $error){$denied=true;}
remove_filter('post_type_link',$bad_template,10);
installed_check($denied,'template may not report a different slug');
update_post_meta($library_id,'_anka_publication_page_id',wp_generate_uuid4());
$denied=false;try{anka_publication_post($library_id);}catch(Throwable $error){$denied=true;}
delete_post_meta($library_id,'_anka_publication_page_id');
installed_check($denied && anka_publication_post($library_id)===$template,'template cannot claim a managed page identity and its prior checksum reopens');
$overlay_page=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Overlay fixture','post_content'=>'Original'));
update_option('show_on_front','page');update_option('page_on_front',$overlay_page);
update_post_meta($overlay_page,'_elementor_data',wp_slash('[{"original":true}]'));
$overlay_spec=array('post_id'=>$overlay_page,'path'=>'/','origin'=>untrailingslashit(home_url()),'site_id'=>ANKA_PUBLICATION_SITE_ID,
 'project_id'=>wp_generate_uuid4(),'page_id'=>wp_generate_uuid4(),'reply_id'=>wp_generate_uuid4(),'draft_id'=>$overlay_page+1,'adapter_sha256'=>str_repeat('a',64));
installed_check(anka_overlay_spec($overlay_page)===null,'a protected page has no presentation adapter by default');
add_filter('anka_design_front_page_overlay_v1',static function($prior,$post)use($overlay_spec){return $post===$overlay_spec['post_id']?$overlay_spec:$prior;},10,2);
installed_check(anka_overlay_spec($overlay_page)===$overlay_spec&&anka_overlay_spec($overlay_page+1)===null,'site adapter binds only the named existing front page');
$overlay_text='Private reviewed fixture blocks';
$source=array('site_id'=>$overlay_spec['site_id'],'origin'=>$overlay_spec['origin'],'scope'=>array_intersect_key($overlay_spec,array_flip(array('project_id','page_id'))),
 'reply_id'=>$overlay_spec['reply_id'],'source_draft'=>array('post_id'=>$overlay_spec['draft_id']),'renderer'=>'anka-figma-blocks-v1','page'=>array('post_content'=>$overlay_text));
$selection=array('post_id'=>$overlay_page,'path'=>'/','operation'=>'replace');
$envelope=array('request_id'=>wp_generate_uuid4(),'review_sha256'=>str_repeat('b',64),'bundle'=>array('design_source'=>array('source_sha256'=>str_repeat('c',64))),'review_snapshot'=>array('theme_change'=>array('mode'=>'retain')));
$denied=false;try{anka_overlay_proposal($source,$selection,$envelope);}catch(Throwable $error){$denied=true;}
installed_check($denied,'an approved Anka command still requires the exact site preview');
$receipt=array('administrator'=>1,'bind_sha256'=>anka_publication_digest((object)$overlay_spec),'blocks_sha256'=>hash('sha256',$overlay_text),'legacy_sha256'=>anka_overlay_legacy_hash($overlay_page,$overlay_spec));
update_option(anka_overlay_consent_key($overlay_page),$receipt,false);
$record=anka_overlay_proposal($source,$selection,$envelope);
installed_check($record['request_id']===$envelope['request_id'] && anka_overlay_public_body($overlay_page)===null,'preview consent retains a proposal and cannot activate it');
$wrong=$source;$wrong['scope']['project_id']=wp_generate_uuid4();
$denied=false;try{anka_overlay_proposal($wrong,$selection,$envelope);}catch(Throwable $error){$denied=true;}
installed_check($denied,'an otherwise matching source from another project cannot use this presentation');
$before_original=anka_publication_post($overlay_page);
add_option(anka_overlay_option($overlay_page),$record,'',false);
installed_check(anka_overlay_public_body($overlay_page)===$overlay_text && get_post($overlay_page)->post_content==='Original' && anka_publication_post($overlay_page)['sha256']!==$before_original['sha256'],'active overlay changes inspected identity while preserving the native page');
update_post_meta($overlay_page,'_elementor_data',wp_slash('[{"edit":true}]'));
installed_check(anka_overlay_public_body($overlay_page)===null,'an edit to the original builder data returns the original presentation');
update_post_meta($overlay_page,'_elementor_data',wp_slash('[{"original":true}]'));
anka_overlay_restore(array('post_id'=>$overlay_page,'overlay_sha256'=>anka_publication_digest((object)$record)),$envelope['request_id']);
installed_check(anka_overlay_public_body($overlay_page)===null && anka_publication_post($overlay_page)===$before_original,'removing the exact overlay restores the original inspected page');
echo 'Installed connector verification passed on WordPress '.get_bloginfo('version').' and PHP '.PHP_VERSION."\n";
