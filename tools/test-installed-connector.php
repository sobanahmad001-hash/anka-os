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
$wrong=$body;$wrong['authority']['scope']['project_id']=wp_generate_uuid4();
list($status)=installed_rest('/anka-publish/v1/private-draft',$wrong,array(),$auth);
installed_check($status===409,'same credential is denied on another project');
installed_check((int)$wpdb->get_var("SELECT count(*) FROM {$wpdb->prefix}anka_draft_bindings")===1&&$before===$public_state(),'one private Work binding and byte-identical public pages');
echo 'Installed connector verification passed on WordPress '.get_bloginfo('version').' and PHP '.PHP_VERSION."\n";
