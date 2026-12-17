import test from 'node:test'
import assert from 'node:assert/strict'
import {addFiles,uploadFiles} from './workshopFiles.js'

test('Workshop selects bounded reference files locally and fails closed',()=>{
 const one=new File(['ok'],'notes.MD')
 assert.equal(addFiles([],[one])[0].contentType,'text/markdown')
 for(const files of [[one,one,one,one],[new File([],'empty.txt')],[new File(['x'],'unsafe.html')],
   [{name:'large.pdf',size:10485761}],[new File(['x'],'folder/test.txt')]]){
   assert.throws(()=>addFiles([],files))
 }
})

test('uploads preserve audience, retry partial progress and skip a closed thread',async()=>{
 const files=addFiles([],[new File(['123'],'first.png'),new File(['a'],'second.pdf')])
 const uploaded=new Set(),calls=[]
 const client={storage:{from(bucket){
   assert.equal(bucket,'sphere-workshop-files')
   return {async upload(path,body,options){
     assert.equal(options.upsert,false)
     assert.equal(body.type,options.contentType)
     calls.push(path)
     return {error:calls.length===2}
   }}
 }}}
 const send=(action,active=true)=>uploadFiles(client,files,'project','actor',action,uploaded,()=>active)
 await assert.rejects(send('prepare'),/second.pdf/)
 const manifest=await send('prepare')
 assert.equal(calls.length,3)
 assert.equal(calls[1],calls[2])
 assert.ok(calls.every(path=>path.startsWith('project/actor/prepare/')&&!path.includes('.')))
 assert.deepEqual(manifest.map(f=>[f.name,f.bytes]),[['first.png',3],['second.pdf',1]])
 await assert.rejects(send('post',false),/closed/)
 assert.equal(calls.length,3)
 await send('post')
 assert.ok(calls.slice(-2).every(path=>path.startsWith('project/actor/post/')))
})

test('analysis binds the sample set without embedding file bytes into draft signatures',async()=>{
 const {prepareAnalysis}=await import('./workshopFiles.js')
 const selected=addFiles([],[new File(['private content'],'draft.txt')])
 const result=await prepareAnalysis(selected,()=>true)
 assert.deepEqual(result.videos,[])
 assert.match(result.digest,/^[a-f0-9]{64}$/)
 assert.ok(!JSON.stringify(result).includes('private content'))
 await assert.rejects(prepareAnalysis([{file:{size:10485761}}],()=>true),/10 MB total/)
})
