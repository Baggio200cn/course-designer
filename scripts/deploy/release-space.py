#!/usr/bin/env python3
"""Read-only peak estimate. Never invokes the backup pruner or writes course data."""
import argparse
import json
import sys

GIB = 1024 ** 3


def measure(free, data, database, history, dependencies, web, source, health,
            inflight=None, scratch=None, rollback=None, reserve=10 * GIB):
    numbers = [free, data, database, history, dependencies, web, source, reserve]
    numbers += [n for n in (inflight, scratch, rollback) if n is not None]
    if any(type(x) is not int or x < 0 for x in numbers) or reserve < 10 * GIB:
        raise ValueError('Invalid or negative byte estimate')
    jobs = health.get('jobs') if isinstance(health, dict) else None
    known = (isinstance(jobs, dict) and health.get('ok') is True and
             all(type(jobs.get(k)) is int and jobs[k] >= 0 for k in ('running', 'queued', 'live')))
    waiting = max(jobs['running'] + jobs['queued'], jobs['live']) if known else None
    if inflight is None and waiting == 0 and health.get('busy') is False:
        inflight = 0
    # Existing archives already consume space on the measured filesystem. Do not count them twice.
    # Size of the current tree is a planning bound, never a guarantee about a future install.
    unpack = max(scratch or 0, 2 * (dependencies + web + source))
    recovery = max(rollback or 0, dependencies + web + source)
    # tar headers, pg_dump expansion and temporary output. Recheck measured free space after each step.
    backup_padding = ((data + database + 9) // 10 + 64 * 1024 ** 2) if data + database else 0
    need = reserve + data + database + backup_padding + unpack + recovery
    unknown = inflight is None or (inflight == 0 and (waiting != 0 or health.get('busy') is not False))
    if not unknown:
        need += inflight
    return {'warningGoalBytes': 30 * GIB, 'warning': free < 30 * GIB,
            'freeBytes': free, 'existingBackupBytes': history, 'jobs': waiting,
            'components': {'dataBackup': data, 'databaseBackup': database, 'backupMargin': backup_padding,
                           'inFlight': inflight, 'tempAndBuild': unpack, 'rollback': recovery, 'floor': reserve},
            'requiredBytes': None if unknown else need, 'shortfallBytes': None if unknown else max(0, need - free),
            'status': 'unknown-work' if unknown else 'stop' if free < need else 'ready',
            'mayStart': not unknown and free >= need}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for key in ('free', 'data', 'database', 'history', 'dependencies', 'web', 'source'):
        p.add_argument('--'+key, type=int, required=True)
    for key in ('inflight', 'scratch', 'rollback'):
        p.add_argument('--'+key, type=int)
    p.add_argument('--health', action='store_true', help='read live job counts from stdin')
    args = vars(p.parse_args())
    try:
        health = json.load(sys.stdin) if args.pop('health') else {}
        result = measure(**args, health=health)
    except (ValueError, TypeError, KeyError):
        result = {'mayStart': False, 'status': 'invalid-input'}
    print(json.dumps(result, sort_keys=True))
    return 0 if result['mayStart'] else 2


if __name__ == '__main__':
    sys.exit(main())
