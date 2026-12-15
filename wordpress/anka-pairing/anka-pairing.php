<?php
/**
 * Plugin Name: Anka Site Owner Pairing
 * Description: One-time owner consent for separate Anka staging and publication receivers. Does not publish content.
 * Version: 1.0.0
 */
if (!defined('ABSPATH')) { exit; }
function anka_pair_uuid($v) { return is_string($v)&&preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i',$v); }
function anka_pair_origin() {
 $origin=untrailingslashit(home_url());
 if (!is_ssl()||!preg_match('~^https://[a-z0-9.-]+\.[a-z]{2,}$~i',$origin)) { throw new Exception('Canonical HTTPS is required.'); }
 return $origin;
}
function anka_pair_mode($mode) {
 anka_pair_origin();
 if(strlen(anka_pair_public_key())!==32||!function_exists('sodium_crypto_sign_verify_detached')) { throw new Exception('Install the connector package signed for this Anka installation; PHP sodium is required.'); }
 if ($mode==='production'&&wp_get_environment_type()==='production'&&function_exists('anka_publication_identity')&&defined('ANKA_PUBLICATION_ENABLED')&&ANKA_PUBLICATION_ENABLED===true&&defined('ANKA_PUBLICATION_SITE_ID')&&anka_pair_uuid(ANKA_PUBLICATION_SITE_ID)) { return array('anka_publication_agent','anka_publish_packages'); }
 if ($mode==='staging'&&wp_get_environment_type()==='staging'&&function_exists('anka_stage_identity')&&defined('ANKA_STAGING_SITE_ID')&&anka_pair_uuid(ANKA_STAGING_SITE_ID)) { return array('anka_staging_agent','anka_stage_packages'); }
 throw new Exception('Install and configure the matching receiver and site identity first.');
}
// Immutable rows and unique claims use the options primary key, not transient read/delete races.
function anka_pair_insert($key,$value) {
 global $wpdb;
 return $wpdb->query($wpdb->prepare("INSERT IGNORE INTO {$wpdb->options} (option_name,option_value,autoload) VALUES (%s,%s,'no')",$key,maybe_serialize($value)))===1;
}
function anka_pair_read($key) {
 global $wpdb;$raw=$wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name=%s",$key));
 return $raw===null?false:maybe_unserialize($raw);
}
function anka_pair_key($code) { return 'anka_pair_'.hash('sha256',$code); }
function anka_pair_input($input) {
 foreach(array('code','challenge') as $field) { if(!isset($input[$field])||!is_string($input[$field])||!preg_match('/^[a-f0-9]{64}$/',$input[$field])) { throw new Exception('Invalid connection proof.'); } }
 if(!isset($input['project_id'])||!anka_pair_uuid($input['project_id'])||!isset($input['mode'])||!in_array($input['mode'],array('production','staging'),true)) { throw new Exception('Exact project and connection mode required.'); }
 return array('project_id'=>$input['project_id'],'mode'=>$input['mode'],'code'=>$input['code'],'challenge'=>$input['challenge']);
}
function anka_pair_pending($input) {
 $identity=anka_pair_input($input);anka_pair_mode($identity['mode']);$key=anka_pair_key($identity['code']);
 $name=isset($input['project_name'])&&is_string($input['project_name'])?substr($input['project_name'],0,200):'';
 anka_pair_insert($key,array('identity'=>$identity,'project_name'=>$name,'expires'=>time()+600));
 $saved=anka_pair_read($key);
 if(!$saved||$saved['identity']!==$identity||$saved['expires']<=time()||anka_pair_read($key.'_used')) { throw new Exception('Connection expired, changed or used. Start again in Anka.'); }
 return $saved;
}
add_action('admin_menu',static function(){add_management_page('Connect Anka','Connect Anka','manage_options','anka-pair','anka_pair_admin');});
function anka_pair_publication_settings() {
 $key='anka_publication_715_consent';
 if($_SERVER['REQUEST_METHOD']==='POST') {
  check_admin_referer('anka-pair-live-715');
  $choice=sanitize_key(wp_unslash($_POST['publication_scope']??''));
  if($choice==='draft')delete_option($key);
  elseif($choice==='live'){
   $project=strtolower(trim(sanitize_text_field(wp_unslash($_POST['project_id']??''))));
   if(!anka_pair_uuid($project))throw new Exception('Enter your paired Anka project ID.');
   $user=get_user_by('login','anka_pair_'.substr(hash('sha256',$project.':production'),0,32));
   if(!$user||$user->roles!==array('anka_publication_agent')||!user_can($user,'anka_publish_packages')||!WP_Application_Passwords::get_user_application_passwords($user->ID))
    throw new Exception('This project needs a connected production receiver first.');
   update_option($key,array('project'=>$project,'site'=>ANKA_PUBLICATION_SITE_ID,'receiver'=>$user->ID),false);
  }else throw new Exception('Choose the allowed site actions.');
 }
 $grant=get_option($key);$project=is_array($grant)?($grant['project']??''):'';
 echo '<div class="wrap"><h1>Anka publication settings</h1><p>Allow one paired project to publish reviewed changes on this site. Each release still requires approval in Anka.</p><form method="post">';
 wp_nonce_field('anka-pair-live-715');
 echo '<p><label>Paired Anka project ID <input name="project_id" class="regular-text" value="'.esc_attr($project).'"></label></p>';
 echo '<p><label><input type="radio" name="publication_scope" value="draft" '.checked($project,'',false).'> Private drafts only</label></p>';
 echo '<p><label><input type="radio" name="publication_scope" value="live" '.checked($project!=='',true,false).'> Allow reviewed publication and rollback for this project</label></p>';
 submit_button('Save publication settings');
 echo '</form></div>';
}
function anka_pair_admin() {
 if(!current_user_can('manage_options')) { wp_die('Site owner access required.'); }
 nocache_headers();header('Referrer-Policy: no-referrer');
 try {
  if(!isset($_GET['code']) && wp_get_environment_type()==='production' && get_bloginfo('version')==='7.1.5' && defined('ANKA_PUBLICATION_ENABLED') && ANKA_PUBLICATION_ENABLED===true && defined('ANKA_PUBLICATION_SITE_ID')){anka_pair_publication_settings();return;}
  $raw=wp_unslash($_GET);$input=anka_pair_input($raw);$pending=anka_pair_pending($raw);$key=anka_pair_key($input['code']);
  if($_SERVER['REQUEST_METHOD']==='POST') {
   check_admin_referer('anka-pair-'.$input['code']);
   if(!isset($_POST['approve'])||$_POST['approve']!=='yes') { throw new Exception('Explicit consent required.'); }
   anka_pair_insert($key.'_approved',array('owner'=>get_current_user_id(),'at'=>time()));
   echo '<div class="wrap"><h1>Connection approved</h1><p>Return to Anka and choose Finish connection within ten minutes. No page has been published.</p></div>';return;
  }
  echo '<div class="wrap"><h1>Connect '.esc_html($pending['project_name']?:'this project').' to WordPress</h1><p>Site: <strong>'.esc_html(anka_pair_origin()).'</strong></p><p>Project ID: <code>'.esc_html($input['project_id']).'</code></p>';
  echo '<p>Mode: <strong>'.esc_html($input['mode']).'</strong></p><p>'.esc_html($input['mode']==='production'?'Allows the dedicated receiver to perform separately reviewed live publication and SEO operations. This consent does not itself approve any page publication.':'Allows isolated staging previews only. No live publication capability is granted.').'</p>';
  echo '<p>A dedicated receiver account will be created. Its application password is exchanged with the Anka server only. Revoke its application password in Users to disconnect.</p><form method="post">';
  wp_nonce_field('anka-pair-'.$input['code']);echo '<button class="button button-primary" name="approve" value="yes">Approve connection</button></form></div>';
 }catch(Exception $e){echo '<div class="wrap"><h1>Connection unavailable</h1><p>'.esc_html($e->getMessage()).'</p></div>';}
}
function anka_pair_public_key() {
 // The build embeds only the installation public key. No site-specific secret is provisioned.
 $file=__DIR__.'/trusted-client.php';$encoded=is_file($file)?require $file:'';
 return is_string($encoded)?base64_decode($encoded,true):'';
}
function anka_pair_exchange($request) {
 try {
  if(strlen($request->get_body())>2048) { throw new Exception(); }
  $time=(string)$request->get_header('x-anka-pairing-time');$signature=base64_decode((string)$request->get_header('x-anka-pairing-signature'),true);$key=anka_pair_public_key();
  if(!preg_match('/^[0-9]{10}$/',$time)||abs(time()-(int)$time)>60||strlen($key)!==32||!is_string($signature)||strlen($signature)!==64||!function_exists('sodium_crypto_sign_verify_detached')||!sodium_crypto_sign_verify_detached($signature,"anka-pair-v1\n".$time."\n".anka_pair_origin()."\n".$request->get_body(),$key)) { throw new Exception(); }
  $b=$request->get_json_params();
  if(!is_array($b)||count($b)!==4||!isset($b['verifier'])||!is_string($b['verifier'])||!preg_match('/^[a-f0-9]{64}$/',$b['verifier'])) { throw new Exception(); }
  $input=anka_pair_input(array('code'=>$b['code']??null,'project_id'=>$b['project_id']??null,'mode'=>$b['mode']??null,'challenge'=>hash('sha256',$b['verifier'])));
  list($role,$capability)=anka_pair_mode($input['mode']);$key=anka_pair_key($input['code']);$saved=anka_pair_read($key);
  $approval=anka_pair_read($key.'_approved');
  if(!$saved||$saved['identity']!==$input||$saved['expires']<=time()||!$approval||!user_can($approval['owner'],'manage_options')) { throw new Exception(); }
  // Claim before creating any credential. A lost response requires fresh owner consent.
  if(!anka_pair_insert($key.'_used',array('at'=>time()))) { throw new Exception(); }
  $role_object=get_role($role);$expected=array('read'=>true,$capability=>true);
  if(!$role_object||$role_object->capabilities!=$expected) { throw new Exception(); }
  $username='anka_pair_'.substr(hash('sha256',$input['project_id'].':'.$input['mode']),0,32);
  $user=get_user_by('login',$username);
  if(!$user) {
   $uid=wp_insert_user(array('user_login'=>$username,'user_pass'=>wp_generate_password(64,true,true),'role'=>$role,'display_name'=>'Anka '.$input['mode'].' receiver'));
   if(is_wp_error($uid)) { throw new Exception(); }$user=get_user_by('id',$uid);
  }
  if(!$user||$user->roles!==array($role)||array_filter($user->allcaps)!=$expected+array($role=>true)) { throw new Exception(); }
  if(!wp_is_application_passwords_available_for_user($user)) { throw new Exception(); }
  $created=WP_Application_Passwords::create_new_application_password($user->ID,array('name'=>'Anka '.$input['project_id'].' '.$input['mode'].' '.substr($input['code'],0,8)));
  if(is_wp_error($created)) { throw new Exception(); }
  $response=new WP_REST_Response(array('project_id'=>$input['project_id'],'mode'=>$input['mode'],'base_url'=>anka_pair_origin(),'username'=>$username,'application_password'=>str_replace(' ','',$created[0])),200);
  $response->header('Cache-Control','no-store');return $response;
 }catch(Throwable $e){return new WP_Error('anka_pair_denied','Pairing unavailable. Start a new connection and obtain site owner consent.',array('status'=>403));}
}
add_action('rest_api_init',static function(){register_rest_route('anka-pair/v1','/exchange',array('methods'=>'POST','callback'=>'anka_pair_exchange','permission_callback'=>'__return_true'));});
