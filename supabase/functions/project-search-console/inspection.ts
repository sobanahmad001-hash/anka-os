export function inProperty(page:string,site:string){
 try{
  const url=new URL(page)
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash)return false
  if(site.startsWith('sc-domain:')){const domain=site.slice(10).toLowerCase();return !!domain&&(url.hostname===domain||url.hostname.endsWith('.'+domain))}
  const prefix=new URL(site)
  return url.origin===prefix.origin&&url.href.startsWith(prefix.href)
 }catch{return false}
}
export async function inspectUrl(site:string,url:string,token:string,get=fetch){
 if(!inProperty(url,site))return {state:'failed',error:'Page URL is outside the bound Search Console property.'}
 const response=await get('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({inspectionUrl:url,siteUrl:site,languageCode:'en-US'}),redirect:'error',signal:AbortSignal.timeout(25000)})
 if(!response.ok)return {state:'failed',error:'Google URL Inspection returned HTTP '+response.status+'.'}
 const data=(await response.json())?.inspectionResult,index=data?.indexStatusResult
 if(!index||typeof index!=='object')return {state:'failed',error:'Google returned no index status result.'}
 const result:Record<string,string>={state:'ready'}
 for(const key of ['verdict','coverageState','robotsTxtState','indexingState','lastCrawlTime','pageFetchState','googleCanonical','userCanonical','crawledAs']){
  if(typeof index[key]==='string')result[key]=index[key].slice(0,2048)
 }
 if(!['PASS','PARTIAL','FAIL','NEUTRAL','VERDICT_UNSPECIFIED'].includes(result.verdict))result.verdict='VERDICT_UNSPECIFIED'
 if(typeof data.inspectionResultLink==='string'&&data.inspectionResultLink.startsWith('https://search.google.com/'))result.link=data.inspectionResultLink.slice(0,2048)
 return result
}
