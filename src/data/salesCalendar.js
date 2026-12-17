import {supabase} from '../lib/supabase'
export async function invoke(org,operation,params={}){
 const {data,error}=await supabase.functions.invoke('google-oauth',{body:{action:'sales_calendar',org,operation,...params}})
 if(error||!data||data.error)throw Error(data?.error||'Calendar unavailable. Check your connection or sign in again.')
 return data.result
}
