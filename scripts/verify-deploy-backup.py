#!/usr/bin/env python3
"""Run the actual deploy script with only absolute production paths remapped to fixtures."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
BASH = os.environ.get('YUKE_TEST_BASH') or shutil.which('bash')
assert BASH, 'bash required'
SOURCE = (ROOT / 'scripts/deploy/deploy.sh').read_text(encoding='utf-8')
WRAPPERS = {
 'git': '''#!/usr/bin/env bash
if [ "$1" = rev-parse ]; then echo abc1234; exit 0; fi
printf 'git %s\\n' "$*" >> "$CALL_LOG"
exit 77
''',
 'systemctl': '''#!/usr/bin/env bash
printf 'systemctl %s\\n' "$*" >> "$CALL_LOG"
exit 77
''',
 'tar': '''#!/usr/bin/env bash
if [ "$1" = czf ]; then
 case "$TEST_CASE" in
  tar-failed) printf 'partial' > "$2"; exit 1 ;;
  data-corrupt) printf 'not gzip' > "$2"; exit 0 ;;
 esac
fi
if [ "$1" = tzf ] && [ "$TEST_CASE" = tar-invalid ]; then exit 1; fi
if command -v cygpath >/dev/null; then
 args=(); for arg in "$@"; do
  case "$arg" in [A-Za-z]:/*) arg="$(cygpath -u "$arg")" ;; esac
  args+=("$arg")
 done
 exec /usr/bin/tar "${args[@]}"
fi
exec /usr/bin/tar "$@"
''',
 'pg_dump': '''#!/usr/bin/env bash
case "$TEST_CASE" in
 pg-failed) printf '%s\\n' '-- partial dump'; exit 1 ;;
 pg-empty) exit 0 ;;
esac
printf '%s\\n' '-- test database' 'CREATE TABLE example(id integer);'
''',
 'gzip': '''#!/usr/bin/env bash
if [ "$#" = 0 ] && [ "$TEST_CASE" = pg-corrupt ]; then
 for archive in "$MOCK_ROOT"/backups/data-*.tgz; do
  if [ -s "$archive" ]; then cat >/dev/null; printf broken; exit 0; fi
 done
fi
exec /usr/bin/gzip "$@"
''',
 'flock': '#!/usr/bin/env bash\nexit 0\n',
}
CASES = ['tar-failed', 'data-corrupt', 'tar-invalid', 'pg-failed', 'pg-empty', 'pg-corrupt', 'valid-backups']
for case in CASES:
 with tempfile.TemporaryDirectory(prefix='deploy-backup-test-', dir=ROOT / 'reports') as temp:
  fixture=Path(temp); app=fixture/'app'; app.mkdir(); (fixture/'data').mkdir(); binpath=fixture/'bin';binpath.mkdir()
  (fixture/'data/course.txt').write_text('preserve this teacher source',encoding='utf-8')
  (fixture/'pg.env').write_text('YUKE_PG_URL=fixture-only\n',encoding='utf-8')
  for name,body in WRAPPERS.items():
   p=binpath/name;p.write_text(body,encoding='utf-8',newline='\n');p.chmod(0o755)
  source=SOURCE.replace('/opt/yuke',fixture.as_posix()).replace('/run/lock/yuke-release-v419.lock',(fixture/'release.lock').as_posix())
  script=fixture/'deploy.sh';script.write_text(source,encoding='utf-8',newline='\n')
  call_log=fixture/'calls.log'
  env=os.environ.copy();env.update(TEST_CASE=case,MOCK_ROOT=fixture.as_posix(),MOCK_BIN=binpath.as_posix(),TEST_SCRIPT=script.as_posix(),CALL_LOG=call_log.as_posix())
  command='if command -v cygpath >/dev/null; then MOCK_BIN="$(cygpath -u "$MOCK_BIN")"; fi; export PATH="$MOCK_BIN:$PATH"; exec bash "$TEST_SCRIPT"'
  result=subprocess.run([BASH,'-c',command],env=env,capture_output=True,text=True,timeout=30)
  calls=call_log.read_text() if call_log.exists() else ''
  log=(fixture/'data/deploy.log').read_text(encoding='utf-8',errors='replace') if (fixture/'data/deploy.log').exists() else result.stderr
  assert result.returncode != 0,(case,'script should terminate before install/restart',log)
  assert 'systemctl' not in calls,(case,calls)
  if case=='valid-backups':
   assert 'git pull --ff-only' in calls,(case,'positive control did not reach pull',log)
  else:
   assert not calls,(case,'backup failure reached code fetch/restart',calls,log)
   assert list((fixture/'backups').glob('data-*.tgz')),(case,'partial backup removed',log)
   if case.startswith('pg-'):assert list((fixture/'backups').glob('pg-*.sql.gz')),(case,'partial PG removed')
  assert (fixture/'data/course.txt').read_text()=='preserve this teacher source'
  print('PASS',case,': no fetch/restart after failed backup' if case!='valid-backups' else ': verified backups reach pull sentinel')
print('7/7 deploy backup gates passed; production paths were replaced, no production access.')
