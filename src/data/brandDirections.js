export const researchMarker = 'Research brand website: '
export const directionPrompt = 'Propose three distinct mood board directions using the saved brand foundation. Return only JSON with a directions array. Each direction must have a unique title, direction, images, palette (three hex colors), typography, logo, and example. Each text field is one short sentence. Describe proposed imagery and an actual homepage composition. Never invent asset links or image permissions.'
export function readDirections(body) {
  try {
    const { directions } = JSON.parse(body.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''))
    if (!Array.isArray(directions) || directions.length !== 3 || new Set(directions.map(d=>d.title)).size !== 3) return null
    return directions.every(d=>['title','direction','images','typography','logo','example'].every(key=>typeof d[key]==='string' && d[key].trim() && d[key].length<=600) && Array.isArray(d.palette) && d.palette.length===3 && d.palette.every(color=>/^#[\da-f]{6}$/i.test(color))) ? directions : null
  } catch { return null }
}
export function directionWorksheet(d) {
  return {'Visual direction':d.title+' — '+d.direction,'Image references':d.images,Palette:d.palette.join(' · '),Typography:d.typography,'Logo and graphics':d.logo,'Website example':d.example}
}
