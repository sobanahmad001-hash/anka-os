import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeWebsiteDesignEdit,updateWebsiteDesignSection} from '../../supabase/functions/_shared/websiteDesignVersions.js'
const source=()=>({content:{sections:[{key:'hero',heading:'Manual title',paragraphs:['Original'],items:[]},{key:'contact',heading:'Contact'}]},layout:{sections:[{source_key:'hero',media_key:'photo',desktop:{columns:2},effects:{hero:'immersive',sticky:true,hover:'lift',reveal:true}},{source_key:'contact',media_key:null}]},media:[{key:'photo',kind:'photo_placement',description:'Approved direction'}]})
test('AI cannot replace protected copy, responsive layout, interaction or image direction',()=>{
 const base=source(),ai=source();ai.content.sections[0].heading='AI overwrite';ai.layout.sections[0].desktop.columns=1;ai.media[0].description='Different';ai.content.sections[1].heading='Updated contact'
 const result=mergeWebsiteDesignEdit(ai,base,['hero'])
 assert.deepEqual(result.content.sections[0],base.content.sections[0]);assert.deepEqual(result.layout.sections[0],base.layout.sections[0]);assert.deepEqual(result.media,base.media);assert.equal(result.content.sections[1].heading,'Updated contact');assert.equal(ai.content.sections[0].heading,'AI overwrite')
})
test('removed protected sections are restored in original order',()=>{const base=source(),ai=source();ai.content.sections.shift();ai.layout.sections.shift();ai.media=[];assert.deepEqual(mergeWebsiteDesignEdit(ai,base,['hero']),base)})
test('manual edit leaves original version immutable and excludes identity fields',()=>{const base=source();const next=updateWebsiteDesignSection(base,'hero',{heading:'Edited',key:'foreign',desktop:{columns:1}});assert.equal(base.content.sections[0].heading,'Manual title');assert.equal(next.content.sections[0].key,'hero');assert.equal(next.content.sections[0].heading,'Edited');assert.throws(()=>updateWebsiteDesignSection(base,'unknown',{}));assert.throws(()=>mergeWebsiteDesignEdit(base,base,['unknown']))})
