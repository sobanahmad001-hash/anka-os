import test from 'node:test'
import assert from 'node:assert/strict'
import {figmaThemeSettings,figmaSiteCandidate} from '../../supabase/functions/_shared/figmaSiteTheme.js'
import {WEBSITE_BLOCK_FUNCTIONS} from '../../supabase/functions/_shared/websiteBlockBuild.js'
import {PUBLICATION_TEMPLATE} from '../../supabase/functions/_shared/websitePublicationBundle.js'

function fixture(seed){
 const layer=(i,name,children=[],extra={})=>({id:extra.href?'I'+seed+':401;108:'+i:seed+':'+i,name,kind:'group',children,style:{},...extra})
 function frame(n){
  return layer(n,'Page',[
   layer(n+1,'Header',[layer(n+2,'Contact link',[],{kind:'paragraph',text:'Get in touch',href:'/contact/',style:{fontFamily:'Arial',color:'#123456'}})]),
   layer(n+3,'Body',[],{kind:'heading',text:'Approved page copy'}),
   layer(n+4,'Footer',[layer(n+5,'Footer text',[],{kind:'paragraph',text:'Reviewed phone number'})]),
  ],{style:{backgroundColor:'#f1f2f3'}})
 }
 const frames={desktop:frame(10),mobile:frame(20)}
 function blocks(n){
  const attributes={nodeId:n.id,kind:n.kind,...(n.text?{text:n.text}:{}),...(n.href?{href:n.href}:{})}
  return '<!-- wp:anka/figma-layer '+JSON.stringify(attributes)+' -->'+n.children.map(blocks).join('')+'<!-- /wp:anka/figma-layer -->'
 }
 const root='anka-native-page anka-figma-page'
 return {frames,manifest:{figma_theme:figmaThemeSettings({frames}),page:{post_content:'<!-- wp:group {"className":"'+root+'"} -->\n<div class="wp-block-group '+root+'">'+blocks(frames.desktop)+blocks(frames.mobile)+'</div><!-- /wp:group -->'}}}
}
test('project theme reuses approved shared navigation/footer and preserves editable page copy',async()=>{
 const a=fixture(1),b=fixture(2),candidate=await figmaSiteCandidate(a.manifest)
 assert.equal(candidate.theme.files['functions.php'],WEBSITE_BLOCK_FUNCTIONS)
 assert.equal(candidate.theme.files['templates/index.html'],PUBLICATION_TEMPLATE)
 assert.equal(Object.keys(candidate.theme.files).length,6)
 assert.ok(candidate.theme.files['parts/header.html'].includes('/contact/'))
 assert.ok(candidate.theme.files['parts/footer.html'].includes('Reviewed phone number'))
 assert.ok(candidate.body.includes('Approved page copy'))
 const copy='Approved copy mentioning anka-native-page anka-figma-page'
 const withLiteral={...a.manifest,page:{post_content:a.manifest.page.post_content.replace('Approved page copy',copy)}}
 assert.ok((await figmaSiteCandidate(withLiteral)).body.includes(copy))
 assert.ok(!candidate.body.includes('Get in touch')&&!candidate.body.includes('Reviewed phone number'))
 assert.equal(candidate.theme.theme_sha256,(await figmaSiteCandidate(b.manifest)).theme.theme_sha256)
 assert.equal(a.manifest.figma_theme.ink,'#123456')
 a.frames.desktop.children[0].name='Other'
 assert.equal(figmaThemeSettings(a),null)
 await assert.rejects(figmaSiteCandidate({...a.manifest,page:{post_content:'a different draft'}}))
})
