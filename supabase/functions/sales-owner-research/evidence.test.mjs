import test from 'node:test'
import assert from 'node:assert/strict'
import {companySite,adjudicate,excerpts} from './evidence.js'
test('HTTPS only, reject directories, local addresses and credentials',()=>{
 assert.equal(companySite('http://www.ac.example.com/services?a=b'),'https://www.ac.example.com/')
 for(const v of ['https://127.0.0.1','https://u:p@example.com','https://www.facebook.com/abc','https://localhost','file:///etc',''])assert.equal(companySite(v),null)
})
test('Require an exact cited name, role and quote in the supplied page text',()=>{
 const name='Dana Lee'
 function validate(text,role,quote=text,page=0){
  const pages=[{url:'https://company.example.com/about',text,date:'2026-12-11'}]
  return adjudicate({name,quote,role,page},pages,excerpts(pages))
 }
 const line='Dana Lee is the owner of Example AC.'
 assert.deepEqual(validate(line,'owner'),{outcome:'owner_evidence',name,quote:line,url:'https://company.example.com/about',date:'2026-12-11'})
 assert.equal(validate('Dana Lee, Founder','founder').outcome,'founder_only')
 assert.equal(validate('License holder: Dana Lee','licensee').outcome,'licensee_only')
 for(const s of ['Dana Lee, Founder','License holder: Dana Lee','Previous owner Dana Lee','Dana Lee was the owner','Dana Lee is not the owner','Our owner is unknown','Homeowner Dana Lee','Dana Lee is an employee. Owner: John Hill.','Customer review: '+line])
  assert.equal(validate(s,'owner').outcome,'inconclusive')
 assert.equal(validate(line,'owner',line,1).outcome,'inconclusive')
 assert.equal(validate(line,'owner',line+' invented').outcome,'inconclusive')
})
