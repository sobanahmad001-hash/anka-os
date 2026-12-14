"""Personal mail transport. Only assigned-contact mail passes the Sales database guard."""
import email.policy
import imaplib
import json
import os
import re
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import format_datetime, getaddresses
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import UUID

ORG = "8a6d2c5e-2c99-4ec7-a92f-6d1bd877eb25"
ADDRESS = re.compile(r"[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]+")
WIRE_ID = re.compile(r"<[^<>\s\x00-\x1f]{1,490}>")

class MailError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status

def json_request(url, headers, data=None):
    req = Request(url, headers=headers, data=None if data is None else json.dumps(data).encode())
    with urlopen(req, timeout=12) as response:
        return json.load(response)

class Database:
    def __init__(self, url, key):
        self.auth_url = url.rstrip("/")+"/auth/v1/user"
        self.rpc_url = url.rstrip("/")+"/rest/v1/rpc/sales_mail_transport"
        self.key = key

    def user(self, bearer):
        try:
            user = json_request(self.auth_url, {"Authorization":bearer,"apikey":self.key})
        except HTTPError as exc:
            raise MailError("Sign in to Sales again.", 401) from exc
        if user.get("app_metadata",{}).get("workspace_scope") != "sales":
            raise MailError("Sales agent access required.", 403)
        return user["id"]

    def call(self, actor, op, payload):
        args = {"actor":actor,"org":ORG,"op":op,"payload":payload}
        try:
            return json_request(self.rpc_url,
                {"Authorization":"Bearer "+self.key,"apikey":self.key,"Content-Type":"application/json"},args)
        except HTTPError as exc:
            safe = {"Email suppressed","Resolve duplicate addresses before syncing","Reconnect your mailbox",
                    "Reconnect the original mailbox","Choose one valid contact email","Check previous delivery before repeating",
                    "Assigned contact required","Connect your mailbox","Request content changed","Sales agent access required"}
            try: message = json.loads(exc.read(2048)).get("message","")
            except (ValueError,AttributeError): message = ""
            raise MailError(message if message in safe else "Mailbox operation could not be completed.",403) from exc

def participants(message, fields):
    return {address.lower() for _,address in getaddresses([str(v) for key in fields for v in message.get_all(key,[])])}

class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts=[]
        self.hidden=0
    def handle_starttag(self,tag,attrs):
        if tag in ("style","script","head"):self.hidden+=1
        if tag in ("br","p","div","li") and not self.hidden:self.parts.append("\n")
    def handle_endtag(self,tag):
        if tag in ("style","script","head"):self.hidden=max(0,self.hidden-1)
    def handle_data(self,text):
        if not self.hidden:self.parts.append(text)

def parse_incoming(raw, peer, sender, wire_date):
    msg = BytesParser(policy=email.policy.default).parsebytes(raw)
    if participants(msg,["From"]) != {peer} or sender not in participants(msg,["To","Cc","Delivered-To"]):
        return None
    mid = str(msg.get("Message-ID","")).strip()
    if not WIRE_ID.fullmatch(mid): return None
    part = msg.get_body(preferencelist=("plain","html"))
    body = part.get_content() if part and part.get_content_disposition()!="attachment" else ""
    if part and part.get_content_type()=="text/html":
        visible=VisibleText()
        visible.feed(str(body));body="".join(visible.parts).strip()
    refs = WIRE_ID.findall(str(msg.get("References",""))+" "+str(msg.get("In-Reply-To","")))
    return {"message_id":mid,"references":refs[-40:],"subject":str(msg.get("Subject",""))[:240],
            "body":str(body)[:32000],"at":wire_date.isoformat()}

