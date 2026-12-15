(function(wp){
 const el=wp.element.createElement;
 const decode=value=>{const field=document.createElement('textarea');field.innerHTML=value||'';return field.value;};
 const encode=value=>String(value).replace(/[&<>"':=]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',':':'&#58;','=':'&#61;'}[c]));
 wp.blocks.registerBlockType('anka/figma-layer',{
  apiVersion:3,title:'Figma layer',icon:'layout',category:'design',
  attributes:{nodeId:{type:'string'},kind:{type:'string'},style:{type:'object'},text:{type:'string'},level:{type:'number'},href:{type:'string'},markerColor:{type:'string'},summary:{type:'string'},open:{type:'boolean'},menu:{type:'boolean'}},
  supports:{html:false,reusable:false},
  edit:function(props){
   const a=props.attributes,block=wp.blockEditor.useBlockProps({style:a.style});
   if(a.kind==='disclosure'){
    return el('div',block,
     el(wp.blockEditor.PlainText,{value:decode(a.summary),onChange:value=>props.setAttributes({summary:encode(value)}),'aria-label':'FAQ question'}),
     el(wp.components.CheckboxControl,{label:'Show answer when the page opens',checked:a.open,onChange:open=>props.setAttributes({open})}),
     el(wp.blockEditor.InnerBlocks,{allowedBlocks:['anka/figma-layer','core/image','core/video']}));
   }
   const text=a.kind==='paragraph'||a.kind==='heading';
   return el('div',block,text?el(wp.blockEditor.PlainText,{value:decode(a.text),onChange:value=>props.setAttributes({text:encode(value)}),'aria-label':'Figma text '+a.nodeId}):el(wp.blockEditor.InnerBlocks,{allowedBlocks:['anka/figma-layer','core/image','core/video']}));
  },
  save:function(){return el(wp.blockEditor.InnerBlocks.Content);}
 });
})(window.wp);
