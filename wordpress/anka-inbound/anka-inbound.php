<?php
/*
Plugin Name: Anka Sphere Sales Inbound
Version: 1.0.1
Description: Queues accepted contact form 2298 inquiries for Anka Sales, independently of mail delivery.
*/
defined('ABSPATH') || exit;
function asib_origin(){ return 'ankasphere.com' === strtolower((string)wp_parse_url(home_url(),PHP_URL_HOST)); }
add_filter('wpcf7_form_elements',function($html){
 if(!asib_origin() || strpos($html,'cr7-input-project')===false || strpos($html,'name="your-phone"')!==false)return $html;
 $extra='<label style="display:block;width:100%;grid-column:1/-1">Phone (optional)<input class="cr7-text-input" style="width:100%" name="your-phone" type="tel" autocomplete="tel" maxlength="40"></label>';
 foreach(['first','referral','medium','campaign','landing','referrer','page','first_campaign'] as $key)$extra.='<input type="hidden" name="asib-'.$key.'">';
 $marker='<div class="cr7-action-row">';
 return strpos($html,$marker)!==false?str_replace($marker,$extra.$marker,$html):$html.$extra;
});
add_action('wp_footer',function(){
 if(!asib_origin()||is_admin())return;
 ?>
 <script>
 (function(){
 const u=new URL(location.href),p=u.searchParams
 let ref=''
 try{ref=new URL(document.referrer).hostname}catch{}
 const external=ref&&ref!==u.hostname
 const source=p.get('utm_source')||(p.has('gclid')?'Google Ads':p.has('fbclid')?'Facebook':external?ref:'Direct')
 const now={referral:source,campaign:p.get('utm_campaign')||'',medium:p.get('utm_medium')||(p.has('gclid')?'cpc':external?(/google[.]|bing[.]|duckduckgo[.]/.test(ref)?'organic':'referral'):'')},initial={first:source,first_campaign:now.campaign,landing:u.pathname,referrer:external?ref:''}
 let first=initial,last=now
 try{
 const key='anka.inbound.v1',prior=JSON.parse(sessionStorage.getItem(key)||'null')
 if(prior){first=prior.first;if(source==='Direct'&&!now.campaign)last=prior.last}
 sessionStorage.setItem(key,JSON.stringify({first,last}))
 }catch{}
 function fill(){for(const [key,v] of Object.entries({...first,...last,page:u.pathname}))document.querySelectorAll('input[name="asib-'+key+'"]').forEach(n=>n.value=String(v).slice(0,180))}
 fill();document.addEventListener('submit',fill,true)
 })()
 </script>
 <?php
},30);
add_action('rest_api_init',function(){
 register_rest_route('anka-inbound/v1','/receipt/(?P<key>[a-f0-9-]{36})',[
 'methods'=>'POST','permission_callback'=>function($r){
 $row=get_option('asib_'.$r['key']);
 return $row && isset($row['proof']) && $row['expires']>=time() && hash_equals($row['proof'],(string)$r->get_header('x-anka-receipt'));
 },'callback'=>function($r){$row=get_option('asib_'.$r['key']);return ['digest'=>hash('sha256',$row['body'])];}]);
});
function asib_queue($data){
 $id=wp_generate_uuid4();
 $row=['body'=>wp_json_encode(['request_id'=>$id,'inquiry'=>$data]),'tries'=>0,'at'=>time(),'proof'=>'','expires'=>0];
 if(!$row['body'] || !add_option('asib_'.$id,$row,'',false)){update_option('asib_alert','Storage failure',false);return;}
 wp_schedule_single_event(time(),'asib_run',[$id]);
 add_action('shutdown',function(){if(!defined('DISABLE_WP_CRON')||!DISABLE_WP_CRON)spawn_cron();},50);
 return true;
}
add_action('wpcf7_before_send_mail',function($form,$abort,$submission){
 if($abort || (int)$form->id()!==2298 || !asib_origin())return;
 $fields=['name'=>'your-name','company_name'=>'your-company','email'=>'your-email','website'=>'your-website','service'=>'cr7-service','notes'=>'your-project','timeline'=>'your-timeline','phone'=>'your-phone'];
 foreach(['first','referral','medium','campaign','landing','referrer','page','first_campaign'] as $f)$fields[$f]='asib-'.$f;
 $out=[];
 foreach($fields as $field=>$name){
 $v=$submission->get_posted_data($name);
 if($v===null || $v===false)$v=isset($_POST[$name])?wp_unslash($_POST[$name]):'';
 if(is_array($v))$v=reset($v);
 $out[$field]=wp_html_excerpt(sanitize_text_field((string)$v),$field==='phone'?40:400,'');
 }
 if($out['name']!=='' && is_email($out['email']) && asib_queue($out)){
 // The durable queue accepted this exact submission. Keep the mailer action
 // and its failure logs intact, but report inquiry receipt to the visitor.
 add_filter('wpcf7_submission_result',function($result,$current)use($submission){
 if($current===$submission && ($result['status']??'')==='mail_failed'){
 $result['status']='mail_sent';
 $result['message']='Thank you. Anka Sphere has received your brief.';
 $result['anka_email_delivery']='failed';
 }
 return $result;
 },99,2);
 }
},99,3);
function asib_run($id){
 if(!asib_origin()||!preg_match('/^[a-f0-9-]{36}$/D',$id))return;
 $key='asib_'.$id;$r=get_option($key);
 if(!$r||$r['expires']>time())return;
 $r['proof']=bin2hex(random_bytes(32));$r['expires']=time()+90;$r['tries']++;
 update_option($key,$r,false);
 $res=wp_remote_post('https://fhoxaogfjszftoqtnbav.supabase.co/functions/v1/anka-inbound',['timeout'=>18,'redirection'=>0,'headers'=>['Content-Type'=>'application/json','X-Anka-Receipt'=>$r['proof']],'body'=>$r['body']]);
 if(!is_wp_error($res)&&wp_remote_retrieve_response_code($res)===204){delete_option($key);return;}
 $r['proof']='';$r['expires']=0;$r['at']=time()+min(3600,60*2**min($r['tries']-1,6));
 update_option($key,$r,false);
 if(!wp_next_scheduled('asib_run',[$id]))wp_schedule_single_event($r['at'],'asib_run',[$id]);
}
add_action('asib_run','asib_run');
function asib_pending(){
 global $wpdb;
 return $wpdb->get_col("SELECT option_name FROM $wpdb->options WHERE option_name LIKE 'asib\\_%' AND LENGTH(option_name)=41 ORDER BY option_id LIMIT 100");
}
add_action('asib_recover',function(){
 foreach(asib_pending() as $key){
 $id=substr($key,5);$r=get_option($key);
 if($r['tries']>168){update_option('asib_alert','Delivery overdue. Review contact email.',false);}
 if($r['at']<=time()&&!wp_next_scheduled('asib_run',[$id]))wp_schedule_single_event(time()+1,'asib_run',[$id]);
 }
});
add_action('init',function(){if(!wp_next_scheduled('asib_recover'))wp_schedule_event(time()+60,'hourly','asib_recover');});
add_action('admin_notices',function(){
 if(!current_user_can('manage_options'))return;
 $failed=0;foreach(asib_pending() as $k)if(get_option($k)['tries']>0)$failed++;
 if($failed||get_option('asib_alert'))echo '<div class="notice notice-warning"><p>Anka Sales delivery needs review. Check the contact mailbox. Pending retries: '.intval($failed).'</p></div>';
});
register_deactivation_hook(__FILE__,function(){wp_clear_scheduled_hook('asib_recover');wp_unschedule_hook('asib_run');});
