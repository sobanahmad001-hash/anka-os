import unittest
from email.message import EmailMessage
from unittest.mock import Mock
from campaign_replies import parse_reply, poll

class Replies(unittest.TestCase):
    def test_plain_and_sanitized_html(self):
        m = EmailMessage()
        m['From'] = 'Example <PEER@example.test>'
        m['Subject'] = 'Re: January'
        m.set_content('Interested')
        m.add_alternative('<p>Not used</p>', subtype='html')
        self.assertEqual(parse_reply(m.as_bytes())['body'], 'Interested')
        m.clear_content()
        m.set_content('<script>x()</script><p>Call us</p>', subtype='html')
        self.assertEqual(parse_reply(m.as_bytes())['body'], 'Call us')
        self.assertEqual(parse_reply(m.as_bytes())['peer'], 'peer@example.test')
        m['Auto-Submitted'] = 'auto-replied'
        self.assertTrue(parse_reply(m.as_bytes())['automatic'])

    def test_checkpoints_bounded_uid_range_only_after_success(self):
        imap = Mock()
        imap.select.return_value = ('OK', [b'3'])
        imap.response.side_effect = lambda k: (k,[b'3' if k=='UIDNEXT' else b'8'])
        imap.uid.side_effect = [('OK',[b'2']),('OK',[(b'data', b'From: a@example.test\nSubject: Hello\n\nYes')])]
        send = Mock(side_effect=[{'cursor':1}, RuntimeError('temporary failure')])
        with self.assertRaises(RuntimeError):
            poll(imap, send)
        self.assertEqual(send.call_count, 2)
        self.assertEqual(send.call_args.args[0], 'message')
        self.assertEqual(send.call_args.kwargs['uid'], 2)
        imap.select.assert_called_once_with('INBOX', readonly=True)
        self.assertIn('BODY.PEEK', imap.uid.call_args.args[-1])

    def test_empty_initial_inbox_does_not_read_history(self):
        box=Mock()
        box.select.return_value=('OK',[b'5'])
        box.response.side_effect=lambda k:(k,[b'6'])
        send=Mock(return_value={'cursor':5})
        poll(box,send)
        box.uid.assert_not_called()
        self.assertEqual(send.call_args_list[0].kwargs['baseline'],5)
        self.assertEqual(send.call_args.args[0],'finish')