class Hostinger:
    def __init__(self):
        self.context = ssl.create_default_context()

    def smtp(self):
        return smtplib.SMTP_SSL("smtp.hostinger.com",465,timeout=10,context=self.context)

    def imap(self):
        return imaplib.IMAP4_SSL("imap.hostinger.com",993,ssl_context=self.context,timeout=10)

    def check(self, address, password):
        with self.smtp() as outgoing:
            outgoing.login(address,password)
        with self.imap() as inbox:
            inbox.login(address,password)
            if inbox.select("INBOX",readonly=True)[0]!="OK": raise MailError("Inbox could not be opened.")

    def send(self, info, body):
        msg = EmailMessage(policy=email.policy.SMTP)
        msg["From"],msg["To"],msg["Subject"] = info["sender"],info["recipient"],info["subject"]
        msg["Date"],msg["Message-ID"] = format_datetime(datetime.now(timezone.utc)),info["message_id"]
        if info.get("reply_to"):
            msg["In-Reply-To"] = msg["References"] = info["reply_to"]
        msg.set_content(body)
        server=self.smtp()
        try:
            server.login(info["sender"],info["password"])
            server.send_message(msg,from_addr=info["sender"],to_addrs=[info["recipient"]])
        finally:
            server.close()

    def read(self, info):
        with self.imap() as inbox:
            inbox.login(info["sender"],info["password"])
            if inbox.select("INBOX",readonly=True)[0]!="OK": raise MailError("Inbox unavailable.")
            validity=int(inbox.response("UIDVALIDITY")[1][0])
            start=info["last_uid"] if validity==info.get("validity") else 0
            since=datetime.fromisoformat(info["connected_at"])
            ok, data=inbox.uid("SEARCH",None,"FROM",'"'+info["recipient"]+'"',"SINCE",since.strftime("%d-%b-%Y"),"UID",str(start+1)+":*")
            if ok!="OK": raise MailError("Inbox search could not complete.")
            uids=sorted(int(x) for x in data[0].split() if int(x)>start)
            messages=[]
            for uid in uids[:20]:
                ok, data=inbox.uid("FETCH",str(uid),"(INTERNALDATE BODY.PEEK[]<0.196608>)")
                if ok!="OK": raise MailError("Inbox read interrupted.")
                for item in data:
                    if not isinstance(item,tuple): continue
                    match=re.search(rb'INTERNALDATE "([^"]+)"',item[0])
                    if not match: raise MailError("Message date unavailable.")
                    received=datetime.strptime(match[1].decode(),"%d-%b-%Y %H:%M:%S %z")
                    if received >= since.replace(microsecond=0):
                        parsed=parse_incoming(item[1],info["recipient"],info["sender"],received)
                        if parsed: messages.append(parsed)
                start=uid
            return {"messages":messages,"last_uid":start,"validity":validity,"more":len(uids)>20,"peer":info["recipient"]}

