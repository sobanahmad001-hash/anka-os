<?php
// Project-scoped live SEO edits use the publication receiver's existing permission.
if (!defined('ABSPATH')) { exit; }

function anka_page_seo_provider() {
    $yoast = defined('WPSEO_VERSION');
    $rank = defined('RANK_MATH_VERSION');
    if (($yoast && $rank) || defined('AIOSEO_VERSION') || defined('SEOPRESS_VERSION') || defined('THE_SEO_FRAMEWORK_VERSION')) {
        return null;
    }
    return $yoast ? 'yoast' : ($rank ? 'rankmath' : 'wordpress');
}

function anka_page_seo_empty_fields() {
    return array('title'=>null, 'description'=>null, 'canonical'=>null, 'indexing'=>null, 'schema'=>null, 'breadcrumbs'=>null);
}

function anka_page_seo_trail($id) {
    if ((int)get_option('page_on_front') === $id || untrailingslashit(get_permalink($id)) === untrailingslashit(home_url())) { return array(); }
    $front = (int)get_option('page_on_front');
    $trail = array(array('name'=>$front ? wp_strip_all_tags(get_the_title($front)) : __('Home'), 'url'=>home_url('/')));
    foreach (array_merge(array_reverse(get_post_ancestors($id)),array($id)) as $page_id) {
        if ((int)$page_id === $front) { continue; }
        if (get_post_type($page_id) !== 'page' || get_post_status($page_id) !== 'publish') { return array(); }
        $name = wp_strip_all_tags(get_the_title($page_id));
        $link = get_permalink($page_id);
        if (trim($name) === '' || !$link) { return array(); }
        $trail[] = array('name'=>$name, 'url'=>$link);
    }
    return $trail;
}

// A front-page presentation can be rolled back while keeping the original
// Elementor page. Keep its saved SEO with that exact presentation as well.
function anka_page_seo_option_key($id, $writing=false) {
    $base = 'anka_page_seo_'.$id;
    $overlay = function_exists('anka_overlay_option') ? get_option(anka_overlay_option($id), null) : null;
    if (!is_array($overlay)) { return $base; }
    if (!anka_publication_uuid($overlay['request_id'] ?? '') || anka_overlay_public_body($id) === null) {
        if ($writing) { throw new Exception('Review the active front-page presentation.'); }
        return $base;
    }
    return $base.'_'.$overlay['request_id'];
}

function anka_page_seo_inspect($post_id) {
    $post = anka_publication_post($post_id);
    $provider = anka_page_seo_provider();
    if ($post['post_type'] !== 'page' || $post['post_status'] !== 'publish' || !$provider) {
        throw new Exception('A published page and supported SEO provider are required.');
    }
    $stored = anka_publication_option_read(anka_page_seo_option_key($post_id));
    $fields = $stored['fields'] ?? anka_page_seo_empty_fields();
    $trail = anka_page_seo_trail($post_id);
    return array('protocol'=>'anka-page-seo-v1', 'post_id'=>$post_id, 'site_id'=>ANKA_PUBLICATION_SITE_ID,
        'provider'=>$provider, 'page_id'=>$stored['page_id'] ?? null, 'version_id'=>$stored['version_id'] ?? null,
        'version'=>$stored['version'] ?? 0, 'path'=>$post['path'], 'fields'=>$fields,
        'trail'=>$trail,
        'fingerprint'=>anka_publication_digest((object)array('post'=>$post, 'provider'=>$provider, 'saved'=>$stored,'trail'=>$trail)));
}

