import assert from 'node:assert/strict'
export const pricing=Object.freeze({
  provider:'openai', model_id:'gpt-6-luna',
  source_url:'https://developers.openai.com/api/docs/pricing',
  verified_at:'2026-12-15T18:57:00Z',
  input_usd_per_million:0.10, cached_input_usd_per_million:0.01,
  cache_write_usd_per_million:0.125, output_usd_per_million:0.50
})
export function verifyProtection(env,branches,owner){
  assert.equal(env.name,'anka-lab')
  const required=env.protection_rules.find(r=>r.type==='required_reviewers')
  assert.equal(required?.reviewers?.length,1)
  assert.equal(required.reviewers[0].type,'User')
  assert.equal(required.reviewers[0].reviewer.login,owner)
  assert.equal(env.deployment_branch_policy.custom_branch_policies,true)
  assert.equal(branches.total_count,1)
  assert.equal(branches.branch_policies[0].name,'main')
  assert.equal(branches.branch_policies[0].type,'branch')
}
export function verifyDispatch(env){
  assert.equal(env.GITHUB_EVENT_NAME,'workflow_dispatch')
  assert.equal(env.GITHUB_REF,'refs/heads/main')
  assert.equal(env.GITHUB_RUN_ATTEMPT,'1')
  assert.equal(env.GITHUB_ACTOR,env.GITHUB_REPOSITORY_OWNER)
  assert.equal(env.GITHUB_TRIGGERING_ACTOR,env.GITHUB_REPOSITORY_OWNER)
  assert.equal(env.GITHUB_REPOSITORY,env.GITHUB_REPOSITORY_OWNER+'/anka-os')
  assert.equal(env.ANKA_TRIAL_CONFIRM,'ONE DRAFT')
}
export function validateRequest(data,now=Date.now()){
  const age=now-Date.parse(pricing.verified_at)
  assert(age>=0&&age<=30*86400000,'Pricing needs review')
  assert.deepEqual(Object.keys(data).sort(),['input','instructions','max_output_tokens','metadata','model','reasoning','safety_identifier','service_tier','store','tools'])
  assert.equal(data.model,pricing.model_id)
  assert.deepEqual(data.reasoning,{effort:'low'})
  assert.equal(data.service_tier,'default')
  assert.equal(data.store,false)
  assert.deepEqual(data.tools,[])
  assert.equal(data.max_output_tokens,1024)
  assert.equal(typeof data.instructions,'string')
  assert.equal(typeof data.input,'string')
  assert(Buffer.byteLength(JSON.stringify(data))<=8192)
  assert.match(data.safety_identifier,/^[a-f0-9]{64}$/)
  assert.deepEqual(Object.keys(data.metadata),['anka_claim_id'])
  assert.match(data.metadata.anka_claim_id,/^[a-f0-9-]{36}$/)
  const input=JSON.parse(data.input)
  assert.equal(input.project,'Juniper Fold')
  assert.equal(input.title,'Introduction to paper folding')
  assert.equal(input.kind,'project_task')
  assert.equal(input.engagement_brand,null)
  assert(input.brand.includes('fictional paper craft studio')&&input.brief.includes('small paper bird'))
  const rate=Math.max(pricing.input_usd_per_million,pricing.cache_write_usd_per_million,pricing.cached_input_usd_per_million)
  assert(Math.ceil((8192+4096)*rate+1024*pricing.output_usd_per_million)<=1_000_000)
}
