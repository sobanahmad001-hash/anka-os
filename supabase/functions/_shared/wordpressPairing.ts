import {stagingOrigin, uuid} from './websiteStagingContracts.js'
import {boundedResponse, publicAddress} from './websiteStaging.js'

type Options = {env:(name:string)=>string|undefined; fetcher?:typeof fetch; resolver:(host:string)=>Promise<string[]>}
/** Never forward upstream errors or return credentials to the browser. */
export async function exchangeWordPressPair(input:{origin:string;projectId:string;code:string;verifier:string;mode:'production'|'staging'}, {env,fetcher=fetch,resolver}:Options):Promise<{username:string;applicationPassword:string}> {
 try {
  const {projectId,code,verifier,mode}=input, origin=stagingOrigin(input.origin)
  if(!uuid(projectId)||!['production','staging'].includes(mode)||!/^[a-f0-9]{64}$/.test(code)||!/^[a-f0-9]{64}$/.test(verifier))throw Error()
  const allowed=JSON.parse(env(mode==='production'?'WEBSITE_PUBLICATION_ALLOWED_ORIGINS':'WEBSITE_STAGING_ALLOWED_ORIGINS')||'[]')
  if(!Array.isArray(allowed)||!allowed.includes(origin)||typeof resolver!=='function')throw Error()
  const addresses=await resolver(new URL(origin).hostname)
  if(!addresses.length||addresses.some(x=>!publicAddress(x)))throw Error()
  const jwk=JSON.parse(env('WORDPRESS_PAIRING_SIGNING_JWK')||'null')
  if(jwk?.kty!=='OKP'||jwk?.crv!=='Ed25519'||typeof jwk.d!=='string')throw Error()
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'Ed25519'},false,['sign'])
  const body=JSON.stringify({project_id:projectId,code,verifier,mode}),time=String(Math.floor(Date.now()/1000))
  const signature=new Uint8Array(await crypto.subtle.sign('Ed25519',key,new TextEncoder().encode('anka-pair-v1\n'+time+'\n'+origin+'\n'+body)))
  const response=await fetcher(origin+'/wp-json/anka-pair/v1/exchange',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json',Accept:'application/json','X-Anka-Pairing-Time':time,'X-Anka-Pairing-Signature':btoa(String.fromCharCode(...signature))},body})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){await response.body?.cancel();throw Error()}
  const data=JSON.parse(await boundedResponse(response,4096))
  if(data.project_id!==projectId||data.mode!==mode||data.base_url!==origin||typeof data.username!=='string'||!/^anka_pair_[a-f0-9]{32}$/.test(data.username)||! /^[A-Za-z0-9]{24}$/.test(data.application_password||''))throw Error()
  return {username:data.username,applicationPassword:data.application_password}
 }catch{throw Error('Pairing could not be verified. Approve a new connection in WordPress, then retry. No password is returned to the browser.')}
}
