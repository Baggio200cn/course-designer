#!/usr/bin/env python3
"""Read-only teacher retention planning and full tar replacement verification."""
import argparse
import calendar
import datetime as dt
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import tarfile
import tempfile


BEIJING = dt.timezone(dt.timedelta(hours=8))
REMINDERS = (14, 7, 1)


def expiry_date(timestamp):
    if not timestamp:
        return None
    entered = dt.datetime.fromisoformat(timestamp)
    if entered.utcoffset() is None:
        raise ValueError('firstStoredAt requires a timezone')
    date = entered.astimezone(BEIJING).date()
    year, month = divmod(date.year * 12 + date.month - 1 + 3, 12)
    return dt.date(year, month + 1, min(date.day, calendar.monthrange(year, month + 1)[1]))


def plan(manifest, today):
    if manifest.get('schema') != 1 or not isinstance(manifest.get('objects'), list):
        raise ValueError('invalid retention manifest')
    ids = set()
    result = []
    for item in manifest['objects']:
        key = item['id']
        if not isinstance(key, str) or not key or key in ids:
            raise ValueError('invalid or duplicate object ID')
        ids.add(key)
        expires = expiry_date(item.get('firstStoredAt'))
        days = (expires - today).days if expires else None
        dependencies = item.get('dependencies')
        notices = item.get('deliveredReminderDays', [])
        copies = item.get('copies')
        if not isinstance(notices, list) or any(type(day) is not int or day not in REMINDERS for day in notices):
            raise ValueError('invalid delivered reminder days')
        if days is None:
            state = 'unknown-origin'
        elif days > 0:
            state = 'retained'
        elif manifest.get('inventoryComplete') is not True or not isinstance(copies, list) or not copies:
            state = 'inventory-incomplete'
        elif not isinstance(dependencies, list) or dependencies:
            state = 'dependency-review'
        elif any(day not in notices for day in REMINDERS):
            state = 'notice-review'
        else:
            state = 'eligible-for-review'
        result.append({
            'id': key, 'expiresOn': expires.isoformat() if expires else None,
            'state': state, 'copies': copies or [],
            'dueReminders': [day for day in REMINDERS if days is not None and 0 < days <= day and day not in notices],
        })
    return {'schema': 1, 'mode': 'read-only', 'date': today.isoformat(), 'objects': result}


def member_name(value):
    path = PurePosixPath(value)
    if not value or value.startswith('/') or '..' in path.parts or '\\' in value or ':' in value:
        raise ValueError(f'unsafe archive member: {value!r}')
    return str(path)


def archive_inventory(file):
    # Read member payloads and validate the gzip stream without extraction.
    import gzip
    path = Path(file).absolute()
    if any(p.is_symlink() or getattr(p, 'is_junction', lambda: False)() for p in (path, *path.parents)):
        raise ValueError('linked archive path')
    members = {}
    with gzip.open(path, 'rb') as compressed:
        with tarfile.open(fileobj=compressed, mode='r|') as archive:
            for member in archive:
                name = member_name(member.name)
                if name in members or not (member.isdir() or member.isfile()) or member.issparse():
                    raise ValueError(f'unsupported archive member: {name}')
                digest = None
                if member.isfile():
                    with archive.extractfile(member) as contents:
                        hasher = hashlib.sha256()
                        for block in iter(lambda: contents.read(1024 * 1024), b''):
                            hasher.update(block)
                        digest = hasher.hexdigest()
                members[name] = (member.type, member.mode, member.uid, member.gid, member.mtime, member.size, digest)
        while compressed.read(1024 * 1024):
            pass
    return members


def verify_replacement(old, replacement, exclusions):
    if not isinstance(exclusions, list) or any(not isinstance(name, str) for name in exclusions):
        raise ValueError('invalid exclusion list')
    excluded = set(map(member_name, exclusions))
    if not excluded:
        raise ValueError('empty exclusion list')
    old_members = archive_inventory(old)
    if any(name not in old_members or old_members[name][-1] is None for name in excluded):
        raise ValueError('exclusions must identify exact original regular files')
    expected = {name: attrs for name, attrs in old_members.items() if name not in excluded}
    if archive_inventory(replacement) != expected:
        raise ValueError('replacement inventory or retained content differs')
    return {'mode': 'read-only', 'excludedFiles': len(excluded), 'retainedMembers': len(expected), 'verified': True}


def classify_references(root, references, original_root='/opt/yuke/data'):
    """Report counts only. Legacy paths outside the known data root need review."""
    root = Path(root).resolve(strict=True)
    original = PurePosixPath(original_root)
    groups = {key: set() for key in ('present', 'missing', 'outsideDataRoot', 'unsafe')}
    for index, value in enumerate(references):
        if not isinstance(value, str) or '..' in PurePosixPath(value).parts:
            groups['unsafe'].add(index)
            continue
        try:
            relative = PurePosixPath(value).relative_to(original)
        except ValueError:
            groups['outsideDataRoot'].add(value)
            continue
        try:
            target = root / member_name(str(relative))
        except ValueError:
            groups['unsafe'].add(index)
            continue
        if not target.resolve().is_relative_to(root) or any(
            part.is_symlink() or getattr(part, 'is_junction', lambda: False)()
            for part in (target, *target.parents) if part != root
        ):
            groups['unsafe'].add(index)
        else:
            groups['present' if target.is_file() else 'missing'].add(relative)
    return groups