function anka_page_seo_apply($post_id, $body) {
    $option_key = anka_page_seo_option_key($post_id,true);
    $prior = anka_publication_option_read($option_key);
    $before = anka_page_seo_inspect($post_id);
    if (!is_array($body) || ($body['site_id'] ?? null) !== $before['site_id'] || ($body['path'] ?? null) !== $before['path'] ||
        !anka_publication_uuid($body['version_id'] ?? null) || !anka_publication_uuid($body['page_id'] ?? null) ||
        !is_int($body['version'] ?? null) || $body['version'] <= 0 || !is_array($body['fields'] ?? null)) {
        throw new Exception('Exact saved page SEO version required.');
    }
    $fields = $body['fields'];
    $lengths = array('title'=>240,'description'=>600,'canonical'=>2048,'indexing'=>7,'schema'=>16,'breadcrumbs'=>10);
    if (count($fields) !== count($lengths) || array_diff_key($lengths,$fields)) { throw new Exception('Invalid SEO field list.'); }
    foreach ($lengths as $key=>$limit) {
        $v = $fields[$key];
        if ($v !== null && (!is_string($v) || trim($v) !== $v || $v === '' || preg_match('/[\x00-\x1f\x7f<>]/',$v)
            || preg_match_all('/./us',$v) > $limit)) { throw new Exception('Invalid SEO field value.'); }
    }
    if (($fields['canonical'] !== null && !preg_match('~^https://[a-zA-Z0-9.-]+(?::[0-9]+)?(?:/[^#\s]*)?$~D',$fields['canonical']))
        || ($fields['indexing'] !== null && !in_array($fields['indexing'],array('index','noindex'),true))
        || ($fields['schema'] !== null && !in_array($fields['schema'],array('WebPage','AboutPage','ContactPage'),true))
        || ($fields['breadcrumbs'] !== null && ($fields['breadcrumbs'] !== 'hierarchy' || count($before['trail']) < 2))) {
        throw new Exception('Invalid canonical or indexing value.');
    }
    $next = array('site_id'=>$body['site_id'], 'page_id'=>$body['page_id'], 'version_id'=>$body['version_id'], 'version'=>$body['version'], 'fields'=>$fields);
    if ($before['version_id'] === $body['version_id'] && $prior == $next) { return $before; }
    $managed = anka_publication_post($post_id)['managed_page_id'] ?? '';
    if (($before['page_id'] && $before['page_id'] !== $body['page_id']) ||
        ($body['managed_page_id'] ?? '') !== $managed ||
        $before['fingerprint'] !== ($body['expected'] ?? null) || $body['version'] <= $before['version']) {
        throw new Exception('The page changed since review.');
    }
    // Update the rendering overrides and their receipt together. Retries compare the same saved version.
    $ok = $prior === null ? add_option($option_key,$next,'',false)
        : anka_publication_option_cas($option_key,$prior,$next);
    if (!$ok) { throw new Exception('Another SEO change was saved. Reopen the page.'); }
    clean_post_cache($post_id);
    return anka_page_seo_inspect($post_id);
}

add_action('rest_api_init',static function(){
    register_rest_route('anka-publish/v1','/page-seo/(?P<post_id>[1-9][0-9]{0,14})',array(
        'methods'=>array('GET','POST'), 'permission_callback'=>'anka_publication_permission',
        'callback'=>static function($req) {
            try {
                $id = (int)$req['post_id'];
                $data = $req->get_method() === 'POST' ? anka_page_seo_apply($id,$req->get_json_params()) : anka_page_seo_inspect($id);
                $response = new WP_REST_Response($data);
                $response->header('Cache-Control','private, no-store');
                return $response;
            } catch (Throwable $e) {
                return new WP_Error('anka_page_seo_unavailable','Recheck the page, SEO provider and saved version.',array('status'=>409));
            }
        }
    ));
});

