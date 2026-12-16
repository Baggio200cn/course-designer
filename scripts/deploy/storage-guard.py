#!/usr/bin/env python3
"""Conservative full-backup pruning. No course data, PG or incremental deletion."""
import argparse
import contextlib
import datetime as dt
import gzip
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import tarfile
import time

GIB = 1024 ** 3
FULL = re.compile(r"data-(\d{8}-\d{6})\.tgz\Z")
PG = re.compile(r"pg-\d{8}-\d{6}\.sql\.gz\Z")
LOCK = Path('/run/lock/yuke-release-v419.lock')


class GuardBlocked(Exception):
    pass


def safe_path(path):
    path = Path(os.path.abspath(path))
    for part in reversed((path, *path.parents)):
        if part.is_symlink():
            raise GuardBlocked('symlink path: ' + str(part))
        if part.exists() and hasattr(os.path, 'isjunction') and os.path.isjunction(part):
            raise GuardBlocked('junction path: ' + str(part))
    return path


def signature(path):
    s = safe_path(path).lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink != 1:
        raise GuardBlocked('not a single-link regular file: ' + str(path))
    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns)


@contextlib.contextmanager
def opened(path):
    expected = signature(path)
    fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
    with os.fdopen(fd, 'rb') as f:
        s = os.fstat(f.fileno())
        if expected != (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns):
            raise GuardBlocked('file changed while opening: ' + str(path))
        yield f
    if signature(path) != expected:
        raise GuardBlocked('file changed while reading: ' + str(path))


def read_json(path):
    with opened(path) as f:
        if os.fstat(f.fileno()).st_size > 2 * 1024 ** 2:
            raise GuardBlocked('oversized protection/state file')
        value = json.loads(f.read().decode('utf-8-sig'))
    if not isinstance(value, dict):
        raise GuardBlocked('state/protection JSON must be an object')
    return value


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)


def full_name(name):
    m = FULL.fullmatch(name)
    if not m:
        return False
    try:
        dt.datetime.strptime(m[1], '%Y%m%d-%H%M%S')
        return True
    except ValueError:
        return False


def resolve_backup(value, backup_dir):
    # Only exact absolute paths or basenames; no traversal or nested directories.
    p = Path(value)
    if p.name != value and (not p.is_absolute() or p.parent != backup_dir):
        raise GuardBlocked('invalid protected backup path: ' + value)
    p = safe_path(backup_dir / p.name)
    signature(p)
    return p


def protections(root, backup_dir):
    manifest_path = root / 'data/storage-guard-protected.json'
    manifest = read_json(manifest_path)
    if manifest.get('version') != 1 or not isinstance(manifest.get('restoreBases'), list) or not manifest['restoreBases']:
        raise GuardBlocked('explicit nonempty restoreBases manifest is required')
    if not isinstance(manifest.get('protectedBackups', []), list):
        raise GuardBlocked('protectedBackups must be an array')
    bases = {resolve_backup(x, backup_dir) for x in manifest['restoreBases']}
    if any(not full_name(p.name) for p in bases):
        raise GuardBlocked('restoreBases must contain full data archives')
    protected = bases | {resolve_backup(x, backup_dir) for x in manifest.get('protectedBackups', [])}
    state_files = {root / 'data/deploy-state.json'}
    state_files.update((root / 'data').glob('deploy-state*.json'))
    state_files.update(backup_dir.glob('deploy-state*.json'))
    snapshots = {manifest_path: signature(manifest_path)}
    for state_path in sorted(state_files):
        value = read_json(state_path)  # Missing, malformed or unreadable state fails closed.
        snapshots[state_path] = signature(state_path)
        for text in strings(value):
            # Protect every archive named anywhere in state, including restore prose.
            for name in re.findall(r'(?<![\w.-])data-\d{8}-\d{6}\.tgz(?![\w.-])', text):
                ref = resolve_backup(name, backup_dir)
                protected.add(ref)
                bases.add(ref)
    return protected, bases, snapshots


def validate_archive(path, is_full=False):
    with opened(path) as f, gzip.GzipFile(fileobj=f, mode='rb') as compressed:
        total = 0
        if is_full:
            count = 0
            with tarfile.open(fileobj=compressed, mode='r|') as archive:
                for member in archive:
                    if member.name != 'data' and not member.name.startswith('data/'):
                        raise GuardBlocked('unexpected full-backup member: ' + member.name)
                    if '..' in Path(member.name).parts:
                        raise GuardBlocked('unsafe archive member')
                    if member.isfile():
                        count += 1
                        stream = archive.extractfile(member)
                        while stream.read(1024 ** 2):
                            pass
            if count == 0:
                raise GuardBlocked('full backup has no data files')
        # Read through gzip trailer: catches CRC errors and truncation after tar EOF.
        while True:
            chunk = compressed.read(1024 ** 2)
            if not chunk:
                break
            total += len(chunk)
        if not is_full and total == 0:
            raise GuardBlocked('empty PG backup')


