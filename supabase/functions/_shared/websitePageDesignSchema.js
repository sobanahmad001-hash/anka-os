export const websiteDesignFonts=['Inter','Georgia','Arial','Libre Baskerville','DM Sans']
const str={type:'string'}
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const arr=(items,minItems=0,maxItems=12)=>({type:'array',items,minItems,maxItems})
const en=values=>({type:typeof values[0]==='number'?'number':'string',enum:values})
const num=(minimum,maximum)=>({type:'number',minimum,maximum})
const action=obj({label:str,path:str})
const nullableAction={anyOf:[action,{type:'null'}]}
const viewport=mobile=>obj({columns:{type:'integer',minimum:1,maximum:mobile?1:4},padding_top:num(16,160),padding_bottom:num(16,160),heading_size:num(24,mobile?56:100),body_size:num(16,24),alignment:en(['left','center'])})

// The provider must produce this exact shape; the independent validator still
// checks source paths, cross-references, palette bindings and bounded text.
export const websitePageDesignSchema=obj({
 brief:obj({objective:str,audience:str,intent:str,conversion_goal:str,rationale:str,constraints:arr(str),evidence_gaps:arr(str)}),
 site:obj({title:str,language:str,navigation:arr(action,1,8),footer:str}),
 tokens:obj({palette:obj(Object.fromEntries(['background','surface','ink','muted','accent','border'].map(k=>[k,{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}]))),typography:obj({heading_family:en(websiteDesignFonts),body_family:en(websiteDesignFonts),heading_weight:en([400,500,600,700]),body_weight:en([400,500,600,700])}),spacing_unit:num(4,12),radius:num(0,24)}),
 content:obj({title:str,summary:str,sections:arr(obj({key:str,eyebrow:str,heading:str,paragraphs:arr(str,0,5),items:arr(obj({title:str,body:str}),0,8),action:nullableAction,secondary_action:nullableAction}),3,7)}),
 layout:obj({desktop:obj({width:en([1440]),max_content_width:num(1000,1320),gutter:num(24,120)}),mobile:obj({width:en([390]),gutter:num(16,32)}),sections:arr(obj({source_key:str,component:en(['hero','prose','feature_grid','process','faq','call_to_action']),desktop:viewport(false),mobile:viewport(true),surface:en(['background','surface','ink']),media_key:{type:['string','null']}}),3,7)}),
 media:arr({anyOf:[obj({key:str,kind:en(['threshold_vector']),description:str,foreground:str,background:str,stroke_width:num(1,4)}),obj({key:str,kind:en(['photo_placement']),description:str})]},0,4),
 review_notes:arr(str,1,12),
})
