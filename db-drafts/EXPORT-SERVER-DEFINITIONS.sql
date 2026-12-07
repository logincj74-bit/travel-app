-- 이청 Trip 서버 정의 내보내기 (읽기 전용)
-- 목적: 운영 Supabase(uuyqhqeautyfveprfjxb)에 실제로 있는 서버 객체 정의를 저장소에 기록해,
--       복구·재구축·다음 개발자 인계에 쓴다.
-- 안전: SELECT만 사용한다. 데이터 행(회원, 여행, 일기, 사진, 경비 내용)은 읽지 않고,
--       시스템 카탈로그의 "정의"만 조회한다. 테이블, 함수, 권한, 정책을 바꾸지 않는다.
-- 사용법: Supabase 대시보드 → SQL Editor → 이 파일 전체를 붙여 넣고 Run
--         → 결과 표 우측 상단 Export(CSV)로 내려받아 개발자에게 전달.
-- 결과 열: section(종류), object(이름), definition(정의 원문)

with
fn as (
  select p.oid, n.nspname, p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prokind = 'f'
    and (
      (n.nspname = 'public' and p.proname like 'travel\_%')
      or n.nspname = 'travel_shared'
    )
),
tbl as (
  select c.oid, n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'travel_shared' and c.relkind in ('r', 'p')
)
select * from (
  -- 1. 함수 정의 (public.travel_* 와 travel_shared 스키마 함수)
  select '1-function' as section,
         fn.nspname || '.' || fn.proname || '(' || pg_get_function_identity_arguments(fn.oid) || ')' as object,
         pg_get_functiondef(fn.oid) as definition
  from fn

  union all
  -- 2. 함수 실행 권한 (anon/authenticated 실행 가능 여부 확인용)
  select '2-function-grant',
         fn.nspname || '.' || fn.proname || '(' || pg_get_function_identity_arguments(fn.oid) || ')',
         coalesce((select string_agg(a::text, ', ') from unnest(p.proacl) a), '(default: PUBLIC execute)')
  from fn join pg_proc p on p.oid = fn.oid

  union all
  -- 3. 테이블 열 구성
  select '3-table-columns',
         tbl.nspname || '.' || tbl.relname,
         string_agg(
           a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
           || case when a.attnotnull then ' not null' else '' end
           || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''),
           E',\n' order by a.attnum)
  from tbl
  join pg_attribute a on a.attrelid = tbl.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  group by tbl.nspname, tbl.relname

  union all
  -- 4. 제약 조건 (기본키, 외래키, 고유, 검사)
  select '4-table-constraint',
         tbl.nspname || '.' || tbl.relname || ' / ' || con.conname,
         pg_get_constraintdef(con.oid)
  from tbl join pg_constraint con on con.conrelid = tbl.oid

  union all
  -- 5. 인덱스
  select '5-index', schemaname || '.' || tablename || ' / ' || indexname, indexdef
  from pg_indexes where schemaname = 'travel_shared'

  union all
  -- 6. 행 수준 보안(RLS) 사용 여부
  select '6-rls',
         tbl.nspname || '.' || tbl.relname,
         'enabled=' || tbl.relrowsecurity || ', forced=' || tbl.relforcerowsecurity
  from tbl

  union all
  -- 7. RLS 정책
  select '7-policy',
         schemaname || '.' || tablename || ' / ' || policyname,
         'for ' || cmd || ' to ' || array_to_string(roles, ',')
         || coalesce(E'\nusing (' || qual || ')', '')
         || coalesce(E'\nwith check (' || with_check || ')', '')
  from pg_policies where schemaname = 'travel_shared'

  union all
  -- 8. 테이블 직접 접근 권한 (anon/authenticated에 직접 권한이 없어야 정상)
  select '8-table-grant',
         table_schema || '.' || table_name,
         string_agg(grantee || ':' || privilege_type, ', ' order by grantee, privilege_type)
  from information_schema.role_table_grants
  where table_schema = 'travel_shared'
  group by table_schema, table_name

  union all
  -- 9. 트리거
  select '9-trigger',
         tbl.nspname || '.' || tbl.relname || ' / ' || t.tgname,
         pg_get_triggerdef(t.oid)
  from tbl join pg_trigger t on t.tgrelid = tbl.oid and not t.tgisinternal
) x
order by section, object;
