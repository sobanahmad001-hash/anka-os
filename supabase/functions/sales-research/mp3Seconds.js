// Accept complete MPEG Layer III frames. Unknown formats fail before charging.
export function mp3Seconds(bytes){
 let p=0,seconds=0,count=0
 if(bytes[0]===73&&bytes[1]===68&&bytes[2]===51){
   const size=[...bytes.slice(6,10)]
   if(size.length!==4||size.some(x=>x>=128))throw Error('Invalid recording header')
   p=10+size.reduce((v,n)=>v*128+n,0)+(bytes[5]&16?10:0)
 }
 const high=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],low=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160]
 while(p<bytes.length){
   if(bytes.length-p===128&&bytes[p]===84&&bytes[p+1]===65&&bytes[p+2]===71){p+=128;break}
   const [a,b,c]=bytes.subarray(p,p+3),version=(b>>3)&3,layer=(b>>1)&3
   if(a!==255||(b&224)!==224||version===1||layer!==1)throw Error('Unsupported recording encoding. MP3 required.')
   const rate=[44100,48000,32000][(c>>2)&3]/(version===3?1:version===2?2:4),kbps=(version===3?high:low)[c>>4]
   if(!rate||!kbps)throw Error('Unsupported MP3 bitrate')
   p+=Math.floor((version===3?144000:72000)*kbps/rate)+((c>>1)&1)
   seconds+=(version===3?1152:576)/rate;count++
 }
 if(!count||p!==bytes.length)throw Error('Incomplete recording')
 return Math.ceil(seconds)
}