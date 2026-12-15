import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {bootstrap,tests,scenario,start} from './database.mjs'
import {runLab,cases} from './suite.mjs'
export async function worker(){
  const result=await build({entryPoints:[fileURLToPath(new URL('../../supabase/functions/sphere-prepare/index.ts',import.meta.url))],
    bundle:true,platform:'node',format:'esm',write:false})
  return (await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'))).handle
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  globalThis.fetch=()=>{throw Error('Networking is disabled')}
  try{
    const report=(name,r)=>console.log('PASS '+(cases[name.split('/')[1]]||name)+' · '+r.state)
    await runLab({db:await start(),handle:await worker(),bootstrap,tests,scenario,report})
    console.log('PASS Temporary database discarded. Simulated provider only.')
  }catch(e){console.error(String(e.message).slice(0,170));process.exitCode=1}
}
