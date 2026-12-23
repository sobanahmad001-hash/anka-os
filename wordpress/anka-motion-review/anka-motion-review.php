<?php
/**
 * Plugin Name: Anka Motion Review
 * Description: Version-bound effects on isolated draft previews only.
 * Version: 1.0.0
 */
defined('ABSPATH') || exit;
add_action('wp_enqueue_scripts', static function () {
    if (wp_get_environment_type() !== 'staging' || !is_preview() || !is_user_logged_in()) return;
    $post = get_queried_object();
    if (!($post instanceof WP_Post) || $post->post_type !== 'page' || $post->post_status !== 'draft'
        || !current_user_can('edit_post', $post->ID)) return;
    // The reviewed staging theme supplies a pinned node map, never arbitrary code from a draft.
    $config = apply_filters('anka_review_motion_v1', null, $post->ID);
    if (!is_array($config) || !isset($config['sha256'], $config['nodes'])
        || !is_array($config['nodes']) || !is_string($config['sha256'])
        || !hash_equals(hash('sha256', $post->post_content), $config['sha256'])) return;
    nocache_headers();
    if (!headers_sent()) header('X-Robots-Tag: noindex, nofollow');
    wp_enqueue_script('anka-review-motion', plugins_url('motion.js', __FILE__), array(), '1.0.0', true);
    wp_add_inline_script('anka-review-motion', 'window.ankaReviewNodes=' .
        wp_json_encode($config['nodes'], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_QUOT | JSON_HEX_APOS) . ';', 'before');
});
