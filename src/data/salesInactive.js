export const selectionLimit=100
export const reasons=['No response','Unable to establish contact','Not interested','Not a suitable prospect','Invalid contact information','Other']
export function batchItems(rows){
 if(!rows.length||rows.length>selectionLimit||new Set(rows.map(r=>r.id)).size!==rows.length)
  throw Error('Select 1 to 100 different contacts.')
 return rows.map(r=>({id:r.id,owner:r.owner_id??null,updated:r.updated_at,event:r.inactive?.event??null}))
}
