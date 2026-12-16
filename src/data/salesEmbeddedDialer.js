// Public, no-SSO mode of CallHippo's ch-dialer.js. Keep their phone on its own
// origin. Anka never loads third-party scripts into the authenticated CRM.
export const dialerOrigin = 'https://dialer.callhippo.com'
export const dialerPage = dialerOrigin + '/dial?origin=embedded'

export async function checkedPhone(client, id) {
  if (!id) throw Error('Select a contact first.')
  const {data, error} = await client.rpc('sales_checked_phone', {target:id})
  if (error) throw error
  return cleanPhone(data)
}

export async function embeddedCall(client,id) {
  if(!id) throw Error('Select a contact first.')
  const {data,error}=await client.rpc('sales_start_embedded',{target:id})
  if(error) throw error
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data?.reference)) throw Error('Call reference unavailable.')
  return {phone:cleanPhone(data.phone),reference:data.reference}
}

function cleanPhone(data) {
  const number = String(data ?? '').trim().replace(/[ ().-]/g,'').replace(/^00/,'+')
  if (!/^\+?[0-9]{7,15}$/.test(number)) throw Error('Check the phone number on this contact.')
  return number
}

export function callInFrame(frame, number, id) {
  if (!frame?.contentWindow) throw Error('Open the dialer and wait for it to load.')
  if (!/^\+?[0-9]{7,15}$/.test(number)) throw Error('Invalid phone number.')
  // Match chCall(number, customParams). This reference never grants CRM access.
  const ref = /^[a-z0-9-]{1,64}$/i.test(id) ? '&customParams=crmUniqueId='+id : ''
  frame.contentWindow.postMessage({
    type:'CLICK_TO_CALL',
    message:dialerOrigin+'/?origin=embedded&to='+number+ref
  }, dialerOrigin)
}

export function fallbackPage(number) {
  if (!/^\+?[0-9]{7,15}$/.test(number)) throw Error('Invalid phone number.')
  return dialerOrigin + '/dial?to=' + encodeURIComponent(number)
}

// Acknowledgment means the widget received the request. Only provider
// activity can establish that a call connected. Never retry a silent frame.
export function listenForReceipt(host, frame, done, timeout = 6500) {
  const source = frame.contentWindow
  function receive(e) {
    if (source && e.origin === dialerOrigin && e.source === source &&
        e.data?.type === 'CLICKTOCALL_MESSAGE_ACKNOWLEDGED') finish(true)
  }
  function stop() {
    clearTimeout(timer)
    host.removeEventListener('message', receive)
  }
  function finish(accepted) {
    stop()
    done(accepted)
  }
  const timer = setTimeout(() => finish(false), timeout)
  host.addEventListener('message', receive)
  return stop
}
