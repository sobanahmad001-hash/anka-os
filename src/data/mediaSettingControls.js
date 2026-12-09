import {configurationKey} from './designMediaReadiness.js'

const names={aspect_ratio:'Size / aspect ratio',size:'Size / aspect ratio',resolution:'Resolution',quality:'Quality',duration:'Duration (seconds)',duration_seconds:'Duration (seconds)',generate_audio:'Audio',sound:'Audio',output_count:'Outputs'}
const equal=(a,b)=>configurationKey({settings:a,output_count:1})===configurationKey({settings:b,output_count:1})
export function mediaSettingFields(configurations,selection){
 const fields=[...new Set(configurations.flatMap(c=>Object.keys(c.request.settings)))].filter(k=>names[k])
 return fields.map(key=>({key,label:names[key],value:selection?.settings?.[key],options:[...new Set(configurations.map(c=>c.request.settings[key]))].filter(v=>v!==undefined).map(value=>({value,compatible:configurations.some(c=>equal(c.request.settings,{...selection.settings,[key]:value})&&c.request.output_count===selection.output_count)}))}))
}
export function selectMediaSetting(configurations,selection,key,value){
 const settings={...selection.settings,[key]:value}
 return configurations.find(c=>configurationKey(c.request)===configurationKey({settings,output_count:selection.output_count}))?.request||null
}
export function mediaDimensions(settings){
 const size=/^(\d+)x(\d+)$/.exec(settings?.size||'')
 if(size)return {width:Number(size[1]),height:Number(size[2])}
 // Provider tiers such as 1k/720p and adaptive ratios are not exact pixel receipts.
 return null
}
export function mediaSizeSummary(settings){
 const pixels=mediaDimensions(settings)
 return pixels?`${pixels.width} × ${pixels.height} px`:'Exact pixel dimensions are confirmed on the saved output.'
}
export function mediaSettingValue(value){return typeof value==='boolean'?(value?'On':'Off'):String(value)}
export function restoreMediaSelection(choices,saved,previous,accept){
 const preferred=previous||saved
 const match=choices.find(c=>accept(c)&&c.selection.model_id===preferred?.model_id&&c.selection.provider===preferred?.provider&&(!preferred.connector_connection_id||c.selection.connector_connection_id===preferred.connector_connection_id))
 if(match&&preferred?.settings)return {...match.selection,settings:preferred.settings,output_count:preferred.output_count}
 // A refresh never silently replaces a selected model or its exact settings.
 if(previous)return previous
 return preferred?null:choices.find(accept)?.selection||null
}
