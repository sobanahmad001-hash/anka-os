"""Durable Reach dispatcher. Run separately from the browser under a service identity."""
import argparse
import html
import json
import os
import time
from datetime import datetime, timezone
from urllib.request import Request, urlopen
from uuid import UUID

def http(method,url,headers,body=None):
    request=Request(url,method=method,headers=headers,data=None if body is None else json.dumps(body).encode())
    with urlopen(request,timeout=15) as response:
        data=response.read()
        return json.loads(data) if data else {}

class Store:
    def __init__(self,url,key,org):
        self.url=url.rstrip("/")+"/rest/v1/rpc/sales_reach_worker"
        self.headers={"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"}
        self.org=org
    def run(self,op,now,**data):
        return http("POST",self.url,self.headers,dict(org=self.org,op=op,tick=now.isoformat(),input=data))

class Reach:
    def __init__(self,key,profile,sender,email_operator):
        self.url="https://developers.hostinger.com/api/reach/v1/profiles/"+str(UUID(profile))
        self.headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"}
        self.sender=sender.lower()
        # Pin the exact email equality operator returned by this profile's filters/attributes endpoint.
        if email_operator not in ("equal","equals","eq","is","="):raise ValueError("Verify the profile email equality operator")
        self.operator=email_operator

    def request(self,method,path,body=None):
        return http(method,self.url+path,self.headers,body)

    @staticmethod
    def identity(data):
        return str(UUID(data.get("data",data)["uuid"]))

    def prepare(self,job):
        if job["sender"]!=self.sender:raise ValueError("Sender not enabled")
        label=job["title"]+" · revision "+str(job["revision"])
        audience=job["addresses"]
        segment=self.identity(self.request("POST","/segmentation/segments",
            {"name":label,"logic":"or","conditions":[{"attribute":"email","operator":self.operator,"value":e} for e in audience]}))
        body="<div>"+"<br>".join(html.escape(job["body"]).splitlines())+"</div>"
        template=self.identity(self.request("POST","/templates",{"title":label,"template_content":body}))
        brand=job.get("brand") or os.getenv("SALES_REACH_DISPLAY_NAME") or "Anka Sphere"
        draft={"title":label,"subject":job["subject"],"sender_name":brand,"sender_email":job["sender"],"template_uuid":template}
        remote=self.identity(self.request("POST","/campaigns",draft))
        updated=self.request("PATCH","/campaigns/"+remote,{"all_contacts":False,"segment_uuids":[segment]})
        snapshot=updated.get("data",updated)
        if (snapshot.get("is_all_contacts") is not False or snapshot.get("status")!="draft" or
            (job.get("brand") and snapshot.get("sender_name")!=brand) or snapshot.get("template_uuid")!=template or snapshot.get("sender_email")!=job["sender"] or snapshot.get("subject")!=job["subject"]):
            raise ValueError("Provider draft verification failed")
        members=[]
        for page in range(1,8):
            data=self.request("GET",f"/segmentation/segments/{segment}/contacts?page={page}&per_page=100")
            rows=data["data"]
            for row in rows:
                if row.get("subscription_status")!="subscribed":raise ValueError("Provider eligibility changed")
                members.append(row["email"].strip().lower())
            if len(rows)<100:break
        if sorted(members)!=sorted(audience):raise ValueError("Provider audience differs")
        return remote,sorted(members)

    def send(self,remote):self.request("POST","/campaigns/"+str(UUID(remote))+"/send")
    def accepted(self,remote):
        details=self.request("GET","/campaigns/"+str(UUID(remote)))
        return details.get("data",details).get("status")=="publish"

def step(store,provider,clock):
    pending=store.run("reconcile",clock())
    if pending:
        try:confirmed=provider.accepted(pending["provider_id"])
        except Exception:confirmed=False
        if confirmed:
            store.run("settle",clock(),id=pending["id"],attempt=pending["attempt"],state="accepted")
    job=store.run("claim",clock(),protocol="team-v1")
    if not job.get("attempt"):return job.get("state","idle")
    target={"id":job["id"],"attempt":job["attempt"]}
    try:remote,addresses=provider.prepare(job)
    except Exception:
        store.run("block",clock(),**target)
        return "blocked"
    guard=store.run("dispatch",clock(),**target,provider_id=remote,addresses=addresses,protocol="team-v1",brand=job.get("brand"))
    if guard["state"]!="sending":return guard["state"]
    # This attempt is durable before the one send call. No retry even across worker restarts.
    try:provider.send(remote)
    except Exception:outcome="unknown"
    else:outcome="accepted"
    return store.run("settle",clock(),**target,state=outcome)["state"]

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--once",action="store_true")
    once=parser.parse_args().once
    if os.getenv("SALES_REACH_DELIVERY")!="1":return
    store=Store(os.environ["SALES_MAIL_SUPABASE_URL"],os.environ["SALES_MAIL_SERVICE_KEY"],os.environ["SALES_REACH_ORG"])
    provider=Reach(os.environ["SALES_REACH_TOKEN"],os.environ["SALES_REACH_PROFILE"],os.environ["SALES_REACH_SENDER"],os.environ["SALES_REACH_EMAIL_OPERATOR"])
    while True:
        try:step(store,provider,lambda:datetime.now(timezone.utc))
        except Exception:print("Reach worker could not finish this check.",flush=True)
        if once:return
        time.sleep(30)
if __name__=="__main__":main()
