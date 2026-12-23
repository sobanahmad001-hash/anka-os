import SalesPeopleEntry from "./SalesPeopleEntry.jsx"
export const hrUrl='https://human-resource-management-production-b7d0.up.railway.app'
export default function MyHR({sales=false}){
 return <details className="relative text-sm">
  <summary className="cursor-pointer whitespace-nowrap px-2 py-2 font-medium">My HR</summary>
  <div className="absolute right-0 z-40 grid w-56 gap-3 rounded-xl border bg-white p-4 text-slate-900 shadow-lg">
   <strong>Personal HR</strong>
   {sales&&<SalesPeopleEntry origin={hrUrl}/>}
   {Object.entries({'':'Open HRM',attendance:'Attendance',leave:'Leave & requests',profile:'Profile & documents',payroll:'My payslips'}).map(([path,label])=>
    <a key={path} className="underline" href={hrUrl+(path?'/employee/'+path:'/')} target="_blank" rel="noreferrer">{label} ↗</a>)}
   <small>HRM verifies your sign-in and role.</small>
  </div>
 </details>
}
