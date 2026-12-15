<?php
/**
 * Plugin Name: Anka WordPress Connector
 * Description: Site-owner consent, isolated staging previews and separately reviewed live drafts/publication.
 * Version: 1.0.3
 */
if(!defined('ABSPATH')) { exit; }
function anka_connector_site_id($mode) {
 $key='anka_connector_'.$mode.'_site_id';$id=get_option($key);
 if(!$id){add_option($key,wp_generate_uuid4(),'','no');$id=get_option($key);}return $id;
}
// Respect operator-defined identities. An installation is exactly one environment.
$anka_connector_modules=array();
if(wp_get_environment_type()==='staging') {
 if(!defined('ANKA_STAGING_SITE_ID'))define('ANKA_STAGING_SITE_ID',anka_connector_site_id('staging'));
 $anka_connector_modules[]=__DIR__.'/anka-staging/anka-staging.php';
}elseif(wp_get_environment_type()==='production') {
 if(!defined('ANKA_PUBLICATION_SITE_ID'))define('ANKA_PUBLICATION_SITE_ID',anka_connector_site_id('production'));
 if(!defined('ANKA_PUBLICATION_ENABLED'))define('ANKA_PUBLICATION_ENABLED',true);
 $anka_connector_modules[]=__DIR__.'/anka-publication/anka-publication.php';
}
$anka_connector_modules[]=__DIR__.'/anka-drafts/anka-drafts.php';
$anka_connector_modules[]=__DIR__.'/anka-pairing/anka-pairing.php';
foreach($anka_connector_modules as $anka_connector_module)require_once $anka_connector_module;
// Included modules are not independently activated by WordPress. Forward their
// real activation hooks so draft journals and future receiver setup are retained.
register_activation_hook(__FILE__,static function($network_wide=false)use($anka_connector_modules){
 foreach($anka_connector_modules as $module)do_action('activate_'.plugin_basename($module),$network_wide);
});
