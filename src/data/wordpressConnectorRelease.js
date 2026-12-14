// Public release metadata only. Signing credentials must never be VITE variables.
export function wordpressConnectorRelease(env={}) {
 const version=env.VITE_WORDPRESS_CONNECTOR_VERSION,url=env.VITE_WORDPRESS_CONNECTOR_DOWNLOAD_URL
 if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version)||typeof url!=='string')return null
 try {
  const parsed=new URL(url),path=decodeURIComponent(parsed.pathname)
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash||!path.toLowerCase().endsWith('.zip')||/fixture|localhost|\.test(?:\/|$)/i.test(parsed.hostname+path)||!path.includes(version))return null
  return Object.freeze({version,url:parsed.href})
 }catch{return null}
}
