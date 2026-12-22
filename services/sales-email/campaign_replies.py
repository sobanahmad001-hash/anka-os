"""Optional read-only IMAP consumer for a dedicated Sphere campaign mailbox."""
import email
import email.policy
import imaplib
import os
import ssl
import time
from html.parser import HTMLParser
from uuid import UUID

from reach_worker import http


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = False

    def handle_starttag(self, tag, attrs):
        if tag in ('style', 'script'):
            self.skip = True
        elif tag in ('br', 'p', 'div'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('style', 'script'):
            self.skip = False

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def parse_reply(raw):
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    sender = msg.get('From')
    peer = sender.addresses[0].addr_spec if sender and len(sender.addresses) == 1 else ''
    part = msg.get_body(preferencelist=('plain', 'html'))
    body = part.get_content() if part else ''
    if part and part.get_content_type() == 'text/html':
        parser = Text()
        parser.feed(body)
        body = ''.join(parser.parts)
    auto = (str(msg.get('Auto-Submitted', 'no')).lower() != 'no' or
            msg.get_content_type() == 'multipart/report' or
            peer.lower().startswith(('mailer-daemon@', 'postmaster@')))
    return dict(peer=peer.lower().strip()[:255], subject=str(msg.get('Subject', ''))[:400],
                body=body.strip()[:16000], automatic=auto)


def poll(box, send):
    if box.select('INBOX', readonly=True)[0] != 'OK':
        raise RuntimeError('Mailbox unavailable')
    validity = int(box.response('UIDVALIDITY')[1][0])
    end = int(box.response('UIDNEXT')[1][0]) - 1
    cursor = send('open', validity=validity, baseline=end)['cursor']
    if end < cursor:
        raise RuntimeError('Check mailbox cursor')
    if end > cursor:
        status, rows = box.uid('search', None, 'UID', f'{cursor+1}:{end}')
        if status != 'OK':
            raise RuntimeError('Search failed')
        ids = sorted(int(n) for n in rows[0].split() if cursor < int(n) <= end)
        for uid in ids[:50]:
            status, parts = box.uid('fetch', str(uid), '(BODY.PEEK[]<0.1048576>)')
            if status != 'OK' or not parts or not isinstance(parts[0], tuple):
                raise RuntimeError('Fetch failed')
            raw = parts[0][1]
            try:
                message = parse_reply(raw)
            except (ValueError, LookupError, TypeError, AttributeError, IndexError, email.errors.MessageError):
                message = dict(peer='', subject='Message needs mailbox review', body='', automatic=False)
            if len(raw) >= 1048576:
                message['body'] += '\n[Large message. Review original in campaign mailbox.]'
            send('message', validity=validity, uid=uid, **message)
        if len(ids) > 50:
            return
    send('finish', validity=validity, uid=end)


def main():
    if os.getenv('SPHERE_REPLY_SYNC') != '1':
        return
    url = os.environ['SALES_MAIL_SUPABASE_URL'].rstrip('/') + '/rest/v1/rpc/sphere_campaign_intake'
    key = os.environ['SALES_MAIL_SERVICE_KEY']
    headers = {'apikey': key, 'Authorization': 'Bearer '+key, 'Content-Type': 'application/json'}
    project = str(UUID(os.environ['SPHERE_REPLY_PROJECT']))
    sender = os.environ['SALES_REACH_SENDER'].strip().lower()
    password = os.environ['SPHERE_REPLY_PASSWORD']

    def send(op, **data):
        return http('POST', url, headers, dict(p_project=project, p_sender=sender, op=op, payload=data))

    while True:
        try:
            with imaplib.IMAP4_SSL('imap.hostinger.com', timeout=25, ssl_context=ssl.create_default_context()) as box:
                box.login(sender, password)
                poll(box, send)
        except Exception:
            print('Campaign inbox check failed. Inspect mailbox configuration and cursor.', flush=True)
        time.sleep(60)


if __name__ == '__main__':
    main()
