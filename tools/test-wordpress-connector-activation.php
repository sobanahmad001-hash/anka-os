<?php
// Execute against an extracted disposable ZIP, once per environment. No real WordPress writes.
define('ABSPATH',__DIR__);
$environment=$argv[2]??'production';$hooks=array();$roles=array();$queries=array();$options=array();$routes=array();
function wp_get_environment_type(){return $GLOBALS['environment'];}
function get_option($k){return $GLOBALS['options'][$k]??false;}
function add_option($k,$v,...$rest){$GLOBALS['options'][$k]=$v;}
function wp_generate_uuid4(){return '11111111-1111-4111-8111-111111111111';}
function plugin_basename($path){return str_replace('\\','/',$path);}
function add_action($name,$callback,...$rest){$GLOBALS['hooks'][$name][]=$callback;}
function add_filter(...$args){}
function register_activation_hook($path,$callback){add_action('activate_'.plugin_basename($path),$callback);}
function do_action($name,...$args){foreach($GLOBALS['hooks'][$name]??array() as $callback)call_user_func_array($callback,$args);}
function add_role($name,$label,$caps){$GLOBALS['roles'][$name]=$caps;}
function register_rest_route($namespace,$route,$args){$GLOBALS['routes'][$namespace.$route]=$args;}
class ConnectorDB {public $prefix='fixture_';function query($sql){$GLOBALS['queries'][]=$sql;return true;}}
$wpdb=new ConnectorDB();
$entry=$argv[1];require $entry;do_action('activate_'.plugin_basename($entry),false);do_action('rest_api_init');
function checked($v,$message){if(!$v)throw new Exception($message);echo "PASS $message\n";}
$expected=$environment==='production'?'anka_publication_agent':'anka_staging_agent';
checked(count($roles)===1&&isset($roles[$expected]),$environment.' activates only its matching receiver role');
checked(count($queries)===2&&str_contains($queries[0],'anka_draft_bindings')&&str_contains($queries[1],'anka_draft_receipts'),'draft journal activation hooks run exactly once');
checked(function_exists('anka_private_draft_request'),'paired-draft entry point loaded from package');
checked(isset($routes['anka-pair/v1/exchange']),'pairing exchange registered');
checked(isset($routes['anka-publish/v1/private-draft'])===($environment==='production'),'private-draft bootstrap route belongs only to production receiver');
checked(count($options)===1,'one stable environment-specific site identity provisioned');
