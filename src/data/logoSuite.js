export const logoTitle = 'Logo suite artwork'
export const logoTask = 'Create three distinct, legible vector logo concepts for the exact display name in question. Use the supplied brand vision and mood board. Return only JSON {"logos":[...]}. Each concept has title, reason, color (six-digit hex), type ("serif" or "sans"), and path (one original filled SVG path on a 64 by 64 grid). Use absolute M,L,Q,C,Z commands with spaces between numbers, explicit commands per segment, coordinates between 0 and 64. Close every silhouette with Z. Design three clearly different silhouettes visible at 16px. Keep reasons short; no SVG markup.'

const commands={M:2,L:2,Q:4,C:6,Z:0}
function validMark(path){
 if(typeof path!=='string'||path.length>1024||!/^M[MLQCZ0-9.,\s]+Z$/.test(path))return false
 const tokens=path.match(/[MLQCZ]|\d+(?:\.\d+)?/g)||[]
 let open=false, edges=0
 for(let i=0;i<tokens.length;){
  const cmd=tokens[i++], count=commands[cmd]
  if(count===undefined||(cmd==='M'?open:!open))return false
  const coords=tokens.slice(i,i+count)
  if(coords.length!==count||coords.some(n=>!Number.isFinite(Number(n))||Number(n)>64))return false
  if(cmd==='M'){open=true;edges=0}
  else if(cmd==='Z'){if(edges<2)return false;open=false}
  else edges++
  i+=count
 }
 return !open
}
export function validConcept(c){
 return c&&typeof c.title==='string'&&c.title.trim()&&c.title.length<=100&&typeof c.reason==='string'&&c.reason.length<=450&&/^#[0-9a-f]{6}$/i.test(c.color)&&['sans','serif'].includes(c.type)&&validMark(c.path)
}
export function logoOptions(body){
 try{
  const {logos}=JSON.parse(body.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))
  return Array.isArray(logos)&&logos.length===3&&logos.every(validConcept)&&new Set(logos.map(c=>c.path.replace(/[\s,]/g,''))).size===3?logos:null
 }catch{return null}
}
export const layouts=['Horizontal','Stacked','Mark']
export const inks=['Brand color','Black','White']
const escape=s=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]))
export function logoSvg(name,c,layout='Horizontal',ink='Brand color'){
 if(!validConcept(c)||typeof name!=='string'||!name.trim()||name.length>80||!layouts.includes(layout)||!inks.includes(ink))throw Error('Invalid logo artwork')
 const width=layout==='Mark'?64:Math.max(160,Math.ceil(Array.from(name).length*24)+(layout==='Horizontal'?80:16))
 const height=layout==='Stacked'?110:64
 const color=ink==='White'?'#ffffff':ink==='Black'?'#000000':c.color
 const markOffset=layout==='Stacked'?(width-64)/2:0
 const type=c.type==='serif'?'Georgia,serif':'Arial,sans-serif'
 const label=layout==='Mark'?'':`<text x="${layout==='Stacked'?width/2:76}" y="${layout==='Stacked'?98:43}" text-anchor="${layout==='Stacked'?'middle':'start'}" font-family="${type}" font-size="32" fill="${color}">${escape(name)}</text>`
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${escape(name)}</title><path transform="translate(${markOffset} 0)" fill-rule="evenodd" fill="${color}" d="${c.path}"/>${label}</svg>`
}
export const svgUrl=svg=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