def check_restored_references(root, references, original_root='/opt/yuke/data'):
    return {key: len(values) for key, values in classify_references(root, references, original_root).items()}


def compare_restored_references(live_root, live_refs, restored_root, restored_refs):
    live = classify_references(live_root, live_refs)
    restored = classify_references(restored_root, restored_refs)
    return {
        'live': {key: len(values) for key, values in live.items()},
        'restored': {key: len(values) for key, values in restored.items()},
        'missingInBoth': len(live['missing'] & restored['missing']),
        'missingOnlyLive': len(live['missing'] - restored['missing']),
        'missingOnlyRestored': len(restored['missing'] - live['missing']),
    }


def rehearse_full_restore(old, replacement, exclusions):
    verified = verify_replacement(old, replacement, exclusions)
    expected = archive_inventory(replacement)
    restored = {}
    with tempfile.TemporaryDirectory(prefix='yuke-retention-restore-') as directory:
        root = Path(directory)
        with tarfile.open(replacement, 'r:gz') as archive:
            for member in archive:
                name = member_name(member.name)
                target = root / name
                if not target.resolve().is_relative_to(root.resolve()):
                    raise ValueError('restore member escapes temporary directory')
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                if not member.isfile() or member.issparse() or name in restored:
                    raise ValueError('unsupported or duplicate restore member')
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, target.open('xb') as output:
                    shutil.copyfileobj(source, output)
                with target.open('rb') as saved:
                    restored[name] = hashlib.file_digest(saved, 'sha256').hexdigest()
        files = {name: info[-1] for name, info in expected.items() if info[-1] is not None}
        if restored != files or any((root / member_name(name)).exists() for name in exclusions):
            raise ValueError('restored files do not match the verified replacement')
    return {**verified, 'mode': 'isolated-full-restore', 'restoredFiles': len(restored)}


def reconcile(records, root, archives):
    """Resolve exact file and backup paths from a reviewed operator inventory."""
    root = root.resolve(strict=True)
    indexed = {name: archive_inventory(file) for name, file in archives.items()}
    objects = []
    for item in records['objects']:
        copies = []
        if item.get('path'):
            relative = member_name(item['path'])
            source = root / relative
            if not source.resolve().is_relative_to(root) or any(
                part.is_symlink() or getattr(part, 'is_junction', lambda: False)()
                for part in (source, *source.parents) if part != root
            ):
                raise ValueError('linked or out-of-root course file')
            if source.is_file():
                copies.append({'kind': 'file', 'path': relative})
            for name, members in indexed.items():
                if relative in members and members[relative][-1] is not None:
                    copies.append({'kind': 'full-backup', 'archive': name, 'member': relative})
        notices = [entry['days'] for entry in item.get('notices', [])
                   if entry.get('state') == 'delivered' and entry.get('receiptId')]
        objects.append({
            'id': item['id'], 'firstStoredAt': item.get('firstStoredAt'),
            'copies': copies, 'dependencies': item.get('dependencies'),
            'deliveredReminderDays': notices,
        })
    # Full archives and the live tree cannot attest to PG or incremental copies.
    return {'schema': 1, 'inventoryComplete': False, 'objects': objects}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest='command', required=True)
    audit = commands.add_parser('plan')
    audit.add_argument('manifest', type=Path)
    audit.add_argument('--date', type=dt.date.fromisoformat, default=dt.datetime.now(BEIJING).date())
    reconcile_cmd = commands.add_parser('reconcile')
    reconcile_cmd.add_argument('records', type=Path)
    reconcile_cmd.add_argument('root', type=Path)
    references_cmd = commands.add_parser('verify-references')
    references_cmd.add_argument('root', type=Path)
    references_cmd.add_argument('references', type=Path)
    compare_cmd = commands.add_parser('compare-references')
    for argument in ('live_root', 'live_references', 'restored_root', 'restored_references'):
        compare_cmd.add_argument(argument, type=Path)
    for command in ('verify-full', 'rehearse-full'):
        verify = commands.add_parser(command)
        verify.add_argument('old', type=Path)
        verify.add_argument('replacement', type=Path)
        verify.add_argument('exclusions', type=Path, help='JSON list of exact tar file names')
    args = cli.parse_args()
    try:
        if args.command == 'plan':
            result = plan(json.loads(args.manifest.read_text(encoding='utf-8-sig')), args.date)
        elif args.command == 'reconcile':
            records = json.loads(args.records.read_text(encoding='utf-8-sig'))
            result = reconcile(records, args.root, records.get('fullArchives', {}))
        elif args.command == 'verify-references':
            references = json.loads(args.references.read_text(encoding='utf-8-sig'))
            if not isinstance(references, list):
                raise ValueError('references must be a JSON array')
            result = check_restored_references(args.root, references)
        elif args.command == 'compare-references':
            live = json.loads(args.live_references.read_text(encoding='utf-8-sig'))
            restored = json.loads(args.restored_references.read_text(encoding='utf-8-sig'))
            if not isinstance(live, list) or not isinstance(restored, list):
                raise ValueError('references must be JSON arrays')
            result = compare_restored_references(args.live_root, live, args.restored_root, restored)
        else:
            verify = rehearse_full_restore if args.command == 'rehearse-full' else verify_replacement
            result = verify(args.old, args.replacement, json.loads(args.exclusions.read_text(encoding='utf-8-sig')))
    except (OSError, ValueError, KeyError, TypeError, EOFError, tarfile.TarError) as error:
        cli.exit(2, f'{error}\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
