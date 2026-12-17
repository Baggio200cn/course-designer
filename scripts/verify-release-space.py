#!/usr/bin/env python3
import importlib.util
import pathlib
import tempfile
import shutil
import subprocess
import os
import unittest

ROOT = pathlib.Path(__file__).parent / 'deploy'
spec = importlib.util.spec_from_file_location('release', ROOT / 'release-space.py')
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
G = release.GIB
idle = {'ok': True, 'busy': False, 'jobs': {'queued': 0, 'running': 0, 'live': 0}}


def plan(**patch):
    source = dict(free=18*G, data=G, database=G, history=32*G, dependencies=G, web=G//8, source=G//8, health=idle)
    return release.measure(**{**source, **patch})


class TestRelease(unittest.TestCase):
    def test_warning_is_not_a_release_gate(self):
        a = plan()
        self.assertTrue(a['mayStart'] and a['warning'])
        self.assertFalse(plan(free=30*G)['warning'])
        self.assertFalse(plan(free=32*G, data=25*G)['mayStart'])

    def test_boundary_and_history(self):
        n = plan()['requiredBytes']
        self.assertTrue(plan(free=n)['mayStart'])
        self.assertEqual(plan(free=n-1)['shortfallBytes'], 1)
        self.assertEqual(n, plan(history=64*G)['requiredBytes'])
        for key in ['data','database','inflight','scratch','rollback','dependencies','web','source']:
            self.assertGreater(plan(**{key: 3*G})['requiredBytes'], n)

    def test_unknown_live_work(self):
        for health in [{}, {'ok':False},dict(idle,busy=True),dict(idle,jobs=dict(idle['jobs'],running=1))]:
            self.assertEqual(plan(health=health)['status'],'unknown-work')
            self.assertFalse(plan(health=health,inflight=0)['mayStart'])
        self.assertFalse(plan(health={},inflight=5*G)['mayStart'])
        with self.assertRaises(ValueError):
            plan(rollback=-1)

    @unittest.skipUnless(os.name == 'posix' and shutil.which('bash'), 'Linux release shell')
    def test_real_release_preflight_stops_before_tar(self):
        # Execute only the real preflight function and its call. No deployment body is sourced.
        text = (ROOT/'deploy.sh').read_text(encoding='utf8')
        snippet = text[text.index('check_backup_space()'):text.index('DATA_BYTES=')]
        self.assertNotIn('tar czf', snippet)
        call = next(row for row in text.splitlines() if row.startswith('check_backup_space "$DATA_BYTES"'))
        with tempfile.TemporaryDirectory() as temp:
            folder = pathlib.Path(temp)
            (folder/'scripts/deploy').mkdir(parents=True)
            shutil.copyfile(ROOT/'release-space.py',folder/'scripts/deploy/release-space.py')
            preamble = """set -uo pipefail
APP="$PWD"; BACKUPS="$PWD"; DATA_BYTES=1024; PG_ESTIMATE=2048
WEB_BYTES=1024; TREE_BYTES=1024; DEPENDENCY_BYTES=1024; ARCHIVE_BYTES=2048; PORT=0
say(){ echo "$*"; }
df(){ printf 'Avail\\n%s\\n' "$TEST_AVAILABLE"; }
curl(){ echo '{"ok":true,"busy":false,"jobs":{"live":0,"queued":0,"running":0}}'; }
"""
            for free, expected in [(9 * G, 1), (40 * G, 0)]:
                result = subprocess.run(['bash','-c',preamble+snippet+'\n'+call+'\necho READY_FOR_BACKUP'],
                    cwd=temp,env={'PATH': os.environ['PATH'],'TEST_AVAILABLE':str(free)},
                    capture_output=True, text=True, timeout=10,check=False)
                self.assertEqual(result.returncode, expected, result.stdout+result.stderr)
                self.assertIn('"status": "'+('stop' if expected else 'ready')+'"',result.stdout)
                self.assertEqual('READY_FOR_BACKUP' in result.stdout, not expected)
                self.assertFalse(list(folder.rglob('*.tgz')))

    def test_preflight_precedes_backup_and_switch(self):
        sh = (ROOT/'deploy.sh').read_text(encoding='utf8')
        self.assertLess(sh.index('check_backup_space "$DATA_BYTES" "$PG_ESTIMATE"'), sh.index('tar czf'))
        self.assertLess(sh.index('check_backup_space 0 0'), sh.index('git pull --ff-only'))
        self.assertNotIn('--apply', (ROOT/'yuke-storage-guard.service').read_text(encoding='utf8'))


if __name__ == '__main__':
    unittest.main(verbosity=2)
