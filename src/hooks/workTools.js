import {createContext,useContext} from 'react'
// One in-memory store per signed-in team session. File bytes never go to web storage.
export const FileRecovery=createContext(null)
export const WorkTools=createContext({})
export function useWorkTools(){return useContext(WorkTools)}
