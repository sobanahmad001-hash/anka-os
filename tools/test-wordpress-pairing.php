<?php
// Isolated receiver tests: no WordPress database, network, customer account or credential.
define('ABSPATH',__DIR__);$keypair=sodium_crypto_sign_keypair();$testSecret=sodium_crypto_sign_secretkey($keypair);
define('ANKA_PUBLICATION_ENABLED',true);define('ANKA_PUBLICATION_SITE_ID','11111111-1111-4111-8111-111111111111');define('ANKA_STAGING_SITE_ID',ANKA_PUBLICATION_SITE_ID);
$mode='staging';$owner=true;$admin=true;$nonce=true;$issued=0;$roleExtra=false;$rows=array();$users=array();
class DB {public $options='options';function prepare($query,...$args){return array($query,$args);}function query($q){global $rows;list($query,$args)=$q;if(isset($rows[$args[0]]))return 0;$rows[$args[0]]=$args[1];return 1;}function get_var($q){global $rows;return $rows[$q[1][0]]??null;}}
$wpdb=new DB();
function maybe_serialize($v){return serialize($v);}function maybe_unserialize($v){return unserialize($v);}
function add_action(...$a){} function untrailingslashit($v){return rtrim($v,'/');}function home_url(){return 'https://pair.example.com';}function is_ssl(){return true;}function wp_get_environment_type(){global $mode;return $mode;}
function anka_publication_identity(){}function anka_stage_identity(){}
function current_user_can($v){global $admin;return $admin;}function user_can($id,$cap){global $owner;return $owner;}
function get_role($r){global $roleExtra;return (object)array('capabilities'=>array('read'=>true,($r==='anka_staging_agent'?'anka_stage_packages':'anka_publish_packages')=>true)+($roleExtra?array('manage_options'=>true):array()));}
function get_user_by($kind,$v){global $users;foreach($users as $u){if(($kind==='id'?$u->ID:$u->user_login)===$v)return $u;}return false;}
function wp_insert_user($v){global $users;$r=$v['role'];$id=count($users)+2;$users[]=(object)array('ID'=>$id,'user_login'=>$v['user_login'],'roles'=>array($r),'allcaps'=>array('read'=>true,($r==='anka_staging_agent'?'anka_stage_packages':'anka_publish_packages')=>true,$r=>true));return $id;}
function wp_generate_password(...$a){return 'fixture-only';}function wp_is_application_passwords_available_for_user($u){return true;}
class WP_Error{function __construct(...$a){}}function is_wp_error($r){return $r instanceof WP_Error;}
class WP_REST_Response {public $data;function __construct($d,$s){$this->data=$d;}function header(...$a){}}
class WP_Application_Passwords {static function create_new_application_password($id,$args){global $issued;$issued++;return array(str_repeat('x',24),array());}}
class PairRequest{public $body,$key;function __construct($b,$k=true){$this->body=$b;$this->key=$k;}function get_body(){return json_encode($this->body);}function get_json_params(){return $this->body;}function get_header($n){global $testSecret;return $n==='x-anka-pairing-time'?(string)time():base64_encode(sodium_crypto_sign_detached("anka-pair-v1\n".time()."\nhttps://pair.example.com\n".$this->get_body(),$this->key?$testSecret:str_repeat('z',64)));}}
function wp_die($m){throw new Exception($m);}function nocache_headers(){}function wp_unslash($v){return $v;}function check_admin_referer($v){global $nonce;if(!$nonce)throw new Exception('bad nonce');}function get_current_user_id(){return 1;}function esc_html($v){return htmlspecialchars($v);}function wp_nonce_field($v){}
$tmp=sys_get_temp_dir().'/anka-pair-test-'.bin2hex(random_bytes(8));mkdir($tmp);copy(__DIR__.'/../wordpress/anka-pairing/anka-pairing.php',$tmp.'/anka-pairing.php');file_put_contents($tmp.'/trusted-client.php','<?php return '.var_export(base64_encode(sodium_crypto_sign_publickey($keypair)),true).';');register_shutdown_function(static function()use($tmp){unlink($tmp.'/trusted-client.php');unlink($tmp.'/anka-pairing.php');rmdir($tmp);});require $tmp.'/anka-pairing.php';
function check($v,$m){if(!$v)throw new Exception($m);$GLOBALS['passed'][]=$m;}
function pending($n,$m='staging'){$v=hash('sha256','verifier'.$n);$b=array('project_id'=>ANKA_STAGING_SITE_ID,'mode'=>$m,'code'=>hash('sha256','code'.$n),'verifier'=>$v);anka_pair_pending(array('project_id'=>$b['project_id'],'mode'=>$m,'code'=>$b['code'],'challenge'=>hash('sha256',$v)));return $b;}
function approve($b){$_GET=array('project_id'=>$b['project_id'],'mode'=>$b['mode'],'code'=>$b['code'],'challenge'=>hash('sha256',$b['verifier']));$_POST=array('approve'=>'yes');$_SERVER['REQUEST_METHOD']='POST';ob_start();anka_pair_admin();ob_end_clean();}
function call_pair($b,$k=true){return anka_pair_exchange(new PairRequest($b,$k));}
$b=pending(1);check(is_wp_error(call_pair($b)),'unapproved proof denied');approve($b);check(is_wp_error(call_pair($b,'')),'browser without server trust denied');
$wrong=$b;$wrong['verifier']=str_repeat('f',64);check(is_wp_error(call_pair($wrong)),'wrong verifier denied');
$changed=array('project_id'=>$b['project_id'],'mode'=>$b['mode'],'code'=>$b['code'],'challenge'=>str_repeat('e',64));try{anka_pair_pending($changed);throw new Exception('overwrite allowed');}catch(Exception $e){check($e->getMessage()!=='overwrite allowed','original challenge is immutable');}
$wrong=$b;$wrong['project_id']='22222222-2222-4222-8222-222222222222';check(is_wp_error(call_pair($wrong)),'cross-project proof denied');
$r=call_pair($b);check($r instanceof WP_REST_Response&&$r->data['application_password']===str_repeat('x',24),'approved exchange yields server credential');check(is_wp_error(call_pair($b))&&$issued===1,'replay never issues another password');
$b=pending(2);approve($b);$rows[anka_pair_key($b['code'])]=serialize(array('identity'=>anka_pair_read(anka_pair_key($b['code']))['identity'],'expires'=>time()-1));check(is_wp_error(call_pair($b)),'expired proof denied');
$b=pending(3);approve($b);$owner=false;check(is_wp_error(call_pair($b)),'revoked owner denied');$owner=true;
$b=pending(4);$nonce=false;approve($b);check(is_wp_error(call_pair($b)),'invalid consent nonce denied');$nonce=true;
$b=pending(5);approve($b);$roleExtra=true;check(is_wp_error(call_pair($b)),'elevated receiver role denied');$roleExtra=false;
$b=pending(6);approve($b);$wrong=$b;$wrong['mode']='production';check(is_wp_error(call_pair($wrong)),'production proof cannot run on staging');
$mode='production';$b=pending(7,'production');approve($b);$r=call_pair($b);check($r instanceof WP_REST_Response&&$r->data['mode']==='production','separate production receiver exchange');check($users[0]->user_login!==$users[1]->user_login,'mode uses separate receiver accounts');
foreach($passed as $m)echo "PASS $m\n";
