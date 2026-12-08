import test from 'node:test'
import assert from 'node:assert/strict'
import {brandingIntent} from './brandingIntent.js'
import {brandingDocument} from './brandingDocument.js'
import {brandingRequestPrefix} from './brandWorkspace.js'
import {guidelineTask,guidelineProposal} from './brandingGuidelineProposal.js'

test('single composer routes the three creation requests and keeps ordinary questions conversational',()=>{
 assert.equal(brandingIntent('Research https://example.com.').address,'https://example.com')
 assert.equal(brandingIntent('Create a mood board').mode,'directions')
 assert.equal(brandingIntent('Draft logo concepts for “Example”','Project').name,'Example')
 assert.equal(brandingIntent('What is a mood board?').mode,'chat')
 assert.throws(()=>brandingIntent('Research https://a.org and https://b.org'))
})
test('extracts local UTF-8 and validates exact citations before offering Apply',async()=>{
 const source=await brandingDocument(new File(['Local repairs for homeowners.'],'homepage.txt'))
 assert.equal(source.sha256.length,64)
 const request=brandingRequestPrefix+JSON.stringify({question:'Make guidelines',document:{name:source.name,excerpt:source.text},task:guidelineTask})
 const fields={'Priority audience':{value:'Homeowners',quote:'homeowners'}}
 assert.equal(guidelineProposal(request,JSON.stringify({fields})).source,'homepage.txt')
 fields['Priority audience'].quote='nonexistent'
 assert.equal(guidelineProposal(request,JSON.stringify({fields})),null)
})
