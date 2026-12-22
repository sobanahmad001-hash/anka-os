const defaultColor='#4432a8'
const hex=/^#[a-f0-9]{6}$/i
const link=/^https:\/\/([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}([/?#][^\s"<>'\\]*)?$/
const safeUrl=value=>value.length<=2048&&link.test(value)
const escape=value=>String(value).replace(/[&<>"']/g,token=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[token])

export function newsletterDefaults(project,title){
  return {brand:(project||'').slice(0,100),headline:(title||'').slice(0,160),
    preheader:'',color:defaultColor,button:'',url:''}
}

export function layoutError({brand,headline,preheader,color,button,url}){
  if(!brand.trim()||brand.length>100)return 'Enter a brand name of up to 100 characters.'
  if(!headline.trim()||headline.length>160)return 'Enter a headline of up to 160 characters.'
  if(preheader.length>160||!hex.test(color))return 'Check the preview text and brand color.'
  if((button||url)&&(!button.trim()||button.length>50||!safeUrl(url)))return 'Add a button label and a full https:// link, or clear both fields.'
  return ''
}

function ink(background){
  const [r,g,b]=background.slice(1).match(/../g).map(pair=>{
    const value=parseInt(pair,16)/255
    return value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4
  })
  return 0.2126*r+0.7152*g+0.0722*b>0.179?'#000000':'#ffffff'
}

// The work card is the only content source. Never interpret pasted HTML as markup.
function paragraphs(copy){
  return copy.replace(/\r\n?/g,'\n').split(/\n[ \t]*\n+/).map(block=>{
    const lines=block.split('\n')
    if(lines.every(line=>/^\s*[-*•]\s+/.test(line))){
      return '<ul style="margin:0 0 20px;padding-left:22px">'+lines.map(line=>
        `<li style="margin:0 0 6px">${escape(line.replace(/^\s*[-*•]\s+/,''))}</li>`).join('')+'</ul>'
    }
    return `<p style="margin:0 0 20px">${lines.map(escape).join('<br>')}</p>`
  }).join('')
}

export function newsletterHTML(design,copy){
  const {brand,headline,preheader,button,url}=design
  const color=hex.test(design.color)?design.color:defaultColor
  const foreground=ink(color)
  const action=button.trim()&&safeUrl(url)?`<table role="presentation" cellspacing="0" cellpadding="0" style="max-width:100%"><tr>
    <td bgcolor="${color}" style="border-radius:8px;padding:14px 22px">
      <a href="${escape(url)}" style="font:bold 16px Arial,sans-serif;color:${foreground};text-decoration:none">${escape(button)} &rarr;</a>
    </td></tr></table>`:''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
    <title>${escape(headline)}</title>
    <style>body{margin:0}td{overflow-wrap:anywhere}a{pointer-events:none}
      @media(max-width:480px){.pad{padding:24px 20px!important}h1{font-size:29px!important}}
    </style></head>
    <body style="background:#eff0f5;font-family:Arial,sans-serif">
    <div style="display:none;max-height:0;overflow:hidden">${escape(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;max-width:600px;background:#ffffff">
    <tr><td class="pad" bgcolor="${color}" style="padding:36px 40px;color:${foreground};text-align:left">
      <div style="font:bold 18px Arial,sans-serif;letter-spacing:-.4px">${escape(brand)}</div>
      <div style="height:1px;background:${foreground};opacity:.4;margin:22px 0 28px"></div>
      <h1 style="margin:0;font:normal 40px/1.12 Georgia,serif;letter-spacing:-.6px">${escape(headline)}</h1>
    </td></tr>
    <tr><td class="pad" style="padding:34px 40px;text-align:left;color:#232337;font:16px/1.6 Arial,sans-serif">
      ${paragraphs(copy)}${action}
    </td></tr>
    <tr><td style="padding:20px;border-top:1px solid #e6e6ee;text-align:center;color:#5e6073;font:13px Arial,sans-serif">${escape(brand)}</td></tr>
    </table></td></tr></table></body></html>`
}
