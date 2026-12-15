// Runs in the offline container. No model credential is available to this process.
import {createInterface} from 'node:readline'
import {worker} from '../run.mjs'
import {start,bootstrap,scenario,tests} from '../database.mjs'
import {runLab} from '../suite.mjs'
import {pricing} from './policy.mjs'

globalThis.fetch=()=>{throw Error('Network disabled')}
const incoming=createInterface({input:process.stdin,terminal:false})
const lines=incoming[Symbol.asyncIterator]()
try {
  const submit=async data=>{
    process.stdout.write(JSON.stringify({request:data})+'\n')
    const response=await lines.next()
    if(response.done)throw Error('No receipt')
    return Response.json(JSON.parse(response.value))
  }
  let saved
  await runLab({db:await start(),handle:await worker(),bootstrap,scenario,tests,provider:{pricing,submit},
    report:(_,r)=>{saved={attempts:r.attempts,state:r.state,version:r.version,amount:Number(r.amount)}}})
  process.stdout.write(JSON.stringify({saved})+'\n')
} catch {
  process.exitCode=1
} finally {incoming.close();process.stdin.destroy()}
