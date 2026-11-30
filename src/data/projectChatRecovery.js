import {projectChatChannelKey} from './projectChatChannels.js'
export function projectChatRecovery(storage,actorId,scope){
 if(!actorId)throw Error('Signed-in actor required')
 const key='anka:shared-project-chat:v1:'+actorId+':'+projectChatChannelKey(scope.organizationId,scope.projectId,scope.channel)
 return {
  read(){try{const value=JSON.parse(storage.getItem(key)||'null');return value&&typeof value.text==='string'?value:{text:'',request:null}}catch{return {text:'',request:null}}},
  write(value){storage.setItem(key,JSON.stringify(value))},
  clear(){storage.removeItem(key)},
 }
}
