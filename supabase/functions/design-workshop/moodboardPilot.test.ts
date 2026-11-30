import {moodboardPilotEnabled} from './moodboardPilot.ts'
Deno.test('scoped image switch requires positive server authorization and fails closed',async()=>{
 const request={provider:'higgsfield',model_id:'ideogram/v4.0',output_count:1,input_versions:[]};let calls=0;
 const admin={organizationId:'org',rpc:async(name:string,args:any)=>{calls++;if(name!=='read_moodboard_image_pilot'||args.p_actor!=='owner'||args.p_request!==request)throw Error('Scope changed');return {data:{enabled:true},error:null}}};
 if(!await moodboardPilotEnabled(admin,'owner',request))throw Error('Exact pilot denied');
 for(const changed of [{...request,provider:'openai'},{...request,model_id:'kling-video/v3.0/std/text-to-video'},{...request,output_count:2},{...request,input_versions:[{}]}])if(await moodboardPilotEnabled(admin,'owner',changed))throw Error('Broader request accepted');
 if(calls!==1)throw Error('Unrelated request reached exception');
 if(await moodboardPilotEnabled({...admin,rpc:async()=>({data:{enabled:false},error:null})},'owner',request))throw Error('Absent grant enabled');
 let denied=false;try{await moodboardPilotEnabled({...admin,rpc:async()=>({data:null,error:{message:'failed'}})},'owner',request)}catch{denied=true}if(!denied)throw Error('Failed lookup enabled');
});
