// A disabled global provider switch can only be overridden by a server-checked,
// exact owner/card/version grant. It never enables the legacy video endpoint.
export async function moodboardPilotEnabled(admin:any,actor:string,request:Record<string,any>){
 if(request.provider!=='higgsfield'||request.model_id!=='ideogram/v4.0'||request.output_count!==1||request.input_versions?.length!==0)return false;
 const {data,error}=await admin.rpc('read_moodboard_image_pilot',{p_org:admin.organizationId,p_actor:actor,p_request:request});
 if(error)throw Error('Mood board pilot authorization could not be verified');
 return data?.enabled===true;
}