@contextlib.contextmanager
def deployment_lock(path):
    safe_path(path)
    fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_nlink != 1:
            raise GuardBlocked('unsafe lock file')
        if os.name == 'nt':  # Isolated verification on developer Windows machines.
            import msvcrt
            if os.fstat(fd).st_size == 0:
                os.write(fd, b'0')
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def inspect_and_prune(root, apply=False, free_reader=None, now=None, lock_path=LOCK, release_reserve=0):
    free_reader = free_reader or (lambda: shutil.disk_usage(root).free)
    now = now or time.time()
    trigger = max(10 * GIB, release_reserve)
    target = max(12 * GIB, release_reserve)
    result = {'at': dt.datetime.now(dt.timezone.utc).isoformat(), 'apply': apply,
              'status': 'checking', 'deleted': [], 'candidates': [], 'protected': [],
              'triggerBytes': trigger, 'targetBytes': target, 'warningGoalBytes': 30 * GIB}
    try:
        root = safe_path(root)
        with deployment_lock(lock_path):
            available = free_reader()
            result['warning'] = 'below-planning-target' if available < 30 * GIB else None
            result['freeBeforeBytes'] = available
            result['freeAfterBytes'] = available
            if available >= trigger:
                result['status'] = 'healthy'
                return result
            result['alert'] = 'critical' if available < 5 * GIB else 'low-space'
            backup_dir = safe_path(root / 'backups')
            protected, bases, state_signatures = protections(root, backup_dir)
            archives = sorted((p for p in backup_dir.iterdir() if full_name(p.name)), key=lambda p: p.name, reverse=True)
            signatures = {p: signature(p) for p in archives}
            protected.update(archives[:3])
            result['protected'] = sorted(p.name for p in protected)
            candidates = [p for p in reversed(archives) if p not in protected]
            result['candidates'] = [p.name for p in candidates]
            if not candidates:
                result.update(status='insufficient', reason='No safe redundant full backup; protect data and expand storage.')
                return result
            # Every retained full and explicit restore base must be readable, not just newest.
            verify = bases | {p for p in protected if full_name(p.name)}
            retained_signatures = {p: signature(p) for p in verify}
            for p in sorted(verify):
                validate_archive(p, is_full=True)
            pg_files = [p for p in backup_dir.iterdir() if PG.fullmatch(p.name)]
            recent_pg = [p for p in pg_files if 0 <= now - p.stat().st_mtime <= 48 * 3600]
            if not recent_pg:
                raise GuardBlocked('No PG backup within 48 hours')
            pg = max(recent_pg, key=lambda p: p.stat().st_mtime)
            retained_signatures[pg] = signature(pg)
            validate_archive(pg)
            result['verifiedRestoreBases'] = sorted(p.name for p in verify)
            result['verifiedPg'] = pg.name
            if not apply:
                result['status'] = 'dry-run'
                return result
            for p in candidates:
                if available >= target:
                    break
                for state_path, expected in state_signatures.items():
                    if signature(state_path) != expected:
                        raise GuardBlocked('Protection/deploy state changed; stop deletion')
                for retained, expected in retained_signatures.items():
                    if signature(retained) != expected:
                        raise GuardBlocked('Verified recovery archive changed; stop deletion')
                safe_path(backup_dir)
                if p.parent != backup_dir or not full_name(p.name) or signature(p) != signatures[p]:
                    raise GuardBlocked('Candidate changed or left whitelist')
                p.unlink()
                result['deleted'].append({'name': p.name, 'bytes': signatures[p][2]})
                available = free_reader()
                result['freeAfterBytes'] = available
            result['status'] = 'cleaned' if available >= target else 'insufficient'
            if result['status'] == 'insufficient':
                result['reason'] = 'Safe redundant backups exhausted; no course data/PG/incremental files deleted.'
    except (BlockingIOError, PermissionError) as e:
        result.update(status='blocked', reason='Lock busy or access denied: ' + str(e))
    except Exception as e:
        result.update(status='blocked', reason=str(e))
    return result


def write_receipt(root, result):
    folder = safe_path(Path(root) / 'data/reports/storage')
    folder.mkdir(parents=True, exist_ok=True)
    dest = safe_path(folder / 'guard-latest.json')
    temp = safe_path(folder / ('guard-' + str(os.getpid()) + '.tmp'))
    with open(temp, 'x', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temp, dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default='/opt/yuke')
    parser.add_argument('--apply', action='store_true', help='Actually delete eligible redundant full backups')
    parser.add_argument('--release-reserve-gib', type=int, default=0,
                        help='One-time free-space target including the upcoming release backup')
    args = parser.parse_args()
    if args.release_reserve_gib < 0:
        parser.error('--release-reserve-gib must be nonnegative')
    # An old installed timer may still pass --apply. The production backup tree stays read-only.
    observe_only = Path(args.root).resolve() == Path('/opt/yuke').resolve()
    result = inspect_and_prune(args.root, args.apply and not observe_only, release_reserve=args.release_reserve_gib * GIB)
    result['backupObservationOnly'] = observe_only or not args.apply
    print(json.dumps(result, ensure_ascii=False), flush=True)
    try:
        write_receipt(args.root, result)
    except Exception as e:
        print(json.dumps({'status': 'receipt-failed', 'reason': str(e)}), flush=True)
        return 2
    return 0 if result['status'] in ('healthy', 'cleaned', 'dry-run') else 2


if __name__ == '__main__':
    sys.exit(main())
