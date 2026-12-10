(function(wp){
 const el=wp.element.createElement;
 wp.blocks.registerBlockType('anka/figma-layer',{
  apiVersion:3,title:'Figma layer',icon:'layout',category:'design',
  attributes:{nodeId:{type:'string'},kind:{type:'string'},style:{type:'object'},text:{type:'string'},level:{type:'number'},href:{type:'string'}},
  supports:{html:false,reusable:false},
  edit:function(props){
   const a=props.attributes,block=wp.blockEditor.useBlockProps({style:a.style});
   const text=a.kind==='paragraph'||a.kind==='heading';
   return el('div',block,text?el(wp.blockEditor.PlainText,{value:a.text,onChange:value=>props.setAttributes({text:value}),'aria-label':'Figma text '+a.nodeId}):el(wp.blockEditor.InnerBlocks,{allowedBlocks:['anka/figma-layer','core/image']}));
  },
  save:function(){return el(wp.blockEditor.InnerBlocks.Content);}
 });
})(window.wp);
