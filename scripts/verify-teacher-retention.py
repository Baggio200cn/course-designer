"""Regression checks for the read-only retention planner and archive verification."""
import datetime as dt
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest


spec = importlib.util.spec_from_file_location(
    'retention_audit', Path(__file__).parent / 'deploy' / 'teacher-retention-audit.py'
)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class RetentionTest(unittest.TestCase):
    def test_expiry_and_hold_reasons(self):
        self.assertEqual(audit.expiry_date('2026-01-30T16:00:00Z'), dt.date(2026, 4, 30))
        self.assertEqual(audit.expiry_date('2023-11-30T10:00:00+08:00'), dt.date(2024, 2, 29))
        with self.assertRaises(ValueError):
            audit.expiry_date('2026-01-31T00:00:00')
        base = dict(firstStoredAt='2026-01-31T00:00:00+08:00', copies=['file-a'],
                    dependencies=[], deliveredReminderDays=[14, 7, 1])
        manifest = dict(schema=1, inventoryComplete=True, objects=[
            dict(base, id='ready'), dict(base, id='unknown', firstStoredAt=None),
            dict(base, id='shared', dependencies=['another-course']),
            dict(base, id='undelivered', deliveredReminderDays=[14, 7]),
            dict(base, id='missing-copy', copies=[]),
        ])
        result = audit.plan(manifest, dt.date(2026, 4, 30))
        self.assertEqual([item['state'] for item in result['objects']], [
            'eligible-for-review', 'unknown-origin', 'dependency-review', 'notice-review', 'inventory-incomplete',
        ])
        self.assertEqual(result['mode'], 'read-only')
        pending = audit.plan(manifest, dt.date(2026, 4, 29))['objects'][3]
        self.assertEqual(pending['dueReminders'], [1])

    def test_replacement_detects_changed_retained_bytes(self):
        def write(path, entries):
            with tarfile.open(path, 'w:gz') as tar:
                for name, content in entries:
                    entry = tarfile.TarInfo(name)
                    entry.size = len(content)
                    tar.addfile(entry, io.BytesIO(content))

        with tempfile.TemporaryDirectory() as tmp:
            old = Path(tmp) / 'old.tgz'
            new = Path(tmp) / 'new.tgz'
            write(old, [('course/expired', b'old'), ('course/keep', b'yes')])
            write(new, [('course/keep', b'yes')])
            live = Path(tmp) / 'live'
            (live / 'course').mkdir(parents=True)
            (live / 'course' / 'expired').write_bytes(b'old')
            self.assertEqual(audit.check_restored_references(live, [
                '/opt/yuke/data/course/expired', '/opt/yuke/data/course/missing',
                '/old/data/course/expired', '/opt/yuke/data/../outside',
            ]), {'present': 1, 'missing': 1, 'outsideDataRoot': 1, 'unsafe': 1})
            inventory = audit.reconcile({'objects': [{
                'id': 'expired', 'path': 'course/expired', 'dependencies': ['shared'],
                'notices': [{'days': 14, 'state': 'delivered', 'receiptId': 'receipt'},
                            {'days': 7, 'state': 'queued', 'receiptId': 'queue'}],
            }]}, live, {'old': old, 'replacement': new})
            self.assertFalse(inventory['inventoryComplete'])
            self.assertEqual(inventory['objects'][0]['copies'], [
                {'kind': 'file', 'path': 'course/expired'},
                {'kind': 'full-backup', 'archive': 'old', 'member': 'course/expired'},
            ])
            self.assertEqual(inventory['objects'][0]['deliveredReminderDays'], [14])
            self.assertEqual(inventory['objects'][0]['dependencies'], ['shared'])
            self.assertTrue(audit.verify_replacement(old, new, ['course/expired'])['verified'])
            self.assertEqual(audit.rehearse_full_restore(old, new, ['course/expired'])['restoredFiles'], 1)
            write(new, [('course/keep', b'bad')])
            with self.assertRaises(ValueError):
                audit.verify_replacement(old, new, ['course/expired'])
            write(new, [('../outside', b'yes')])
            with self.assertRaises(ValueError):
                audit.verify_replacement(old, new, ['course/expired'])


    def test_equal_missing_counts_can_hide_different_missing_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            live = Path(tmp) / 'live'
            restored = Path(tmp) / 'restored'
            live.mkdir()
            restored.mkdir()
            (live / 'a').touch()
            (restored / 'b').touch()
            refs = ['/opt/yuke/data/' + name for name in ('a', 'b', 'c')]
            result = audit.compare_restored_references(live, refs, restored, refs)
            self.assertEqual(result['live']['missing'], result['restored']['missing'])
            self.assertEqual(result['missingInBoth'], 1)
            self.assertEqual(result['missingOnlyLive'], 1)
            self.assertEqual(result['missingOnlyRestored'], 1)
            self.assertNotIn('/opt/yuke', str(result))


if __name__ == '__main__':
    unittest.main()
