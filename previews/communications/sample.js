export const people={
  agent:{name:'Avery Lane',email:'avery@anka.example',role:'Agent'},
  manager:{name:'Morgan Ellis',email:'morgan@anka.example',role:'Manager'},
  teammate:{name:'Chris Park',email:'chris@anka.example',role:'Agent'}
}
export function samples(now){
 const minute=60000
 const ago=n=>now-n*minute
 const promise=(title,n)=>({title,due:ago(-n),category:'promise'})
 const mail=(id,t,subject,body,direction='in',actor='agent')=>({id,at:ago(t),actor,kind:'Email',subject,body,direction,state:direction==='in'?'received':'accepted'})
 const call=(id,t,outcome,notes,seconds,actor='agent')=>({id,at:ago(t),actor,kind:'Call',outcome,notes,seconds,direction:'out'})
 const card=(id,name,company,city,phone,email,tone,events,tasks=[],extra={})=>({
  id,name,company,city,phone,email,tone,events,tasks,owner:'agent',...extra})
 return [
  card('north','Maya Brooks','Northline Heating & Air','Dallas, TX','(214) 555-0102','maya@northline.example','jade',[
   mail('m1',8,'Re: Website review','Thanks for the walkthrough. Could you send the two options we discussed, including the monthly cost for each? I’ll share them with our operations lead.'),
   mail('m2',34,'Website review','Hi Maya,\n\nIt was good speaking with you. I’ll send a comparison of the two options we discussed for mobile booking.','out'),
   {...call('a1',46,'Interested','',392),recap:{statements:[{summary:'Maya wants more bookings from mobile visitors. She asked for two options with monthly pricing before Friday’s team meeting.'}]}},
   {kind:'Note',actor:'agent',id:'n1',at:ago(1510),notes:'Include the operations lead in the next walkthrough.'},
   call('a2',2990,'No answer','',0)
  ],[promise('Send both options with monthly pricing',92)],{research:'Residential HVAC · Maya leads operations. The website takes four steps to request a visit on mobile. Show how a shorter booking form could work.'}),
  card('peak','Leo Bennett','Summit Mechanical','Austin, TX','(512) 555-0131','leo@summit.example','blue',[
   call('b1',17,'No answer','',0),call('b2',1600,'Callback requested','Leo is comparing dispatch tools. He asked us to call after his installation appointments.',183)
  ],[promise('Call after the afternoon installations',160)]),
  card('shore','Elena Ruiz','Shoreline Comfort','Houston, TX','(713) 555-0149','elena@shoreline.example','gold',[
   mail('m3',71,'Two locations','Can we cover both our branches in the same proposal?'),
   call('e1',137,'Meeting requested','Elena asked for a single proposal covering two service areas. Her office manager will join the review.',318)
  ]),
  card('cedar','Noah Chen','Cedar Works','Plano, TX','(972) 555-0172','noah@cedar.example','lilac',[
   mail('m4',152,'Spring launch plan','Hi Noah,\n\nHere’s the outline for our next conversation. Let’s start with the booking flow and the launch date.','out'),
   call('n2',270,'Connected','The team wants to start with a spring campaign focused on maintenance plans.',252)
  ]),
  card('vale','Isabel Gray','Vale Air Systems','Fort Worth, TX','(817) 555-0132','','coral',[
   call('i1',248,'Connected','',91)
  ]),
  card('pine','Oliver James','Pinefield Services','Garland, TX','(469) 555-0167','oliver@pinefield.example','blue',[
   mail('m5',1460,'Please remove me','Please take me off your contact list.')
  ],[],{email_stop:true,blocker:'Do not contact'}),
  card('clear','Zoe Davis','Clearwater Home Services','Irving, TX','(214) 555-0152','zoe@clearwater.example','jade',[]),
  card('bay','Owen Lewis','Baytown Cooling','Houston, TX','(713) 555-0176','owen@baytown.example','lilac',[
   mail('private',12,'Internal sample','Visible only to the mailbox owner.','in','teammate'),
   mail('own-manager',53,'Proposal timeline','I can review a first draft on Thursday morning.','in','manager'),
   call('o1',86,'Interested','Owen asked for examples of local campaigns before deciding on a trial.',187,'teammate')
  ],[],{owner:'teammate'})
 ]
}
export const incoming=(actor,now)=>({kind:'Email',actor,at:now,id:'sync-'+actor,direction:'in',state:'received',subject:'Scheduling a walkthrough',body:'Would Thursday morning work for a quick walkthrough of the booking form?'})
