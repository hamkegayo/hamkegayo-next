// #353 duty 이관 — 마이그레이션의 "1. duty 이관" 구간을 그대로 꺼내 begin/rollback 안에서 실행한다.
// 이관은 적용 때 한 번만 돌아서, 옛 값을 가진 행을 만들어 같은 SQL 을 다시 돌려 확인한다.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const migration = readFileSync(
    "supabase/migrations/20260708000126_admin_two_tier_roles.sql",
    "utf8",
);
const section = migration.slice(
    migration.indexOf("-- ---------- 1. duty 이관"),
    migration.indexOf("comment on column public.admin_accounts.duty"),
);
if (!section) throw new Error("이관 구간을 찾지 못했습니다.");

const id = (n) => `00000353-0000-4000-9000-00000000000${n}`;
const fixture = (duties) => `
alter table public.admin_accounts drop constraint admin_accounts_duty_check;
${duties
    .map(
        (duty, i) => `
insert into auth.users(id, email) values ('${id(i)}', 'transfer-${i}@example.invalid');
insert into public.profiles(id, name, role, status) values ('${id(i)}', 'T${i}', 'ADMIN', 'ACTIVE');
insert into public.admin_accounts(profile_id, duty) values ('${id(i)}', ${duty === null ? "null" : `'${duty}'`});`,
    )
    .join("")}
`;

const hasPsql =
    spawnSync(process.platform === "win32" ? "where" : "which", ["psql"], {
        stdio: "ignore",
    }).status === 0;
const dbUrl =
    process.env.DB_URL ??
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!["127.0.0.1", "localhost"].includes(new URL(dbUrl).hostname)) {
    throw new Error("로컬 스택에서만 실행합니다.");
}

function run(sql) {
    const flags = ["-v", "ON_ERROR_STOP=1", "-q"];
    const [cmd, args] = hasPsql
        ? ["psql", [dbUrl, ...flags]]
        : [
              "docker",
              [
                  "exec",
                  "-i",
                  "supabase_db_my-app",
                  "psql",
                  "-U",
                  "postgres",
                  ...flags,
              ],
          ];
    return spawnSync(cmd, args, {
        input: `begin;\n${sql}\nrollback;\n`,
        encoding: "utf8",
    });
}

let failed = 0;
function check(label, result, expectedError) {
    const ok = expectedError
        ? result.status !== 0 && result.stderr.includes(expectedError)
        : result.status === 0;
    console.log(`${ok ? "PASS" : "FAIL"}: ${label}`);
    if (!ok) {
        failed += 1;
        console.log(result.stderr);
    }
}

check(
    "계정·심사·정산은 운영으로 이관되고 이전 값이 이력에 남는다",
    run(`${fixture(["전체", "계정", "심사", "정산"])}
${section}
do $$ begin
  if (select count(*) from public.admin_accounts
       where profile_id in ('${id(1)}', '${id(2)}', '${id(3)}') and duty = '운영') <> 3
     or (select duty from public.admin_accounts where profile_id = '${id(0)}') <> '전체' then
    raise exception 'duty not transferred';
  end if;
  if (select string_agg(reason, '|' order by target_id) from public.admin_role_grants
       where target_id::text like '00000353-0000-4000-9000-%' and actor_id is null and action = 'GRANT')
     is distinct from '#353 관리자 유형 이관: 계정 → 운영|#353 관리자 유형 이관: 심사 → 운영|#353 관리자 유형 이관: 정산 → 운영' then
    raise exception 'history not recorded';
  end if;
end $$;`),
);
for (const [label, duty] of [
    ["null", null],
    ["알 수 없는 값", "기타"],
]) {
    check(
        `duty 가 ${label}이면 적용을 멈춘다`,
        run(`${fixture(["전체", duty])}\n${section}`),
        "비어 있거나 알 수 없는 계정",
    );
}
check(
    "활성 루트가 없으면 적용을 멈춘다",
    run(`update public.profiles set status = 'SUSPENDED' where role = 'ADMIN';
${fixture(["정산"])}
${section}`),
    "활성 루트",
);

process.exit(failed === 0 ? 0 : 1);
