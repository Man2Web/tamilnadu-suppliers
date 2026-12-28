#!/bin/zsh
# Database tests (two people at once, a save that breaks half way, ...). Each file gets its own throwaway copy of the
# local database, under the only name these tests accept. About one minute.
#   tests/run-real-db.sh                       all of them
#   tests/run-real-db.sh tests/dispatch*.ts    only these
cd "${0:A:h}/.."; export LC_ALL=en_US.UTF-8; S=$PWD/node_modules/.cache/real-db-tests; mkdir -p $S
DB=tns_disposable_test_2026
if [ "$(psql -h /tmp -d postgres -Atc "select count(*) from pg_database where datname='$DB'")" = 1 ] && [ ! -f $S/realdb.mine ]; then echo "$DB already exists and is not mine: stopped"; exit 1; fi
touch $S/realdb.mine
dropdb -h /tmp --if-exists tns_realbase 2>/dev/null; createdb -h /tmp tns_realbase; pg_dump -h /tmp tamilnadu_suppliers | psql -h /tmp -q -d tns_realbase >/dev/null 2>&1
export TEST_DB_PASSWORD=$(node -e 'const l=require("fs").readFileSync(".env.local","utf8").split("\n").find(x=>x.startsWith("DATABASE_URL="));process.stdout.write(decodeURIComponent(new URL(l.slice(13).trim().replace(/^["\x27]|["\x27]$/g,"")).password))')
export TEST_DB_ADMIN_USER=$(whoami)
FILES=($@); [[ $#FILES -eq 0 ]] && FILES=(tests/*real-db.test.ts); BAD=0
for f in $FILES; do
  dropdb -h /tmp --if-exists $DB 2>/dev/null; createdb -h /tmp -T tns_realbase $DB
  npx tsx --test --test-force-exit --test-timeout=60000 --test-reporter=tap $f > $S/real-$(basename $f).tap 2>&1 || BAD=1
  echo "$(basename $f): $(grep -E '^# (pass|fail|skipped) ' $S/real-$(basename $f).tap | tr '\n' ' ')"
done
dropdb -h /tmp --if-exists $DB; dropdb -h /tmp --if-exists tns_realbase; rm -f $S/realdb.mine
exit $BAD
