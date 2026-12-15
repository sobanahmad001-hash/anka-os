// This host process alone can use the test key. No project dependencies are loaded.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {validateRequest,verifyDispatch} from './policy.mjs'

export async function runOnce(child,submit){
  const done=new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.on('close',code=>resolve(code))
  })
  const stdout=createInterface({input:child.stdout,terminal:false})
  let called=false,receipt=null,saved=null
  try {
    for await (const line of stdout){
      assert(line.length<16000)
      const frame=JSON.parse(line)
      if(frame.request){
        assert(!called)
        validateRequest(frame.request)
        called=true
        const response=await submit(frame.request)
        assert.equal(response.status,'completed')
        assert.equal(response.model,frame.request.model)
        assert.equal(response.service_tier,'default')
        assert(typeof response.id==='string'&&response.id.length>0)
        const {input_tokens,output_tokens}=response.usage
        assert(Number.isSafeInteger(input_tokens)&&input_tokens>0)
        assert(Number.isSafeInteger(output_tokens)&&output_tokens>0&&output_tokens<=1024)
        receipt={input_tokens,output_tokens,digest:createHash('sha256').update(response.id).digest('hex').slice(0,16)}
        child.stdin.end(JSON.stringify(response)+'\n')
      }else{
        assert(called&&receipt&&!saved&&frame.saved)
        saved=frame.saved
      }
    }
    assert.equal(await done,0)
    assert.equal(saved?.state,'saved')
    assert.equal(saved.version,1)
    assert.equal(saved.attempts,1)
    assert(Number.isSafeInteger(saved.amount)&&saved.amount>0&&saved.amount<=1000000)
    return {...receipt,microUSD:saved.amount}
  }finally{
    stdout.close()
    if(child.exitCode===null) child.kill()
  }
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  let attempted=false
  try{
    verifyDispatch(process.env)
    const key=process.env.ANKA_LAB_OPENAI_KEY
    delete process.env.ANKA_LAB_OPENAI_KEY
    if(!key?.trim())throw Error('Missing test-only credential')
    const mounts=['qa/anka-lab','tests','supabase/migrations','supabase/functions/sphere-prepare','supabase/functions/_shared']
      .flatMap(p=>['--mount','type=bind,src='+process.cwd()+'/'+p+',dst=/lab/'+p+',readonly'])
    const child=spawn('docker',['run','--rm','-i','--network','none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
      '--user',process.getuid()+':'+process.getgid(),'--memory=2g','--pids-limit=128','--tmpfs','/tmp:rw,nosuid,nodev,size=128m',
      ...mounts,'--workdir','/lab/qa/anka-lab','node:24-bookworm-slim','node','trial/child.mjs'],
      {env:{PATH:process.env.PATH},stdio:['pipe','pipe','ignore']})
    const evidence=await runOnce(child,async data=>{
      assert(!attempted)
      attempted=true
      const result=await fetch('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
        signal:AbortSignal.timeout(85000),body:JSON.stringify(data)})
      if(!result.ok)throw Error('Provider refused the request')
      return result.json()
    })
    const summary=['### Isolated draft verified','One provider call. Draft version 1 reopened, pending review. Replay suppressed.',
      'Input tokens '+evidence.input_tokens+' · Output tokens '+evidence.output_tokens,
      'Estimated cost $'+(evidence.microUSD/1e6).toFixed(6)+' · Receipt fingerprint '+evidence.digest,
      'The draft and temporary database were discarded.'].join('\n\n')
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n')
  }catch{
    console.error(attempted?'An attempt may have been billed. Check provider usage before any new trial. No retry.':'Stopped before submission. Check trial authorization, test key, pricing and lab setup.')
    process.exitCode=1
  }
}
