function openHomepageHandoff(figma, render) {
  const origin='https://anka-os.vercel.app'
  const base=origin+'/sphere/workspace/items/engagement_work_item/ad8fc168-3938-4490-91cd-bdda60892305'
  const source='a471f60e-25ed-4c99-be5b-6ead037e092a'
  const project='a4556902-376b-4c5f-b1ca-f1b5a9fadb90'
  let busy=false
  figma.showUI('<script>location.replace('+JSON.stringify(base+'?homepageFigma=render')+')</script>',{width:780,height:620})
  figma.ui.onmessage=async (m,props)=>{
    if(props.origin!==origin||busy||!m||m.kind!=='render-homepage'||m.project!==project||m.board!==source||!m.job||!/^[-\da-f]{36}$/i.test(m.proof))return
    busy=true
    try{
      const result=await render(figma,m.job)
      const packet={kind:'homepage-frame-exports',proof:m.proof,result:Object.assign({},result,{above:figma.base64Encode(result.above),desktop:figma.base64Encode(result.desktop),mobile:figma.base64Encode(result.mobile)})}
      // Only the signed-in Anka document can receive the generated image bytes.
      const html='<style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><iframe id="anka" title="Anka Homepage exports"></iframe><script>'+
        'const appOrigin='+JSON.stringify(origin)+';const frame=document.getElementById("anka");const packet='+JSON.stringify(packet).replace(/</g,'\\u003c')+';'+
        'window.addEventListener("message",e=>{if(e.source===frame.contentWindow&&e.origin===appOrigin&&e.data?.kind==="anka-ready-for-homepage")frame.contentWindow.postMessage(packet,appOrigin)});'+
        'frame.src='+JSON.stringify(base+'?homepageFigma=save')+';</script>'
      figma.ui.close()
      figma.showUI(html,{width:780,height:620})
    }catch(e){busy=false;figma.notify(e.message,{error:true,timeout:8000})}
  }
}
