import {createContext,useContext} from 'react'
export const WorkTools=createContext({})
export function useWorkTools(){return useContext(WorkTools)}
