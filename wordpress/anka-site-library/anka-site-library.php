<?php
/**
 * Plugin Name: Anka Site Library
 * Description: Import an approved Anka site package into a private WordPress draft. Includes article taxonomy and category archives.
 * Version: 1.1.0
 * Requires PHP: 7.4
 */
defined('ABSPATH') || exit;

final class Anka_Site_Library {
    const IDENT = '_anka_library_key';
    const RECEIPT = '_anka_library_package';

    static function menu() {
        add_management_page('Anka Site Library', 'Anka Site Library', 'manage_options', 'anka-site-library', [self::class, 'screen']);
    }

    static function screen() {
        if (!current_user_can('manage_options')) wp_die('Administrator access required.');
        echo '<div class="wrap"><h1>Anka Site Library</h1>';
        if (isset($_POST['anka_import'])) {
            check_admin_referer('anka_site_draft');
            try {
                $id = self::load();
                echo '<div class="notice notice-success"><p>Draft ready. <a href="' . esc_url(get_edit_post_link($id, 'raw')) . '">Review in WordPress</a></p></div>';
            } catch (Throwable $e) {
                echo '<div class="notice notice-error"><p>' . esc_html($e->getMessage()) . '</p></div>';
            }
        }
        echo '<p>Choose a trusted site JSON export for this exact destination. This creates or updates an Anka draft only. Review the permalink, menu, forms, responsive layout and SEO on staging.</p>';
        echo '<form method="post" enctype="multipart/form-data">';
        wp_nonce_field('anka_site_draft');
        echo '<p><input type="file" name="package" accept=".json" required></p>';
        echo '<p><label>Existing Media Library attachment ID if the package includes an original <input type="number" min="1" name="media"></label></p>';
        echo '<p><label><input type="checkbox" name="confirmed" required> I checked the source, destination and selected version.</label></p>';
        submit_button('Import as draft', 'primary', 'anka_import');
        echo '</form></div>';
    }

    static function text($str) {
        if (!is_string($str)) throw new RuntimeException('Invalid text field.');
        // Prevent supplied copy from executing a registered WordPress shortcode.
        return str_replace(['[', ']'], ['&#91;', '&#93;'], esc_html($str));
    }

    private static function terms($ids, $tax, $required) {
        if (!$required && $ids === '') return [];
        if (!is_string($ids) || !preg_match('/^[1-9][0-9]{0,8}(,[1-9][0-9]{0,8}){0,19}$/D', $ids)) {
            throw new RuntimeException('Invalid taxonomy IDs.');
        }
        $result = array_unique(array_map('intval', explode(',', $ids)));
        foreach ($result as $id) {
            $term = get_term($id, $tax);
            if (!$term || is_wp_error($term) || !current_user_can('assign_term', $id)) {
                throw new RuntimeException('Review categories, tags and user permissions.');
            }
        }
        return array_values($result);
    }

    private static function checksum($id) {
        $p = get_post($id);
        $terms = $p->post_type === 'post' ? wp_get_object_terms($id, ['category', 'post_tag'], ['fields'=>'ids']) : [];
        if (is_wp_error($terms)) throw new RuntimeException('Unable to verify existing terms.');
        sort($terms);
        return hash('sha256', wp_json_encode([$p->post_title, $p->post_content, $p->post_author, $p->post_parent, $p->post_name, $p->post_excerpt, $terms, get_post_thumbnail_id($id)]));
    }

