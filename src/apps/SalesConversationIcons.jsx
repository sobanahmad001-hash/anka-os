const paths={
 phone:'M5 3h4l2 5-3 2a15 15 0 006 6l2-3 5 2v4q0 2-2 2A17 17 0 013 5q0-2 2-2',
 email:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M3 7l9 6 9-6',
 edit:'M14 5l5 5m-3-7a2 2 0 013 0l2 2a2 2 0 010 3L9 20l-6 1 1-6Z',
 arrow:'M4 12h16m-6-6 6 6-6 6',back:'M20 12H4m6-6-6 6 6 6',
 search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0Zm-2 5 6 6',
 sync:'M20 9a8 8 0 00-14-3L3 9m0-5v5h5m-4 6a8 8 0 0014 3l3-3m0 5v-5h-5',
 check:'M4 12l5 5L20 6',down:'M6 9l6 6 6-6',up:'M6 15l6-6 6 6',
 reply:'M10 5l-7 6 7 6v-4c6 0 9 2 11 6 0-8-4-11-11-11Z',
 send:'M3 3l19 9-19 9 4-9Zm4 9h15',x:'M6 6l12 12M6 18 18 6',
 calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18m-13 5 2 2 5-4',
 note:'M4 3h16v12l-5 6H4ZM8 8h8m-8 4h6m0 9v-6h6',
 lock:'M5 10h14v11H5Zm3 0V7a4 4 0 018 0v3m-4 5v2',
 clock:'M21 12a9 9 0 11-18 0 9 9 0 0118 0ZM12 7v5l4 2',
 inbox:'M3 12l3-8h12l3 8v7H3Zm0 0h5l2 3h4l2-3h5',
 info:'M21 12a9 9 0 11-18 0 9 9 0 0118 0ZM12 11v5m0-9v.5'
}
export default function Icon({name,size=17}){
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>
}
