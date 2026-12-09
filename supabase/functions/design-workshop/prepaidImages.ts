import {normalize as normalizeReceipt} from '../_shared/designMediaAdapter.ts'
import {buildLineupInput,LINEUP_CONTRACTS,mediaKind} from '../_shared/designModelLineup.js'

export function isHiggsfieldStill(request:Record<string,any>){
 return request.provider==='higgsfield'&&request.output_count===1&&mediaKind(request.model_id)==='image'
}
export function prepaidConfigurations(request:Record<string,any>){
 const spec=LINEUP_CONTRACTS[request.model_id]
 const fields=spec?Object.entries(spec.fields).map(([key,field])=>[key,field.options||[request.settings[key]]]):[
  ['resolution',['720p','1080p']],['aspect_ratio',['9:16','16:9','4:3','3:4','1:1','2:3','3:2']],['enhance_prompt',request.model_id.includes('image-to-image')?[true]:[false,true]]
 ]
 let settings:Record<string,any>[]=[{}]
 for(const [key,values] of fields)settings=settings.flatMap(previous=>(values as any[]).map(value=>({...previous,[key as string]:value})))
 return settings.map(value=>({provider_prepaid:true,request:{...request,settings:value}}))
}
export const rejectionMessages:Record<number,string>={400:'Higgsfield rejected the image request.',401:'Higgsfield rejected the API credential.',402:'Higgsfield reported insufficient API balance.',403:'Higgsfield denied this request for the connected account.',404:'Higgsfield did not find this model.',422:'Higgsfield rejected the chosen settings or prompt.',429:'Higgsfield declined this request at its rate limit.'}
export async function submitPrepaidStill(request:Record<string,any>,prompt:string,source:string|null,credential:string,reader:typeof fetch){
 if(!isHiggsfieldStill(request))throw Error('Unsupported prepaid still model')
 const input=LINEUP_CONTRACTS[request.model_id]?buildLineupInput(request.model_id,prompt,request.settings,1):
  {prompt,batch_size:1,...request.settings,...(source?{image_url:source}:{})}
 const result=await reader('https://api.higgsfield.ai/'+request.model_id,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Key '+credential,'Content-Type':'application/json'},body:JSON.stringify(input)})
 if(rejectionMessages[result.status])return {rejected:result.status}
 if(!result.ok)throw Error('Higgsfield acceptance could not be confirmed')
 return normalizeReceipt(await result.json(),undefined,undefined,'image',1)
}
export async function ownerPrepaid(admin:any,actor:string,context:Record<string,any>){
 const {data,error}=await admin.rpc('owner_uses_prepaid_design_images',{p_org:admin.organizationId,p_actor:actor,p_context:context})
 if(error)throw Error('Could not confirm the operator for this image request.')
 return data===true
}