    private static function load() {
        $f = $_FILES['package'] ?? [];
        if (empty($_POST['confirmed']) || ($f['error'] ?? -1) !== UPLOAD_ERR_OK || $f['size'] > 1048576 || !is_uploaded_file($f['tmp_name'])) {
            throw new RuntimeException('Select a site package under 1 MB.');
        }
        $s = json_decode(file_get_contents($f['tmp_name']), true, 16, JSON_THROW_ON_ERROR);
        $site = untrailingslashit(home_url());
        if (($s['url'] ?? '') === $site) $s['url'] = $site . '/';
        if (($s['schema'] ?? '') !== 'anka-site-draft-v1' || !is_ssl() || ($s['destination'] ?? '') !== $site ||
            strpos($s['url'] ?? '', $site . '/') !== 0 || !preg_match('~^/[A-Za-z0-9_/-]*$~D', substr($s['url'], strlen($site)))) {
            throw new RuntimeException('This package requires its exact HTTPS WordPress destination and a clean page path.');
        }
        foreach (['project','target','page'] as $k) {
            if (!wp_is_uuid($s[$k] ?? '')) throw new RuntimeException('Missing site identity.');
        }
        $version = $s['versions']['package'] ?? '';
        if (!preg_match('/^[a-f0-9]{64}$/D', $version)) throw new RuntimeException('Missing release fingerprint.');
        $family = $s['family'] ?? '';
        $post = $family === 'article';
        $type = $post ? 'post' : 'page';
        if (!in_array($family, ['home','service','location','about','contact','article','archive'], true) ||
            ($s['type'] ?? '') !== $type || !current_user_can($post ? 'edit_posts' : 'edit_pages')) {
            throw new RuntimeException('Check the page family and account capabilities.');
        }
        $key = hash('sha256', $s['project'] . '/' . $s['page']);
        $lock = 'anka_library_import_' . $key;
        if (!add_option($lock, time(), '', false)) throw new RuntimeException('Import locked. Check for an unfinished import before retrying.');
        try {
            $matches = get_posts(['post_type'=>['page','post'],'post_status'=>array_keys(get_post_stati()),
                'meta_key'=>self::IDENT, 'meta_value'=>$key,'posts_per_page'=>2,'fields'=>'ids','suppress_filters'=>true]);
            $id = (int)($matches[0] ?? 0);
            if ($id && (count($matches)!==1 || get_post_status($id)!=='draft' || get_post_type($id)!==$type ||
                !current_user_can('edit_post', $id) || self::checksum($id)!==get_post_meta($id, '_anka_draft_hash', true))) {
                throw new RuntimeException('The prior draft was edited, released or moved. Reconcile it in WordPress before retrying.');
            }
            if ($id && get_post_meta($id, self::RECEIPT, true)===$version) return $id;
            $path = trim(substr($s['url'], strlen($site)), '/');
            $slug = $path === '' ? 'home' : sanitize_title(basename($path));
            $existing = $path ? get_page_by_path($path, OBJECT, $type) : null;
            $found = $existing ? $existing->ID : url_to_postid($s['url']);
            if ($found && (int)$found !== $id) {
                throw new RuntimeException('A different record already owns this URL. Check the existing page or article before importing.');
            }
            $parent = 0;
            if (!$post && strpos($path, '/') !== false) {
                $ancestor = get_page_by_path(dirname($path), OBJECT, 'page');
                if (!$ancestor || !current_user_can('read_post', $ancestor->ID)) throw new RuntimeException('Create or select the parent page first.');
                $parent = $ancestor->ID;
            }
            $o = $s['options'] ?? [];
            $author = $post ? absint($o['author'] ?? 0) : get_current_user_id();
            if (!$author || !user_can($author, $post ? 'edit_posts' : 'edit_pages') ||
                ($author!==get_current_user_id() && !current_user_can('edit_others_posts'))) {
                throw new RuntimeException('Select an eligible WordPress author.');
            }
            $cats = ($post || $family==='archive') ? self::terms($o['categories'] ?? '', 'category', true) : [];
            $tags = $post ? self::terms($o['tags'] ?? '', 'post_tag', false) : [];
            $t = $s['theme']; $l = $s['layout'];
            if (!preg_match('/^#[a-f0-9]{6}$/iD', $t['accent']) || !preg_match('~^/(?!/)[a-zA-Z0-9/_-]*$~D', $t['nav'])) {
                throw new RuntimeException('Invalid theme settings.');
            }
            $accent = $t['accent'];
            $font = $t['font']==='serif' ? 'Georgia,serif' : 'system-ui,sans-serif';
            $width = $l['width']==='wide' ? 1060 : 760;
            $align = $l['align']==='center' ? 'center' : 'left';
            $header = $l['style']==='banner' ? "background-color:$accent;color:white;padding:1.5em;" : "color:$accent;";
            $image = 0;
            if (!empty($s['media'])) {
                $image = absint($_POST['media'] ?? 0);
                $file = $image ? wp_get_original_image_path($image) : false;
                if (!$file || !is_file($file) || !current_user_can('edit_post', $image) || !wp_attachment_is_image($image) ||
                    !hash_equals($s['media']['digest'], hash_file('sha256', $file))) {
                    throw new RuntimeException('Choose the approved original attachment. The file hashes must match.');
                }
            }
            $html = "<div class=\"anka-site-content\" style=\"max-width:{$width}px;margin:auto;font-family:$font;line-height:1.65\">";
            $html .= "<p style=\"$header text-align:$align\">" . self::text($t['brand']) . '</p>';
            if ($image && !$post) $html .= wp_get_attachment_image($image, 'large');
            if (isset($l['sections'])) {
                if (!is_string($l['sections']) || !preg_match('~^(plain|inset|accent)(,(plain|inset|accent)){0,11}$~D', $l['sections'])) {
                    throw new RuntimeException('Invalid section pattern.');
                }
                $sections = explode(',', $l['sections']);
                $html .= '<div data-anka-copy="true">';
                foreach (preg_split('/\r?\n[ \t]*\r?\n/', $s['body']) as $i => $part) {
                    $style = '';
                    if (($sections[$i] ?? '') === 'accent') $style = "border-left:4px solid $accent;padding:1em";
                    if (($sections[$i] ?? '') === 'inset') $style = 'padding:1em 2em;background-color:#f3f5f7;color:#21222a';
                    $html .= '<p style="' . esc_attr($style) . '">' . nl2br(self::text($part)) . '</p>';
                }
                $html .= '</div>';
            } else {
                $html .= '<p data-anka-copy="true">' . nl2br(self::text($s['body'])) . '</p>';
            }
            if (!empty($s['cta'])) $html .= '<p><a href="' . esc_url(home_url($t['nav'])) . '">' . self::text($s['cta']) . '</a></p>';
            $html .= '<p>' . self::text($t['footer'] ?? '') . '</p></div>';
            $args = ['ID'=>$id, 'post_status'=>'draft', 'post_title'=>sanitize_text_field($s['title']), 'post_type'=>$type,
                'post_name'=>$slug, 'post_parent'=>$parent, 'post_author'=>$author, 'post_content'=>$html,
                'meta_input'=>[self::IDENT=>$key, self::RECEIPT=>$version, '_anka_source_url'=>$s['url'],
                    '_anka_seo_title'=>sanitize_text_field($s['seo']['title'] ?? ''),
                    '_anka_seo_description'=>sanitize_text_field($s['seo']['description'] ?? ''),
                    '_anka_archive_categories'=>$family==='archive' ? $cats : []]];
            if ($post) { $args['post_category']=$cats; $args['tax_input']=['post_tag'=>$tags]; }
            $saved = wp_insert_post(wp_slash($args), true);
            if (is_wp_error($saved)) throw new RuntimeException($saved->get_error_message());
            if (!$saved || get_post_status($saved)!=='draft') throw new RuntimeException('Inspect the WordPress draft status.');
            if ($image && $post) set_post_thumbnail($saved, $image);
            elseif ($id) delete_post_thumbnail($saved);
            update_post_meta($saved, '_anka_draft_hash', self::checksum($saved));
            return $saved;
        } finally { delete_option($lock); }
    }

    static function archive($html) {
        if (!is_page() || !in_the_loop() || !is_main_query()) return $html;
        $cats = get_post_meta(get_the_ID(), '_anka_archive_categories', true);
        if (!is_array($cats) || !$cats) return $html;
        $articles = get_posts(['post_type'=>'post','post_status'=>'publish','category__in'=>array_map('absint',$cats),
            'posts_per_page'=>12,'has_password'=>false,'suppress_filters'=>false]);
        $html .= '<ul class="anka-recent-articles">';
        foreach ($articles as $article) {
            $html .= '<li><a href="' . esc_url(get_permalink($article)) . '">' . esc_html(get_the_title($article)) . '</a></li>';
        }
        $html .= '</ul>';
        foreach ($cats as $cat) {
            $term = get_term($cat, 'category');
            if ($term && !is_wp_error($term)) $html .= '<p><a href="' . esc_url(get_category_link($term)) . '">' . esc_html($term->name) . '</a></p>';
        }
        return $html;
    }
}
add_action('admin_menu', ['Anka_Site_Library','menu']);
add_filter('the_content', ['Anka_Site_Library','archive']);
