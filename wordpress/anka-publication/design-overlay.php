<?php
defined('ABSPATH') || exit;

// A site adapter may nominate one inspected, already published front page for
// a presentation-only update. No option controlled by a remote command does so.
function anka_overlay_spec($id) {
    if (!is_int($id) || $id < 1 || (int)get_option('page_on_front') !== $id || get_option('show_on_front') !== 'page') return null;
    $spec = apply_filters('anka_design_front_page_overlay_v1', null, $id);
    if (!is_array($spec)) return null;
    $page = get_post($id);
    if (!$page || $page->post_type !== 'page' || $page->post_status !== 'publish' || $page->post_password !== '' ||
        ($spec['post_id'] ?? null) !== $id || ($spec['path'] ?? null) !== '/' || get_permalink($id) !== home_url('/') ||
        ($spec['origin'] ?? null) !== untrailingslashit(home_url()) || ($spec['site_id'] ?? null) !== ANKA_PUBLICATION_SITE_ID ||
        !anka_publication_uuid($spec['project_id'] ?? null) || !anka_publication_uuid($spec['page_id'] ?? null) ||
        !anka_publication_uuid($spec['reply_id'] ?? null) || !is_int($spec['draft_id'] ?? null) || $spec['draft_id'] === $id ||
        !preg_match('/^[a-f0-9]{64}$/D', $spec['adapter_sha256'] ?? '')) return null;
    return $spec;
}
function anka_overlay_legacy_hash($id, $spec) {
    $post = get_post($id);
    if (!$post) return '';
    $meta = array();
    foreach (get_post_meta($id) as $key => $values) {
        if (strpos($key, '_elementor_') === 0 || strpos($key, '_guardian_') === 0 || $key === '_wp_page_template') $meta[$key] = $values;
    }
    return anka_publication_digest((object)array('post'=>$post->to_array(), 'meta'=>(object)$meta, 'permalink'=>get_permalink($id), 'theme'=>get_stylesheet(), 'adapter'=>$spec['adapter_sha256']));
}
function anka_overlay_option($id) { return 'anka_published_front_overlay_v1_'.(int)$id; }
function anka_overlay_consent_key($id) { return 'anka_previewed_front_overlay_v1_'.(int)$id; }
function anka_overlay_proposal($source, $selected, $command) {
    $id = $selected['post_id'] ?? null;
    $spec = anka_overlay_spec($id);
    if ($spec === null) return null;
    $binding = array('site_id'=>$source['site_id'], 'origin'=>$source['origin'], 'project_id'=>$source['scope']['project_id'],
        'page_id'=>$source['scope']['page_id'], 'reply_id'=>$source['reply_id'], 'draft_id'=>$source['source_draft']['post_id'],
        'post_id'=>$id, 'path'=>$selected['path'], 'adapter_sha256'=>$spec['adapter_sha256']);
    if (anka_publication_digest((object)$binding) !== anka_publication_digest((object)$spec) ||
        ($source['renderer'] ?? '') !== 'anka-figma-blocks-v1' || $command['review_snapshot']['theme_change']['mode'] !== 'retain' ||
        ($selected['operation'] ?? null) !== 'replace' || !empty($command['bundle']['theme']['files'])) throw new Exception('This site adapter requires its exact reviewed front-page design.');
    $body = $source['page']['post_content'];
    $consent = anka_publication_option_read(anka_overlay_consent_key($id));
    if (!is_array($consent) || (int)($consent['administrator'] ?? 0) <= 0 ||
        ($consent['bind_sha256'] ?? '') !== anka_publication_digest((object)$binding) ||
        ($consent['blocks_sha256'] ?? '') !== hash('sha256', $body) ||
        ($consent['legacy_sha256'] ?? '') !== anka_overlay_legacy_hash($id, $spec)) throw new Exception('Preview and confirm this exact presentation and original page on the connected site.');
    return array('binding'=>$binding,'blocks'=>$body,'blocks_sha256'=>$consent['blocks_sha256'],
        'legacy_sha256'=>$consent['legacy_sha256'],'request_id'=>$command['request_id'],
        'review_sha256'=>$command['review_sha256'],'source_sha256'=>$command['bundle']['design_source']['source_sha256']);
}
function anka_overlay_finish($record, $id, $row, $page_id, $stored, $key) {
    if (!add_option(anka_overlay_option($id), $record, '', false)) throw new Exception('The page already has a presentation. Review its original release.');
    $inspection = anka_publication_post($id);
    $next = $stored;
    $next['completed_pages'][] = array('page_id'=>$page_id,'post_id'=>$id,'inspection'=>$inspection,'row'=>$row,'meta'=>array(),'overlay_sha256'=>anka_publication_digest((object)$record));
    if (!anka_publication_option_cas($key, $stored, $next)) throw new Exception('Presentation receipt changed.');
    return array('post_id'=>$id, 'presentation_completed'=>true);
}
function anka_overlay_restore($page, $request) {
    global $wpdb;
    $key = anka_overlay_option($page['post_id']);
    $record = anka_publication_option_read($key);
    if (!is_array($record) || $record['request_id'] !== $request || $page['overlay_sha256'] !== anka_publication_digest((object)$record)) throw new Exception('Exact active presentation is required for rollback.');
    $result = $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->options} WHERE option_name=%s AND HEX(option_value)=HEX(%s)",$key,maybe_serialize($record)));
    if ($result !== 1) throw new Exception('Presentation changed before rollback.');
    wp_cache_delete($key, 'options');
}
function anka_overlay_public_body($id) {
    $spec = anka_overlay_spec($id);
    if ($spec === null) return null;
    $record = get_option(anka_overlay_option($id), null);
    if (!is_array($record) || anka_publication_digest((object)$spec) !== anka_publication_digest((object)$record['binding']) ||
        $record['legacy_sha256'] !== anka_overlay_legacy_hash($id,$spec) || $record['blocks_sha256'] !== hash('sha256',$record['blocks'])) return null;
    return $record['blocks'];
}
