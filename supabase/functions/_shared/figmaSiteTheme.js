import {WEBSITE_BLOCK_FUNCTIONS} from './websiteBlockBuild.js'
import {websiteNativeSnapshotChecksum} from './websiteNativeDesign.js'
import {sha} from './websiteStaging.js'

export const FIGMA_SITE_TEMPLATE='<!-- wp:template-part {"slug":"header","area":"header"} /--><!-- wp:group {"tagName":"main","anchor":"main"} --><main id="main" class="wp-block-group"><!-- wp:post-content /--></main><!-- /wp:group --><!-- wp:template-part {"slug":"footer","area":"footer"} /-->'

export function figmaThemeSettings(build) {
 const shell={}
 for (const mode of ['desktop','mobile']) {
  const frame=build.frames?.[mode]
  if (!Array.isArray(frame?.children)) return null
  shell[mode]={}
  for (const region of ['header','footer']) {
   const matches=frame.children.filter(n=>n.kind==='group'&&new RegExp('^(?:site |global |shared )?'+region+'$','i').test(String(n.name||'').trim()))
   if(matches.length!==1||!matches[0].children?.length||matches[0]!==frame.children[region==='header'?0:frame.children.length-1])return null
   const hasLink=n=>Boolean(n.href)||n.children?.some(hasLink)
   if(region==='header'&&!hasLink(matches[0]))return null
   shell[mode][region]=matches[0].id
  }
 }
 const textStyle=(node)=>{
  if(node.kind==='paragraph'||node.kind==='heading')return node.style
  for(const child of node.children||[]){const style=textStyle(child);if(style)return style}
  return null
 }
 const frame=build.frames.desktop, text=textStyle(frame)||{}
 const hex=(value,fallback)=>/^#[\da-f]{6}$/i.test(value||'')?value:fallback
 const font=typeof text.fontFamily==='string'&&/^[a-z\d ,_-]{1,80}$/i.test(text.fontFamily)?text.fontFamily:'system-ui, sans-serif'
 return {shell,background:hex(frame.style?.backgroundColor,'#ffffff'),ink:hex(text.color,'#171717'),font}
}

// Work with the exact serialized Gutenberg bytes from the verified WordPress draft.
// Figma text is stored as JSON-escaped entities and cannot introduce a block delimiter.
function layerRanges(blocks,ids){
 const ranges=new Map(),stack=[]
 for(const m of blocks.matchAll(/<!-- (\/?)wp:anka\/figma-layer(?: (\{[^\n]*?\}))? -->/g)){
  if(!m[1]){stack.push({id:JSON.parse(m[2]).nodeId,start:m.index});continue}
  const entry=stack.pop()
  if(!entry)throw Error('Malformed Figma layer in stored WordPress page')
  if(ids.has(entry.id)){
   if(ranges.has(entry.id))throw Error('Ambiguous shared Figma section')
   ranges.set(entry.id,{start:entry.start,end:m.index+m[0].length})
  }
 }
 if(stack.length||ranges.size!==ids.size)throw Error('Reopen the reviewed header and footer layers')
 return ranges
}

const group=(cls,inside)=>'<!-- wp:group '+JSON.stringify({className:cls})+' --><div class="wp-block-group '+cls+'">'+inside+'</div><!-- /wp:group -->'
const bytes=text=>new TextEncoder().encode(text)
export async function figmaSiteCandidate(manifest){
 const settings=manifest.figma_theme
 if(!settings)throw Error('Name one Header and Footer group on each Figma frame and include a navigation link in each Header.')
 const {shell,background,ink,font}=settings,blocks=manifest.page.post_content
 const ids=new Set([shell.desktop.header,shell.desktop.footer,shell.mobile.header,shell.mobile.footer])
 if(ids.size!==4)throw Error('Four distinct shared Figma sections are required')
 const ranges=layerRanges(blocks,ids)
 let body=blocks
 for(const {start,end} of [...ranges.values()].sort((a,b)=>b.start-a.start))body=body.slice(0,start)+body.slice(end)
 const root=/^(<!-- wp:group \{"className":"anka-native-page anka-figma-page)("\} -->\s*<div class="wp-block-group anka-native-page anka-figma-page)(">)/
 if(!root.test(body))throw Error('Reopen the reviewed Figma page root')
 body=body.replace(root,'$1 anka-figma-site-body$2 anka-figma-site-body$3')
 function part(region){
  return group('anka-project-shell anka-figma-page',['desktop','mobile'].map(mode=>{
   const r=ranges.get(shell[mode][region])
   let i=0
   // Equivalent instances on other pages produce the same shared template-part identity.
   const content=blocks.slice(r.start,r.end).replace(/"nodeId":"(?:\d+:\d+|I\d+:\d+(?:;\d+:\d+)+)"/g,()=>'"nodeId":"0:'+ ++i+'"')
   return group('anka-figma-'+mode,content)
  }).join(''))
 }
 const css='/*\nTheme Name: Anka Project Website\nVersion: 1.0.0\nRequires PHP: 8.3\n*/\n'+
  'body{margin:0}.anka-figma-page{overflow-wrap:anywhere;line-height:normal}.anka-figma-page .anka-figma-mobile{display:none}.anka-figma-page img,.anka-figma-page video{display:block;max-width:100%;height:auto}.anka-figma-page :is(p,h1,h2,h3,h4,h5,h6,figure){margin:0}.anka-figma-page a{color:inherit}@media(max-width:767px){.anka-figma-page .anka-figma-desktop{display:none}.anka-figma-page .anka-figma-mobile{display:block}}'
 const files={'functions.php':WEBSITE_BLOCK_FUNCTIONS,'parts/footer.html':part('footer'),'parts/header.html':part('header'),'templates/index.html':FIGMA_SITE_TEMPLATE,
  'style.css':css,'theme.json':JSON.stringify({version:3,settings:{appearanceTools:true,color:{palette:[{slug:'background',name:'Background',color:background},{slug:'text',name:'Text',color:ink}]}},
    styles:{color:{background,text:ink},typography:{fontFamily:font}},templateParts:[{name:'header',area:'header',title:'Site header'},{name:'footer',area:'footer',title:'Site footer'}]})}
 const file_hashes=Object.fromEntries(await Promise.all(Object.entries(files).map(async([k,value])=>[k,await sha(bytes(value))])))
 return {body,theme:{files,file_hashes,theme_sha256:await websiteNativeSnapshotChecksum(files)}}
}
