from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
from unittest import TestCase,main
from unittest.mock import Mock,patch
import json
import uuid
from worker import process

class Account(TestCase):
    def test_isolation_and_replay(self):
        with TemporaryDirectory() as d, patch.dict('os.environ',{'OPENAI_API_KEY':'excluded','WORDPRESS_PASSWORD':'excluded'}):
            path=Path(d)/'job.json'
            path.write_text(json.dumps(dict(schema='sphere.motion.review.v1',version=str(uuid.uuid4()),
                project='90d76f02-69a6-47e2-b77e-7bac5adf6f2c',desktop='1:2',mobile='1:3',reference='timings')))
            login=CompletedProcess([],0,'','Logged in using ChatGPT')
            fake=Mock(side_effect=[CompletedProcess([],0,'','API key'),login,CompletedProcess([],0,'proposal',''),login])
            with self.assertRaises(RuntimeError):
                process(path,Path(d),fake)
            result=process(path,Path(d),fake)
            self.assertEqual((result/'proposal.txt').read_text(),'proposal')
            call=fake.call_args
            self.assertIn('read-only',call.args[0])
            self.assertFalse({'OPENAI_API_KEY','WORDPRESS_PASSWORD'} & set(call.kwargs['env']))
            with self.assertRaises(FileExistsError):
                process(path,Path(d),fake)
if __name__=='__main__':
    main()
