import test from 'node:test'
import assert from 'node:assert/strict'
import {callInFrame, checkedPhone, dialerOrigin, dialerPage, fallbackPage, listenForReceipt} from './salesEmbeddedDialer.js'

test('embedded calls require the live phone check and preserve restrictions', async ()=>{
  const number=await checkedPhone({rpc:async (name,args)=>{
    assert.equal(name,'sales_checked_phone')
    assert.deepEqual(args,{target:'test-contact'})
    return {data:'+1 (512) 555-0132'}
  }}, 'test-contact')
  assert.equal(number,'+15125550132')
  for (const data of ['','1234','+15125550132&other=yes',null]) {
    await assert.rejects(checkedPhone({rpc:async()=>({data})},'test-contact'))
  }
  await assert.rejects(checkedPhone({rpc:async()=>({error:Error('Restricted')})},'test-contact'),/Restricted/)
  assert.equal(fallbackPage(number),dialerOrigin+'/dial?to=%2B15125550132')
})
test('CallHippo receives a single checked destination at the exact frame origin',()=>{
  const messages=[]
  const frame={contentWindow:{postMessage:(...args)=>messages.push(args)}}
  assert.equal(dialerPage,'https://dialer.callhippo.com/dial?origin=embedded')
  callInFrame(frame,'+15125550132','contact-1')
  assert.deepEqual(messages,[[{type:'CLICK_TO_CALL',message:'https://dialer.callhippo.com/?origin=embedded&to=+15125550132&customParams=crmUniqueId=contact-1'},'https://dialer.callhippo.com']])
  assert.throws(()=>callInFrame(frame,'1234567&to=4567890','contact-1'))
  assert.throws(()=>callInFrame(null,'+15125550132','contact-1'))
  assert.equal(messages.length,1)
})
test('only the actual phone frame can confirm receipt, silence never redials',async()=>{
  const host=new EventTarget(), frame={contentWindow:{}}, results=[]
  const send=(origin,source,type='CLICKTOCALL_MESSAGE_ACKNOWLEDGED')=>host.dispatchEvent(Object.assign(new Event('message'),{source,origin,data:{type}}))
  listenForReceipt(host,frame,ok=>results.push(ok))
  send('https://example.org',frame.contentWindow)
  send(dialerOrigin,{})
  send(dialerOrigin,frame.contentWindow,'INCOMING_CALL_NOTIFICATION')
  assert.deepEqual(results,[])
  send(dialerOrigin,frame.contentWindow)
  send(dialerOrigin,frame.contentWindow)
  assert.deepEqual(results,[true])
  await new Promise(resolve=>listenForReceipt(host,frame,ok=>{results.push(ok);resolve()},5))
  send(dialerOrigin,frame.contentWindow)
  assert.deepEqual(results,[true,false])
})
