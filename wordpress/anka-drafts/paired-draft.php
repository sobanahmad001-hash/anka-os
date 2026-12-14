<?php
// Called through the project-paired receiver. Normal draft routes retain their existing authority.
if (!defined('ABSPATH')) { exit; }

function anka_private_draft_context() {
    $bound=$GLOBALS['anka_private_draft_call']??null;
    if (!$bound) { return null; }
    if (get_current_user_id()!==$bound['agent_id'] || !current_user_can('anka_edit_staging_drafts') ||
        current_user_can('edit_pages') || current_user_can('publish_pages') || current_user_can('manage_options') ||
        current_user_can('anka_publish_packages')) { throw new Exception('A draft-only receiver is required.'); }
    return $bound;
}
function anka_draft_resolved_site() {
    $bound=anka_private_draft_context();
    return $bound ? $bound['site_id'] : ANKA_DRAFT_SCOPE['site_id'];
}
function anka_private_draft_agent($project,$create) {
    $role='anka_private_draft_agent';
    $caps=array('read'=>true,'anka_edit_staging_drafts'=>true);
    if ($create && !get_role($role)) { add_role($role,'Anka private drafts',$caps); }
    $role_object=get_role($role);
    if (!$role_object || $role_object->capabilities!=$caps) { throw new Exception('Draft-only role unavailable.'); }
    $login='anka_draft_'.substr(hash('sha256',$project),0,32);
    $agent=get_user_by('login',$login);
    if (!$agent && $create) {
        $id=wp_insert_user(array('user_login'=>$login,'user_pass'=>wp_generate_password(64,true,true),'role'=>$role));
        if (is_wp_error($id) && $id->get_error_code()!=='existing_user_login') { throw new Exception('Draft editor unavailable.'); }
        $agent=get_user_by('login',$login);
    }
    if (!$agent || $agent->roles!==array($role) || array_filter($agent->allcaps)!=$caps+array($role=>true)) {
        throw new Exception('A dedicated draft-only editor is required.');
    }
    return $agent;
}
function anka_private_draft_post($authority,$scope,$create) {
    global $wpdb;
    $key=implode(':',array($scope['organization_id'],$scope['project_id'],$scope['card_kind'],$scope['card_id']));
    $binding=$wpdb->prefix.'anka_draft_bindings';
    $lock=substr('anka-draft-'.hash('sha256',$key),0,64);
    $owned=array('page'=>$authority['page_id'],'site'=>$authority['site_id'],'path'=>$authority['path'],'card'=>$key);
    $transaction=false; $post_id=0;
    if ((string)$wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s,5)',$lock))!=='1') { throw new Exception('Draft is busy.'); }
    try {
        foreach (array($wpdb->posts,$wpdb->postmeta,$binding) as $table) {
            if ($wpdb->get_var($wpdb->prepare('SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s',$table))!=='InnoDB') { throw new Exception('Transactional storage required.'); }
        }
        if ($wpdb->query('START TRANSACTION')===false) { throw new Exception('Transaction unavailable.'); }
        $transaction=true;
        $post_id=(int)$wpdb->get_var($wpdb->prepare("SELECT post_id FROM $binding WHERE card_key=%s FOR UPDATE",$key));
        if (!$post_id) {
            if (!$create || (defined('ANKA_DRAFT_ADOPTIONS') && isset(ANKA_DRAFT_ADOPTIONS[$key]))) { throw new Exception('Existing adoption or missing draft.'); }
            // The private source needs its own inspectable slug. Its intended live URL is a separate review target.
            $slug=wp_unique_post_slug('anka-private-'.substr(hash('sha256',$key),0,32),0,'publish','page',0);
            $id=wp_insert_post(wp_slash(array('post_type'=>'page','post_status'=>'draft','post_name'=>$slug,'post_title'=>$authority['title'],
                'post_content'=>'','meta_input'=>array('_anka_private_work_page'=>$owned))),true);
            if (is_wp_error($id) || !$id) { throw new Exception('Draft could not be created.'); }
            $post_id=(int)$id;
            if ($wpdb->insert($binding,array('card_key'=>$key,'post_id'=>$post_id))!==1) { throw new Exception('Work card binding changed.'); }
        }
        $post=$wpdb->get_row($wpdb->prepare("SELECT ID,post_type,post_status FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE",$post_id));
        if (!$post || $post->post_type!=='page' || $post->post_status!=='draft' || get_post_meta($post_id,'_anka_private_work_page',true)!=$owned) {
            throw new Exception('The Work card no longer identifies the original private draft.');
        }
        if ($wpdb->query('COMMIT')===false) { throw new Exception('Draft outcome needs checking.'); }
        $transaction=false;
        return $post_id;
    } finally {
        if ($transaction) { $wpdb->query('ROLLBACK'); if ($post_id) { clean_post_cache($post_id); } }
        $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)',$lock));
    }
}
function anka_private_draft_request($request) {
    $actor=get_current_user_id();
    try {
        if (!function_exists('anka_paired_site_permission') || anka_paired_site_permission()!==true ||
            !rest_get_authenticated_app_password()) { throw new Exception(); }
        $b=$request->get_json_params(); $a=$b['authority']??null; $scope=$a['scope']??null; $op=$b['operation']??'';
        if (!is_array($scope) || count($scope)!==4 || ($scope['card_kind']??'')!=='engagement_work_item' ||
            !in_array($op,array('bootstrap','read','read_media','import_media','save','figma_preview'),true)) { throw new Exception(); }
        foreach (array('organization_id','project_id','card_id') as $field) { if (!anka_draft_uuid($scope[$field]??null)) { throw new Exception(); } }
        $expected_login='anka_pair_'.substr(hash('sha256',$scope['project_id'].':production'),0,32);
        if (wp_get_current_user()->user_login!==$expected_login || $a['site_id']!==ANKA_PUBLICATION_SITE_ID ||
            !anka_draft_uuid($a['page_id']??null) || !is_string($a['path']??null) || strlen($a['path'])>240 ||
            !preg_match('~^/(?:[a-zA-Z0-9_.%-]+/)*[a-zA-Z0-9_.%-]*$~D',$a['path']) ||
            !is_string($a['title']??null) || trim($a['title'])==='' || mb_strlen($a['title'])>240 ||
            ($op==='bootstrap' ? !empty($b['command']) : ($b['command']['scope']??null)!=$scope)) { throw new Exception(); }
        $create=$op==='bootstrap';
        $agent=anka_private_draft_agent($scope['project_id'],$create);
        wp_set_current_user($agent->ID);
        $post_id=anka_private_draft_post($a,$scope,$create);
        if (!$create && $post_id!==($a['post_id']??null)) { throw new Exception(); }
        $GLOBALS['anka_private_draft_call']=array('scope'=>$scope,'site_id'=>$a['site_id'],'post_id'=>$post_id,'agent_id'=>(int)$agent->ID);
        anka_private_draft_context();
        $inner=new WP_REST_Request('POST');
        $inner->set_header('Content-Type','application/json');
        $inner->set_body(wp_json_encode($create ? array('scope'=>$scope) : $b['command']));
        if ($create) {
            $proof=anka_draft_inspect($inner);
            if (is_wp_error($proof)) { throw new Exception(); }
            $result=array('identity'=>$proof,'post_id'=>$post_id,'page_id'=>$a['page_id'],'path'=>$a['path'],'status'=>'draft');
        } elseif ($op==='read_media') { $result=anka_media_read($inner); }
        elseif ($op==='import_media') { $result=anka_media_import($inner); }
        else { $result=anka_draft_handle($inner,$op==='save',$op==='figma_preview'); }
        if (is_wp_error($result)) { return $result; }
        $response=rest_ensure_response($result);
        $response->header('Cache-Control','private, no-store'); return $response;
    } catch (Throwable $e) { return new WP_Error('anka_private_draft','This private draft, project or owner consent could not be confirmed.',array('status'=>409)); }
    finally { unset($GLOBALS['anka_private_draft_call']); wp_set_current_user($actor); }
}
add_action('rest_api_init',static function(){
    if (function_exists('anka_paired_site_permission')) { register_rest_route('anka-publish/v1','/private-draft',
        array('methods'=>'POST','permission_callback'=>'anka_paired_site_permission','callback'=>'anka_private_draft_request')); }
});
