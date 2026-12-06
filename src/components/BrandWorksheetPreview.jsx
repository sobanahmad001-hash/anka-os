import {validConcept, logoSvg, svgUrl} from '../data/logoSuite.js'
import './brandAssetPreview.css'

export function replyIconPath(body) {
  return body.match(/(?:^|\n)#{0,6}\s*Example icon path\s*\n+(?:`{1,3}\s*)?(M[MLQCZ0-9., \t]+Z)/i)?.[1]
}

function IconSpecimen({path}) {
  const icon = {title:'Example icon',reason:'Graphic system sample',color:'#253646',type:'sans',path}
  if (!validConcept(icon)) return null
  const url = svgUrl(logoSvg(icon.title,icon,'Mark'))
  return <figure className="brand-icon-specimen"><div>{[64,32,16].map(size=><span key={size}><img width={size} height={size} alt={size===64?'Example icon':''} src={url}/><small>{size} px</small></span>)}</div><figcaption><a download="brand-icon.svg" href={url}>Download example SVG</a></figcaption></figure>
}

function CropStudies() {
  return <figure className="brand-crops"><div>{['Landscape','Portrait'].map((label,i)=><div key={label}><svg role="img" aria-label={label+' framing diagram'} viewBox={i?'32 0 54 84':'0 0 144 84'} preserveAspectRatio="xMidYMid meet"><rect width="144" height="84" fill="#ebe6dd"/><path d="M0 52L42 19H112V65H0Z" fill="#bab3a6"/><path d="M39 67V24H88V67Z" fill="#f4efe6"/><path d="M53 64V34H76V64Z" fill="#46565c"/><path d="M0 65H144V84H0Z" fill="#cbc5ba"/><path d="M53 65L26 84M76 65L86 84" stroke="#8b877f" fill="none"/></svg><small>{label}</small></div>)}</div><figcaption>Framing study · one subject across two crops</figcaption></figure>
}

export default function BrandWorksheetPreview({kind,fields={},name}) {
  if(kind==='brand_graphics') return <IconSpecimen path={fields['Example icon path']}/>
  if(!Object.values(fields).some(Boolean)) return null
  if(kind==='brand_imagery') return <CropStudies/>
  const guide=kind==='visual_identity_guide'
  if(!guide && kind!=='color_type') return null
  const text=guide?fields['Colors and typography']:fields.Palette
  const colors=[...new Set(text?.match(/#[\da-f]{6}\b/gi)||[])]
  const typography=(guide?text:fields.Typography)||''
  const fonts=[...typography.matchAll(/(?:[“"]([A-Za-z][A-Za-z 0-9-]{1,48})[”"]|(?:proposes?|headings?:|body(?: and interface)?:| and )\s*([A-Z][A-Za-z 0-9-]{1,38}?)(?=\s*[(,]))/g)].map(m=>(m[1]||m[2]).trim())
  return <figure className="brand-sample"><div className="brand-swatches">{colors.map(c=><div key={c}><i style={{backgroundColor:c}}/><small>{c}</small></div>)}</div><div className="brand-type-specimen"><small>{guide?'Website application':'Type specimen'}</small><strong style={{fontFamily:fonts[0]?'"'+fonts[0]+'", Georgia, serif':'Georgia, serif'}}>{name||'Brand identity'}</strong><span style={{fontFamily:fonts[1]?'"'+fonts[1]+'", system-ui':'system-ui'}}>The quick brown fox jumps over the lazy dog.</span>{guide&&<hr style={{borderColor:colors.at(-1)}}/>}</div></figure>
}
