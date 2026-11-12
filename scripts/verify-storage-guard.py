#!/usr/bin/env python3
"""Small real gzip/tar fixtures only; no production files or network access."""
import gzip
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import time
import unittest
import uuid

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('storage_guard', Path(__file__).parent / 'deploy/storage-guard.py')
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class StorageGuardTests(unittest.TestCase):
    def setUp(self):
        self.test_parent = Path(__file__).resolve().parent.parent / 'reports'
        self.test_parent.mkdir(exist_ok=True)
        self.root = self.test_parent / ('storage-guard-test-' + uuid.uuid4().hex)
        self.root.mkdir(mode=0o755)
        self.backups = self.root / 'backups'
        self.backups.mkdir()
        (self.root / 'data').mkdir()
        self.names = [f'data-20261103-{hour:02}0000.tgz' for hour in range(8, 13)]
        for name in self.names:
            with tarfile.open(self.backups / name, 'w:gz') as archive:
                data = b'course material original preserved\n'
                info = tarfile.TarInfo('data/users/teacher/source.txt')
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        self.manifest_path = self.root / 'data/storage-guard-protected.json'
        self.state_path = self.root / 'data/deploy-state.json'
        self.manifest = {'version': 1, 'restoreBases': [self.names[-1]], 'protectedBackups': []}
        self.write_manifest()
        self.state_path.write_text(json.dumps({'dataBackup': str(self.backups / self.names[-1])}), encoding='utf-8')
        self.pg = self.backups / 'pg-20261106-010000.sql.gz'
        self.pg.write_bytes(gzip.compress(b'-- PostgreSQL dump\nCREATE TABLE test();'))
        self.delta = self.backups / 'user-changes-20261106-010000.tgz'
        self.delta.write_bytes(b'never touch')
        self.course = self.root / 'data/teacher.docx'
        self.course.write_bytes(b'never touch teacher data')
        self.lock = self.root / 'release.lock'

    def tearDown(self):
        assert self.root.resolve().parent == self.test_parent.resolve()
        assert self.root.name.startswith('storage-guard-test-')
        shutil.rmtree(self.root)

    def write_manifest(self):
        self.manifest_path.write_text(json.dumps(self.manifest), encoding='utf-8')

    def free(self):
        removed = sum(not (self.backups / n).exists() for n in self.names)
        return int((6.4 + 3.5 * removed) * guard.GIB)

    def run_guard(self, apply=True, free=None):
        return guard.inspect_and_prune(self.root, apply=apply, free_reader=free or self.free, lock_path=self.lock)

    def assert_no_delete(self, result):
        self.assertEqual(result['deleted'], [])
        self.assertTrue(all((self.backups / name).exists() for name in self.names))

    def test_default_dry_run_checks_integrity_without_deletion(self):
        result = self.run_guard(apply=False)
        self.assertEqual(result['status'], 'dry-run')
        self.assertEqual(result['candidates'], self.names[:2])
        self.assert_no_delete(result)

    def test_apply_prunes_oldest_two_keeps_three_and_other_data(self):
        result = self.run_guard()
        self.assertEqual(result['status'], 'cleaned')
        self.assertEqual([x['name'] for x in result['deleted']], self.names[:2])
        self.assertEqual(self.delta.read_bytes(), b'never touch')
        self.assertTrue(self.pg.exists())
        self.assertEqual(self.course.read_bytes(), b'never touch teacher data')

    def test_target_stops_immediately_before_second_candidate(self):
        def free():
            return (6 if (self.backups / self.names[0]).exists() else 13) * guard.GIB
        result = self.run_guard(free=free)
        self.assertEqual(len(result['deleted']), 1)
        self.assertTrue((self.backups / self.names[1]).exists())

    def test_explicit_old_backup_protected_and_insufficient_is_alert(self):
        self.manifest['protectedBackups'] = [self.names[0]]
        self.write_manifest()
        result = self.run_guard()
        self.assertEqual(result['status'], 'insufficient')
        self.assertTrue((self.backups / self.names[0]).exists())
        self.assertEqual([x['name'] for x in result['deleted']], [self.names[1]])

    def test_all_deploy_state_references_including_prose_protected(self):
        (self.backups / 'deploy-state-previous.json').write_text(json.dumps({'restore': 'restore base ' + self.names[0]}), encoding='utf-8')
        result = self.run_guard()
        self.assertTrue((self.backups / self.names[0]).exists())
        self.assertIn(self.names[0], result['protected'])

    def test_corrupt_retained_base_blocks_all_deletions(self):
        (self.backups / self.names[-1]).write_bytes(b'bad archive')
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_gzip_crc_failure_blocks_even_after_tar_eof(self):
        p = self.backups / self.names[-1]
        data = bytearray(p.read_bytes())
        data[-8] ^= 0xFF
        p.write_bytes(data)
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_missing_or_old_pg_blocks_deletion(self):
        os.utime(self.pg, (time.time() - 49 * 3600,) * 2)
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_invalid_pg_blocks_deletion(self):
        self.pg.write_bytes(b'bad pg')
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_missing_manifest_or_invalid_deploy_state_blocks(self):
        self.manifest_path.unlink()
        self.assert_no_delete(self.run_guard())
        self.write_manifest()
        self.state_path.write_text('{', encoding='utf-8')
        self.assert_no_delete(self.run_guard())

    def test_traversal_reference_blocks_deletion(self):
        self.manifest['restoreBases'] = ['../' + self.names[-1]]
        self.write_manifest()
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_hardlink_candidate_blocks_deletion(self):
        try:
            os.link(self.backups / self.names[0], self.root / 'keep-copy.tgz')
        except PermissionError:
            self.skipTest('Sandbox disallows hardlinks; run this test on Linux before enabling')
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_symlink_candidate_blocks_deletion(self):
        p = self.backups / self.names[0]
        original = p.read_bytes()
        p.unlink()
        target = self.root / 'outside.tgz'
        target.write_bytes(original)
        try:
            p.symlink_to(target)
        except OSError:
            p.write_bytes(original)
            self.skipTest('OS disallows unprivileged symlinks')
        result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assertTrue(target.exists())
        self.assert_no_delete(result)

    def test_shared_lock_prevents_concurrent_deletion(self):
        with guard.deployment_lock(self.lock):
            result = self.run_guard()
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_healthy_disk_does_not_require_or_read_backups(self):
        self.manifest_path.unlink()
        result = self.run_guard(free=lambda: 10 * guard.GIB)
        self.assertEqual(result['status'], 'healthy')
        self.assert_no_delete(result)

    def test_state_change_after_verification_blocks_deletion(self):
        validate = guard.validate_archive
        def changed(path, is_full=False):
            validate(path, is_full)
            if not is_full:
                self.manifest['protectedBackups'] = self.names[:2]
                self.write_manifest()
        guard.validate_archive = changed
        try:
            result = self.run_guard()
        finally:
            guard.validate_archive = validate
        self.assertEqual(result['status'], 'blocked')
        self.assert_no_delete(result)

    def test_receipt_is_json_and_no_mail(self):
        result = self.run_guard(apply=False)
        guard.write_receipt(self.root, result)
        actual = json.loads((self.root / 'data/reports/storage/guard-latest.json').read_text(encoding='utf-8'))
        self.assertEqual(actual['status'], 'dry-run')


if __name__ == '__main__':
    unittest.main(verbosity=2)
