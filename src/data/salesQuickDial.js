// A full number only. Telnyx still validates country and line type on the server.
export function dialNumber(raw){
 const value=raw.trim().replace(/[ ().\u00a0\u2010-\u2014-]/g,'')
 const match=/^(?:\+?1)?([2-9]\d{2}[2-9]\d{6})$/.exec(value)
 return match?'+1'+match[1]:''
}
export function displayNumber(phone){
 return phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/,'($1) $2-$3')
}
