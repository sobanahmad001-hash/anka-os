export const assetGroups = [
  {key:'color_type', label:'Colors & typography', fields:[
    ['Palette','Enter hex colors and their roles for text, backgrounds, accents and actions.'],
    ['Typography','Specify heading and body families, fallbacks, weights and sizes.'],
    ['Website usage','Give desktop and mobile examples with a text and background pairing.'],
  ]},
  {key:'brand_imagery', label:'Photography & imagery', fields:[
    ['Art direction','Describe subject, lighting, setting, framing and exclusions.'],
    ['Shot list','Identify each image needed, its page, intended crop and purpose.'],
    ['Image inventory and rights','Record actual asset names or links, sources, permissions and outstanding checks.'],
  ]},
  {key:'brand_graphics', label:'Icons & graphics', fields:[
    ['Icon inventory','Name each symbol, its meaning, location and accessible text.'],
    ['Construction','Specify grid, stroke, corners, fill and optical size.'],
    ['Graphic elements','Describe patterns, dividers and motifs, and where they may be used.'],
    ['Example icon path','Optional filled 64 × 64 SVG path using M, L, Q, C and Z.'],
  ]},
  {key:'visual_identity_guide', label:'Brand guidelines', fields:[
    ['Brand and voice','Summarize the vision, audience, positioning and voice.'],
    ['Logo usage','Identify the saved lockups, clear space, minimum sizes and backgrounds.'],
    ['Colors and typography','Reference saved color and type choices, with application examples.'],
    ['Imagery and graphics','Describe imagery permissions, icon rules and examples.'],
    ['Website examples','Show how the rules apply to the header, hero and mobile layout. Flag open decisions.'],
  ]},
]
export function groupFor(key){return assetGroups.find(g=>g.key===key)}
export function parseAssetDraft(group,body){
 const draft=JSON.parse(body.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))
 if(!draft||Array.isArray(draft)||!group.fields.every(([key])=>typeof draft[key]==='string'&&draft[key].length<=3200)||!group.fields.some(([key])=>draft[key].trim()))throw Error('The reply did not include a usable worksheet. The original reply is available in Branding chat.')
 return Object.fromEntries(group.fields.map(([key])=>[key,draft[key]]))
}
