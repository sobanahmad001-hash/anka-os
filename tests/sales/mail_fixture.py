"""Local-only SSL SMTP and IMAP for integration tests. Stores messages in memory."""
import base64
import email.policy
import imaplib
import re
import shlex
import smtplib
import socketserver
import ssl
import threading
from datetime import datetime, timezone
from email.parser import BytesParser

class Fixture:
    def __init__(self, cert, key, passwords):
        self.passwords=passwords
        self.messages={address:[] for address in passwords}
        self.sent=[]
        self.context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.load_cert_chain(cert,key)
        self.ca=ssl.create_default_context(cafile=cert)
        self.servers=[]
        self.smtp_port=self.start(self.smtp)
        self.imap_port=self.start(self.imap)

    def start(self, conversation):
        outer=self
        class Connection(socketserver.StreamRequestHandler):
            def setup(self):
                self.request=outer.context.wrap_socket(self.request,server_side=True)
                super().setup()
            def handle(self):
                try: conversation(self)
                except (BrokenPipeError,ConnectionResetError): pass
            def say(self,line): self.wfile.write(line.encode()+b"\r\n")
        server=socketserver.ThreadingTCPServer(("127.0.0.1",0),Connection)
        server.daemon_threads=True
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.servers.append(server)
        return server.server_address[1]

    def smtp(self,c):
        c.say("220 localhost ESMTP")
        actor=None;recipient=None
        while line:=c.rfile.readline():
            verb,_,arg=line.decode().strip().partition(" ")
            if verb.lower() in ("ehlo","helo"):
                c.say("250-localhost");c.say("250 AUTH PLAIN")
            elif verb.lower()=="auth":
                _,_,value=arg.partition(" ")
                _,user,password=base64.b64decode(value).decode().split("\0")
                if self.passwords.get(user)==password: actor=user;c.say("235 2.7.0 OK")
                else:c.say("535 5.7.8 Failure")
            elif verb.lower()=="quit":c.say("221 bye");return
            elif not actor:c.say("530 Auth required")
            elif verb.lower()=="mail":c.say("250 OK")
            elif verb.lower()=="rcpt":recipient=re.search(r"<([^>]+)>",arg)[1];c.say("250 OK")
            elif verb.lower()=="data":
                c.say("354 go");parts=[]
                while (part:=c.rfile.readline()) not in (b".\r\n",b""):
                    parts.append(part[1:] if part.startswith(b"..") else part)
                raw=b"".join(parts);self.sent.append((actor,recipient,raw))
                self.messages.setdefault(recipient,[]).append((datetime.now(timezone.utc),raw))
                c.say("250 accepted")
            else:c.say("250 OK")

    def imap(self,c):
        c.say("* OK localhost fixture")
        actor=None
        while line:=c.rfile.readline():
            words=shlex.split(line.decode().strip())
            tag,command=words[:2];command=command.upper()
            if command=="CAPABILITY":c.say("* CAPABILITY IMAP4rev1")
            elif command=="LOGIN":
                if self.passwords.get(words[2])!=words[3]:
                    c.say(tag+" NO [AUTHENTICATIONFAILED] auth failed");continue
                actor=words[2]
            elif command=="LOGOUT":c.say("* BYE");c.say(tag+" OK complete");return
            elif command=="EXAMINE" and actor:
                c.say("* "+str(len(self.messages[actor]))+" EXISTS");c.say("* OK [UIDVALIDITY 1] stable")
            elif command=="UID" and actor and words[2].upper()=="SEARCH":
                peer=words[words.index("FROM")+1];ids=[]
                for i,(_,raw) in enumerate(self.messages[actor],1):
                    if str(BytesParser(policy=email.policy.default).parsebytes(raw)["From"])==peer:ids.append(str(i))
                c.say("* SEARCH "+" ".join(ids))
            elif command=="UID" and actor and words[2].upper()=="FETCH":
                uid=int(words[3]);at,raw=self.messages[actor][uid-1]
                c.say('* '+str(uid)+' FETCH (UID '+str(uid)+' INTERNALDATE "'+at.strftime("%d-%b-%Y %H:%M:%S %z")+'" BODY[]<0> {'+str(len(raw))+'}')
                c.wfile.write(raw+b")\r\n")
            else:c.say(tag+" BAD unsupported");continue
            c.say(tag+" OK complete")

    def close(self):
        for server in self.servers:server.shutdown();server.server_close()
