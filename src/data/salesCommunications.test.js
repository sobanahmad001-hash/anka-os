import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewMatch} from './salesProspects.js'
import {finalSegment,transcriptionCommand} from '../../supabase/functions/sales-voice/transcription.js'

test('Listings distinguish absent evidence, no reviews and weak ratings',()=>{
 const match=(person,google)=>reviewMatch({person},{},{google})
 assert.equal(match({},'low'),false)
 assert.equal(match({place_id:'a'},'unknown'),true)
 assert.equal(match({place_id:'a'},'unmatched'),false)
 assert.equal(match({listing_reviews:'0'},'few'),true)
 assert.equal(match({listing_reviews:''},'few'),false)
 assert.equal(match({listing_rating:'3.9'},'low'),true)
 assert.equal(match({listing_rating:'4'},'low'),false)
 assert.equal(match({listing_rating:'3.9'},'unmatched'),false)
 assert.equal(match({},'unmatched'),true)
})
test('Transcribe both sides on one leg without recording or changing call state',()=>{
 const cmd=transcriptionCommand('id')
 assert.deepEqual(cmd,{command_id:'id',transcription_engine:'Telnyx',transcription_tracks:'both'})
 const data={is_final:true,transcription_track:'inbound',transcript:' Thursday '}
 assert.deepEqual(finalSegment(data),{track:'inbound',line:'Thursday'})
 assert.equal(finalSegment({...data,is_final:false}),null)
 assert.equal(finalSegment({...data,transcript:'  '}),null)
 assert.equal(finalSegment({...data,transcription_track:null}).track,'unknown')
 assert.equal(finalSegment(null),null)
})
