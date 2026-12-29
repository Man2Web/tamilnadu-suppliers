#!/bin/zsh
# Runs every billing test on throwaway copies of the local database (about half a minute).
# Tests that share a database name run one after another; the groups run side by side.
#   tests/billing/run-all.sh              all of them
#   tests/billing/run-all.sh items        only the ones whose path contains "items"
cd "${0:A:h}/../.."; ROOT=$PWD; T=tests/billing; ONLY=$1
IDEM=($T/idempotency/*-test.ts(N)); IDEM=(${IDEM#$T/})
O=$ROOT/node_modules/.cache/billing-tests; mkdir -p $O; rm -f $O/*.log(N)
export LC_ALL=en_US.UTF-8; set -a; . ./.env.local; set +a
BASE="${DATABASE_URL%/*}"
export JITI_ALIAS="{\"@\": \"$ROOT/src\"}" JITI_JSX=1
TPL=tns_template_copy
dropdb -h /tmp --if-exists $TPL 2>/dev/null
createdb -h /tmp $TPL && pg_dump -h /tmp tamilnadu_suppliers | psql -h /tmp -q -d $TPL >/dev/null 2>&1
# Tables added since the local database was last updated (safe to run twice)
for m in supabase/migrations/*request_keys*.sql(N) supabase/migrations/*companies_apart*.sql(N) supabase/migrations/*foot_notes*.sql(N); do psql -h /tmp -q -d $TPL -f $m >/dev/null 2>&1; done
group() { local db=$1; shift
  for t in $@; do
    [[ -n $ONLY && $t != *$ONLY* ]] && continue
    [[ -f $T/$t ]] || { echo "MISSING $t"; continue; }
    local s0=$SECONDS l=$O/${t//\//_}.log
    dropdb -h /tmp --if-exists $db 2>/dev/null
    createdb -h /tmp -T $TPL $db || { echo "FAIL $t could not copy the database"; continue; }
    DATABASE_URL="$BASE/$db" node_modules/.bin/jiti $T/$t > $l 2>&1; local code=$?
    local f=$(grep -cE '^ *(FAIL|✗|not ok)' $l) p=$(grep -cE '^ *(PASS|✓|ok )' $l)
    local r=OK; [[ $code -ne 0 || $f -ne 0 || $p -eq 0 ]] && r=FAIL
    echo "$r $t exit=$code fail=$f pass=$p $((SECONDS-s0))s" | tee -a $O/summary.log
    dropdb -h /tmp --if-exists $db
  done }
group tns_fix_bills fixbills/e2e-test.ts fixbills/overdispatch-test.ts fixbills/stock-real-test.ts &
group tns_items items/change-items-test.ts items/edit-bill-test.ts items/money-back-tds-test.ts items/delete-bill-test.ts items/change-company-test.ts items/igst-test.ts items/tds-percent-test.ts items/line-notes-test.ts items/ship-to-test.ts items/bill-resend-test.ts items/edit-new-item-test.ts full-edit-test.ts &
( group tns_fix_quotes quotes-worker/customer-advance-company-test.ts quotes-worker/quote-invoice-test.ts quotes-worker/quote-twice-test.ts; group tns_statement statement/statement-test.ts; group tns_reports reports/reports-test.ts reports/routes-guard-test.ts; group tns_company_reports reports/company-reports-test.ts ) &
( group tns_fix_settings settings-worker/one-way-stock-test.ts settings-worker/settings-fixes-test.ts settings-worker/stock-count-test.ts; group tns_e2e money-fixes-test.ts books-test.ts banking-test.ts; group tns_quote_keys quote-keys/quote-keys-test.ts ) &
( group tns_rename items/product-rename-test.ts; group tns_reflect items/reflect-test.ts; group tns_wa whatsapp/no-link-test.ts; group tns_idem $IDEM ) &
wait
dropdb -h /tmp --if-exists $TPL
echo "---"; echo "tests ok: $(grep -c '^OK' $O/summary.log)  failed: $(grep -c '^FAIL' $O/summary.log)  checks passed: $(sed -E 's/.*pass=([0-9]+).*/\1/' $O/summary.log | paste -sd+ - | bc)   logs: node_modules/.cache/billing-tests"
! grep -q '^FAIL' $O/summary.log
