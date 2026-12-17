import {createContext,useContext} from 'react'
// One in-memory store per signed-in team session. File bytes never go to web storage.
export const FileRecovery=createContext(null)
export const WorkTools=createContext({})
export const GuideContext=createContext(null)
export function useWorkTools(){
 const tools=useContext(WorkTools),guide=useContext(GuideContext)
 return guide?{...tools,guide}:tools
}
