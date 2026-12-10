// CSV fields are text. Preserve embedded newlines and quoted delimiters.
export function parseSalesCsv(source,delimiter=',') {
  const input=source.replace(/^\uFEFF/,'')
  const rows=[]
  let row=[], field='', quoted=false, closed=false
  for(let i=0;i<input.length;i++){
    const c=input[i]
    if(quoted){
      if(c!=='"') field+=c
      else if(input[i+1]==='"'){field+='"';i++}
      else{quoted=false;closed=true}
    }else if(c===delimiter){row.push(field);field='';closed=false}
    else if(c==='\n'||c==='\r'){
      if(c==='\r'&&input[i+1]==='\n')i++
      row.push(field);rows.push(row);row=[];field='';closed=false
    }else if(c==='"'&&!field&&!closed)quoted=true
    else if(closed||c==='"')throw new Error('Invalid quote in CSV row '+(rows.length+1))
    else field+=c
  }
  if(quoted)throw new Error('Unclosed quote in CSV row '+(rows.length+1))
  if(field||closed||row.length){row.push(field);rows.push(row)}
  return rows
}

export function salesCsv(rows){
  function cell(value){
    let text=String(value??'')
    if(/^[\t\r\n]|^\s*[=+@-]/.test(text))text="'"+text
    return '"'+text.replaceAll('"','""')+'"'
  }
  return rows.map(row=>row.map(cell).join(',')).join('\r\n')
}