class Mailbox:
    def __init__(self, db, transport, connect=False, delivery=False, domains=()):
        self.db,self.transport,self.connect,self.delivery,self.domains=db,transport,connect,delivery,set(domains)

    def run(self, actor, data):
        op=data.get("action")
        fields={"status":set(),"connect":{"address","password"},"list":{"contact"},"sync":{"contact"},
                "send":{"contact","request","subject","body","parent"}}
        if op not in fields or set(data)-fields[op]-{"action"}:
            raise MailError("Choose one contact and one mailbox action.")
        def call(action, args): return self.db.call(actor,action,args)
        if op=="status":
            return dict(call("status",{}),can_connect=self.connect,delivery=self.delivery)
        if op=="connect":
            call("status",{})
            if not self.connect: raise MailError("Mailbox connections are inactive in this environment.",409)
            address=str(data.get("address","")).strip().lower()
            password=data.get("password")
            if not ADDRESS.fullmatch(address) or address.split("@")[1] not in self.domains or not isinstance(password,str) or not 1<=len(password)<=512:
                raise MailError("Use an approved work mailbox and its mailbox password.")
            try: self.transport.check(address,password)
            except (smtplib.SMTPException,imaplib.IMAP4.error,OSError) as exc:
                raise MailError("Mailbox authentication or connection failed.") from exc
            return call("connect",{"address":address,"password":password})
        try: contact=str(UUID(data.get("contact","")))
        except (ValueError,AttributeError,TypeError): raise MailError("Choose one assigned contact.")
        if op=="list": return call("list",{"contact":contact})
        if op=="sync":
            if not self.connect: raise MailError("Mailbox connections are inactive.",409)
            info=call("sync",{"contact":contact})
            try: result=self.transport.read(info)
            except imaplib.IMAP4.error as exc:
                if "AUTHENTICATIONFAILED" in str(exc).upper(): call("auth_failed",{"version":info["version"]})
                raise MailError("Inbox check failed. Check the mailbox connection.") from exc
            call("receive",dict(result,contact=contact))
            return {"received":len(result["messages"]),"more":result["more"]}
        if not self.delivery: raise MailError("Individual email delivery is inactive.",409)
        try: request=str(UUID(data.get("request","")))
        except (ValueError,AttributeError,TypeError): raise MailError("A send request identifier is required.")
        args={k:data.get(k) for k in ("subject","body","parent")}
        if any(not isinstance(args[k],str) for k in ("subject","body")): raise MailError("Enter subject and message.")
        info=call("reserve",dict(args,request=request,contact=contact))
        if info.get("duplicate"): return info
        state="accepted"
        try: self.transport.send(info,args["body"])
        except smtplib.SMTPAuthenticationError:
            call("auth_failed",{"version":info["version"]})
            state="rejected"
        except (smtplib.SMTPRecipientsRefused,smtplib.SMTPSenderRefused,smtplib.SMTPDataError): state="rejected"
        except (smtplib.SMTPException,OSError,TimeoutError): state="unknown"
        return call("finish",{"contact":contact,"request":request,"state":state})

class SetupUnavailable(Exception):
    pass

def configured_mailbox():
    if not os.getenv("SALES_MAIL_SUPABASE_URL") or not os.getenv("SALES_MAIL_SERVICE_KEY"):
        raise SetupUnavailable()
    db=Database(os.environ["SALES_MAIL_SUPABASE_URL"],os.environ["SALES_MAIL_SERVICE_KEY"])
    return Mailbox(db,Hostinger(),os.getenv("SALES_MAIL_CONNECT")=="1",os.getenv("SALES_MAIL_DELIVERY")=="1",
        [v.strip() for v in os.getenv("SALES_MAIL_DOMAINS","").lower().split(",")])

class handler(BaseHTTPRequestHandler):
    application=staticmethod(configured_mailbox)
    def respond(self,code,data):
        self.send_response(code)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def log_message(self,*args): pass

    def do_POST(self):
        import base64
        try:
            token=self.headers.get("Authorization","")
            if not token.startswith("Bearer "): raise MailError("Sign in to Sales.",401)
            try:
                claims=json.loads(base64.urlsafe_b64decode(token.split(".")[1]+"==="))
                if claims.get("client_id") or claims.get("role")!="anka_sales_only": raise ValueError()
            except (ValueError,IndexError): raise MailError("Sales agent access required.",403)
            length=int(self.headers.get("Content-Length",0))
            if not 0<length<=180000: raise MailError("Invalid request size.",413)
            data=json.loads(self.rfile.read(length))
            if not isinstance(data,dict): raise MailError("Invalid request.")
            service=self.application()
            actor=service.db.user(token)
            self.respond(200,service.run(actor,data))
        except SetupUnavailable: self.respond(503,{"code":"mailbox_setup_unavailable","error":"Mailbox transport is not configured."})
        except MailError as exc: self.respond(exc.status,{"error":str(exc)})
        except (ValueError,TypeError): self.respond(400,{"error":"Invalid mailbox request."})
        except Exception: self.respond(503,{"error":"Mailbox service unavailable. Check saved status before retrying."})
