#!/usr/bin/env bash
# 이청 통합 관리자 인증 Trip SQL 검사 + 교환·폐기 동시 실행 검사 (로컬·CI 전용 임시 DB, 운영 접속 없음)
# 사용: PSQL="psql -h localhost -U postgres" bash tests/sql/central-admin.sh   (기본 PSQL=psql)
set -euo pipefail
PSQL=${PSQL:-psql}; db=${CA_DB:-central_admin_check}
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
$PSQL -q -c "drop database if exists $db" -c "create database $db"
q() { $PSQL -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }
q -f "$here/password-recovery-mock.sql" >/dev/null
q -f "$root/db-drafts/central-admin.sql" >/dev/null
q -f "$here/central-admin-checks.sql" -At | tail -1

# 동시 실행: 폐기(revoke)가 연결 행을 잡고 있는 동안 들어온 교환(claim)은 기다렸다가, 폐기 이전 토큰이면 거부되어야 한다.
$PSQL -q -c "drop database if exists $db" -c "create database $db"
q -f "$here/password-recovery-mock.sql" >/dev/null
q -f "$root/db-drafts/central-admin.sql" >/dev/null
q <<'SQL'
insert into auth.users(id, email) values ('00000000-0000-4000-8000-000000000001', 'op@example.com');
insert into travel_shared.app_operator values ('00000000-0000-4000-8000-000000000001');
insert into travel_shared.central_admin_links(central_user_id, trip_account) values ('99999999-9999-4999-8999-999999999999', '00000000-0000-4000-8000-000000000001');
SQL
old_iat=$(q -At -c "select floor(extract(epoch from now()))::bigint - 5")
q <<SQL &
begin; set local role service_role;
select public.travel_central_admin_service('{"action":"revoke","central_user_id":"99999999-9999-4999-8999-999999999999"}');
select pg_sleep(2);
commit;
SQL
sleep 0.5
claim=$(q -At <<SQL
set role service_role;
select public.travel_central_admin_service('{"action":"claim","central_user_id":"99999999-9999-4999-8999-999999999999","central_session_id":"99999999-0000-4000-8000-000000000001","token_iat":$old_iat}');
SQL
)
wait
[ "$claim" = '{"ok": false, "reason": "revoked"}' ] && echo "central admin race check: PASS (폐기 중 들어온 이전 토큰 교환은 대기 후 거부)" || { echo "FAIL: race claim=$claim"; exit 1; }
n=$(q -At -c "select count(*) from travel_shared.central_admin_exchanges")
[ "$n" = 0 ] || { echo "FAIL: 거부된 교환이 기록됨 ($n)"; exit 1; }
$PSQL -q -c "drop database if exists $db"
