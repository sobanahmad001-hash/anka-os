import assert from 'node:assert/strict'
import {websiteNativeSnapshotChecksum as digest} from '../supabase/functions/_shared/websiteNativeDesign.js'

export async function checkExpiredClosure({run,id,site,origin,actor,version}) {
  const php=value=>`json_decode(base64_decode('${Buffer.from(JSON.stringify(value)).toString('base64')}'),true)`
  const inventory=async()=>JSON.parse(await run(`wp_set_current_user(${actor});echo wp_json_encode(anka_publication_inventory());`))
  const before=await inventory()
  const request=id(7000)
  const tuple={protocol:'anka-expired-publication-v1',kind:'publication',actor_id:id(4),project_id:id(3),
    organization_id:id(2),engagement_id:id(5),target_id:id(8),connection_id:id(9),site_id:site,origin,
    request_id:request,command_id:id(7001),review_id:id(7002),review_sha256:'c'.repeat(64),
    created_at:new Date(Date.now()-610000).toISOString(),head:before.head,inventory_sha256:before.inventory_sha256}
  const closure=async(body=tuple,user=actor)=>JSON.parse(await run(`wp_set_current_user(${user});
    $r=new WP_REST_Request('POST','/anka-publish/v1/requests/${request}/close-expired');
    $r->set_body(wp_json_encode(${php(body)}));$r->set_header('content-type','application/json');
    $response=rest_do_request($r);echo wp_json_encode(array($response->get_status(),$response->get_data()));`))
  assert.notEqual((await closure(tuple,0))[0],200)
  for(const changes of [{site_id:id(77)},{head:id(77)},{origin:'https://other.example.test'},
    {inventory_sha256:'0'.repeat(64)},{created_at:new Date().toISOString()},{request_id:id(77)},
    {kind:'rollback'},{unexpected:1},...(version==='7.1.5'?[{project_id:id(77)}]:[])]){
    assert.equal((await closure({...tuple,...changes}))[0],409,Object.keys(changes).join(','))
  }
  // Rehearse every crash boundary. Cleanup here applies only to the isolated fixture.
  for(const [key,value] of [
    ['anka_publication_active_command',{request_id:request}],
    ['anka_publication_active_command',{request_id:id(78)}],
    ['anka_publication_backup_'+request,{retained:true}],['anka_publication_theme_'+request,{retained:true}],
    ...['admitted','executing','succeeded','failed'].map(phase=>['anka_publication_request_'+request,{phase}])
  ]){
    await run(`add_option('${key}',${php(value)},'',false);`)
    assert.equal((await closure())[0],409)
    assert.deepEqual(JSON.parse(await run(`echo wp_json_encode(anka_publication_option_read('${key}'));`)),value)
    await run(`delete_option('${key}');`)
  }
  const [status,proof]=await closure()
  assert.equal(status,200,JSON.stringify(proof))
  assert.equal(proof.status,'failed')
  assert.equal(proof.closure_sha256,await digest(tuple))
  assert.deepEqual(await closure(),[status,proof])
  assert.equal((await closure({...tuple,actor_id:id(77)}))[0],409)
  const unsigned={protocol:'anka-publication-v1',kind:'publication',request_id:request,command_id:tuple.command_id,
    review_sha256:tuple.review_sha256,site_id:site,created_at:tuple.created_at}
  const late={...unsigned,command_sha256:await digest(unsigned)}
  // Exercise a delayed caller that already passed its dispatch-window check.
  const fenced=await run(`wp_set_current_user(${actor});try{anka_publication_journal_claim(${php(late)});echo 'accepted';}
    catch(Throwable $e){echo 'fenced';}`)
  assert.equal(fenced,'fenced')
  const oldBackup=await run(`wp_set_current_user(${actor});try{anka_publication_backup_read(${php(late)});echo 'accepted';}
    catch(Throwable $e){echo 'fenced';}`)
  assert.equal(oldBackup,'fenced')
  const recovered=JSON.parse(await run(`wp_set_current_user(${actor});
    $r=rest_do_request(new WP_REST_Request('GET','/anka-publish/v1/requests/${request}'));echo wp_json_encode($r->get_data());`))
  assert.equal(recovered.closure_sha256,proof.closure_sha256)
  assert.equal(recovered.status,'failed')
  assert.deepEqual(await inventory(),before)
}