function anka_page_seo_structured($id, $f, $provider) {
    if (!$f['breadcrumbs'] && !$f['schema']) { return; }
    $url = $f['canonical'] ?? get_permalink($id);
    $trail = $f['breadcrumbs'] ? anka_page_seo_trail($id) : array();
    $items = array();
    foreach ($trail as $i=>$step) { $items[]=array('@type'=>'ListItem','position'=>$i+1,'name'=>$step['name'],'item'=>$step['url']); }
    $breadcrumb = array('@type'=>'BreadcrumbList','@id'=>$url.'#breadcrumb','itemListElement'=>$items);
    if ($items) {
        add_filter('the_content',static function($content) use ($trail,$id) {
            if (!is_main_query() || !in_the_loop() || get_the_ID() !== $id) { return $content; }
            $out='<nav aria-label="'.esc_attr__('Breadcrumbs').'" data-anka-breadcrumbs><ol>';
            foreach ($trail as $i=>$step) {
                $out.='<li><a href="'.esc_url($step['url']).'"'.($i===count($trail)-1?' aria-current="page"':'').'>'.esc_html($step['name']).'</a></li>';
            }
            return $out.'</ol></nav>'.$content;
        },20);
    }
    // Keep the provider's graph IDs, organization, and other entities. Change only this page and its breadcrumb node.
    $merge=static function($graph) use ($id,$url,$f,$items,$breadcrumb) {
        if (!is_array($graph)) { return $graph; }
        $found_page=false; $found_trail=false;
        foreach ($graph as &$node) {
            if (!is_array($node)) { continue; }
            $types=(array)($node['@type']??array());
            $identity=$node['url']??($node['@id']??'');
            if ($identity && (!is_string($identity) || !in_array(untrailingslashit(explode('#',$identity)[0]),array(untrailingslashit($url),untrailingslashit(get_permalink($id))),true))) { continue; }
            if ($items && in_array('BreadcrumbList',$types,true)) {
                $node['itemListElement']=$items; $found_trail=true;
            } elseif ($f['schema'] && array_intersect($types,array('WebPage','AboutPage','ContactPage','CollectionPage','ItemPage','ProfilePage','FAQPage','SearchResultsPage'))) {
                $node['@type']=$f['schema']; $found_page=true;
            }
        }
        unset($node);
        if ($f['schema'] && !$found_page) {
            $graph[]=array('@type'=>$f['schema'],'@id'=>$url.'#webpage','url'=>$url,'name'=>wp_strip_all_tags(get_the_title($id)));
        }
        if ($items && !$found_trail) { $graph[]=$breadcrumb; }
        return $graph;
    };
    if ($provider==='wordpress') {
        add_action('wp_head',static function()use($merge) {
            $graph=$merge(array());
            if ($graph) { echo '<script type="application/ld+json">'.wp_json_encode(array('@context'=>'https://schema.org','@graph'=>$graph),JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_APOS|JSON_HEX_QUOT).'</script>'.PHP_EOL; }
        });
    } else {
        add_filter($provider==='yoast'?'wpseo_schema_graph':'rank_math/json_ld',$merge,99);
    }
}

add_action('wp', static function() {
    if (!is_singular('page') || is_preview() || is_feed()) { return; }
    $id = get_queried_object_id();
    $key = anka_page_seo_option_key($id);
    $saved = get_option($key);
    if (!$saved && $key !== 'anka_page_seo_'.$id) { $saved = get_option('anka_page_seo_'.$id); }
    $provider = anka_page_seo_provider();
    if (!$provider || !is_array($saved) || !defined('ANKA_PUBLICATION_SITE_ID') || $saved['site_id'] !== ANKA_PUBLICATION_SITE_ID) { return; }
    $f = $saved['fields'];
    anka_page_seo_structured($id,$f,$provider);
    if ($f['description'] !== null) {
        // Older Anka themes print this metadata directly in wp_head. Leave its stored value intact for inherited mode.
        add_filter('get_post_metadata',static function($value,$object_id,$key) use ($id) {
            return doing_action('wp_head') && (int)$object_id===$id && $key==='_anka_meta_description' ? '' : $value;
        },99,3);
    }
    if ($provider === 'wordpress') {
        if ($f['title'] !== null) { add_filter('pre_get_document_title', static fn() => $f['title'], 99); }
        if ($f['description'] !== null) { add_action('wp_head',static function() use ($f) { echo '<meta name="description" content="'.esc_attr($f['description']).'">'.PHP_EOL; }); }
        if ($f['canonical'] !== null) { add_filter('get_canonical_url',static fn($url,$post) => $post->ID === $id ? $f['canonical'] : $url,99,2); }
        if ($f['indexing'] !== null) { add_filter('wp_robots', static function($directives) use ($f) {
            if ($f['indexing'] === 'index' && !get_option('blog_public')) { return $directives; }
            unset($directives['index'],$directives['noindex']);
            $directives[$f['indexing']] = true;
            return $directives;
        },99); }
        return;
    }
    $hooks = $provider === 'yoast'
        ? array('title'=>'wpseo_title','description'=>'wpseo_metadesc','canonical'=>'wpseo_canonical','indexing'=>'wpseo_robots_array')
        : array('title'=>'rank_math/frontend/title','description'=>'rank_math/frontend/description','canonical'=>'rank_math/frontend/canonical','indexing'=>'rank_math/frontend/robots');
    foreach (array('title','description','canonical') as $key) {
        if ($f[$key] !== null) { add_filter($hooks[$key], static fn() => $f[$key],99); }
    }
    if ($f['indexing'] !== null) { add_filter($hooks['indexing'], static function($directives) use ($f) {
        if (!is_array($directives) || ($f['indexing'] === 'index' && !get_option('blog_public'))) { return $directives; }
        $directives['index'] = $f['indexing'];
        return $directives;
    },99); }
});
