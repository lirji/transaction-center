"""反例必须不能放过旧构建、缺失报告或被跳过的专项检查。"""
import tempfile
import unittest
from pathlib import Path

from payment import CASES, inspect, report


class PaymentEvidenceTest(unittest.TestCase):
    def test_missing_and_skipped_or_failed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            folder = root / 'transaction-server/target/surefire-reports'
            folder.mkdir(parents=True)
            path = folder / 'TEST-ConsoleIntegrationIT.xml'
            cls, name = CASES['frontend']['browser'][0]
            xml = (f'<testsuite name="{cls}" tests="1" failures="0" errors="0" skipped="0">'
                   f'<testcase classname="{cls}" name="{name}"></testcase></testsuite>')
            with self.assertRaises(ValueError):
                inspect(root, 'frontend')
            path.write_text(xml)
            self.assertEqual(1, inspect(root, 'frontend'))
            for altered in [xml.replace(name, 'other'), xml.replace('tests="1"', 'tests="2"'),
                            xml.replace('skipped="0"', 'skipped="1"'),
                            *[xml.replace('</testcase>', f'<{tag}/></testcase>')
                              for tag in ['skipped', 'failure', 'error', 'flakyFailure']]]:
                path.write_text(altered)
                with self.assertRaises(ValueError):
                    inspect(root, 'frontend')

    def test_same_run_required_and_green_never_authorizes_production(self):
        jobs = {name: {'result': 'success', 'outputs': {'revision': 'abc', 'run': '1', 'passed': '100'}}
                for name in CASES}
        verified = report(jobs, 'abc', '1')
        self.assertTrue(verified['repositoryVerified'])
        self.assertEqual('BLOCKED', verified['production'])
        self.assertFalse(report(jobs, 'def', '1')['repositoryVerified'])
        self.assertFalse(report(jobs, 'abc', '2')['repositoryVerified'])
        jobs['frontend']['result'] = 'cancelled'
        self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
        del jobs['frontend']
        self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
