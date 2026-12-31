import Link from "next/link";

import { kstDateTime } from "@/lib/format";
import { createClient } from "@/utils/supabase/server";
import { AdminAccountForm } from "./admin-account-form";
import { AdminAccountList, type AdminAccountRow } from "./admin-account-list";
import { PartnerAccountForm } from "./partner-account-form";

type RoleGrantRow = {
    id: string;
    action: string;
    reason: string | null;
    created_at: string;
    actor_name: string | null;
    target_name: string | null;
    target_email: string | null;
};

const GRANT_LABEL: Record<string, string> = {
    GRANT: "권한 부여",
    REVOKE: "권한 말소",
    SUSPEND: "정지",
    RESTORE: "정지 해제",
    REISSUE: "임시 비밀번호 재발급",
};

export default async function AdminAccountsPage() {
    const supabase = await createClient();
    const [{ data: allowed }, { data: isRoot }, { data: userData }] =
        await Promise.all([
            supabase.rpc("can_issue_accounts"),
            supabase.rpc("can_manage_admins"),
            supabase.auth.getUser(),
        ]);
    if (allowed !== true)
        return <p>계정 발급 권한과 2단계 인증이 필요합니다.</p>;

    // 관리자 목록·이력은 루트만 조회한다. DB 도 같은 조건으로 거절한다.
    const [accounts, grants] =
        isRoot === true
            ? await Promise.all([
                  supabase.rpc("admin_list_admin_accounts"),
                  supabase.rpc("admin_list_role_grants", { p_limit: 50 }),
              ])
            : [null, null];
    const history = (grants?.data ?? []) as RoleGrantRow[];

    return (
        <div className="mx-auto w-full max-w-6xl">
            <Link href="/admin" className="text-brand text-sm underline">
                관리자 홈
            </Link>
            <h1 className="mt-4 text-2xl font-bold">
                {isRoot === true ? "전용 계정 관리" : "파트너 계정 발급"}
            </h1>
            <p className="text-description-foreground mt-2 text-sm">
                개인 이용 계정을 승격하지 않고 업무별 전용 계정을 발급합니다.
            </p>

            {isRoot === true && (accounts?.error || grants?.error) && (
                <p role="alert" className="mt-6 font-semibold text-red-600">
                    관리자 목록 또는 변경 이력을 불러오지 못했습니다. 새로고침해
                    주세요.
                </p>
            )}
            {accounts && !accounts.error && (
                <div className="mt-6">
                    <AdminAccountList
                        accounts={(accounts.data ?? []) as AdminAccountRow[]}
                        selfId={userData.user?.id ?? ""}
                    />
                </div>
            )}

            <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
                {isRoot === true && <AdminAccountForm />}
                <PartnerAccountForm />
            </div>

            {grants && !grants.error && (
                <section className="border-border bg-background mt-6 rounded-2xl border p-6 md:p-8">
                    <h2 className="text-lg font-bold">최근 권한 변경 이력</h2>
                    {history.length === 0 ? (
                        <p className="text-muted-foreground mt-3 text-sm">
                            기록이 없습니다.
                        </p>
                    ) : (
                        <ul className="divide-border mt-3 divide-y">
                            {history.map((row) => (
                                <li
                                    key={row.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                                >
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold">
                                            {GRANT_LABEL[row.action] ??
                                                row.action}
                                            {" · "}
                                            {row.target_name}
                                            {row.target_email &&
                                                ` (${row.target_email})`}
                                        </p>
                                        <p className="text-muted-foreground mt-0.5 text-xs">
                                            {row.reason ?? "-"} · 처리자{" "}
                                            {row.actor_name ?? "-"}
                                        </p>
                                    </div>
                                    <span className="text-muted-foreground text-xs">
                                        {kstDateTime(row.created_at) ??
                                            row.created_at}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            )}
        </div>
    );
}
