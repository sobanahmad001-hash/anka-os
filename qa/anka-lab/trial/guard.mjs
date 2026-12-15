import {verifyDispatch,verifyProtection} from './policy.mjs'
verifyDispatch(process.env)
const path='https://api.github.com/repos/'+process.env.GITHUB_REPOSITORY+'/environments/anka-lab'
async function read(url) {
  const response=await fetch(url,{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(10000),redirect:'error'})
  if(!response.ok)throw Error('Unable to verify the public anka-lab environment configuration. HTTP '+response.status)
  return response.json()
}
verifyProtection(await read(path),await read(path+'/deployment-branch-policies'),process.env.GITHUB_REPOSITORY_OWNER)
console.log('Owner review and main-only deployment policy verified.')
