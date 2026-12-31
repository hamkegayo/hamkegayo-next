"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { kstDateTime } from "@/lib/format";

export type AdminAccountRow = {
    profile_id: string;
    name: string;
    email: string | null;
    duty: string | null;
    status: string;
    must_change_password: boolean;
    has_mfa: boolean;
    granted_at: string | null;
    granted_by_name: string | null;
};

type Action = "SUSPEND" | "RESTORE" | "REVOKE" | "REISSUE";

const ACTIONS: Record<Action, { label: string; path: string; done: string }> = {
    SUSPEND: { label: "정지", path: "status", done: "계정을 정지했습니다." },
    RESTORE: {
        label: "정지 해제",
        path: "status",
        done: "정지를 해제했습니다.",
    },
    REVOKE: {
        label: "권한 말소",
        path: "revoke",
        done: "권한을 말소했습니다.",
    },
    REISSUE: {
        label: "임시 비밀번호 재발급",
        path: "reissue-password",
        done: "임시 비밀번호를 새로 발급했습니다.",
    },
};

const STATUS_LABEL: Record<string, string> = {
    ACTIVE: "활성",
    SUSPENDED: "정지",
};

export function AdminAccountList({
    accounts,
    selfId,
}: {
    accounts: AdminAccountRow[];
    selfId: string;
}) {
    const router = useRouter();
    const [selected, setSelected] = useState<{
        id: string;
        action: Action;
    } | null>(null);
    const [reason, setReason] = useState("");
    const [issued, setIssued] = useState<{
        email: string;
        temporaryPassword: string;
    } | null>(null);
    const [pending, startTransition] = useTransition();

    const activeRoots = accounts.filter(
        (a) => a.duty === "전체" && a.status === "ACTIVE",
    ).length;

    const open = (id: string, action: Action) => {
        setSelected({ id, action });
        setReason("");
    };

    const submit = (event: React.FormEvent, account: AdminAccountRow) => {
        event.preventDefault();
        if (!selected) return;
        const { action } = selected;
        startTransition(async () => {
            const response = await fetch(
                `/api/admin/accounts/admin/${ACTIONS[action].path}`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        targetId: account.profile_id,
                        reason,
                        ...(ACTIONS[action].path === "status" && {
                            status:
                                action === "SUSPEND" ? "SUSPENDED" : "ACTIVE",
                        }),
                    }),
                },
            ).catch(() => null);
            const result = (await response?.json().catch(() => null)) as {
                temporaryPassword?: string;
                message?: string;
            } | null;
            if (!response?.ok) {
                toast.error(result?.message ?? "처리에 실패했습니다.");
                return;
            }
            if (result?.temporaryPassword) {
                setIssued({
                    email: account.email ?? account.name,
                    temporaryPassword: result.temporaryPassword,
                });
            }
            setSelected(null);
            toast.success(ACTIONS[action].done);
            router.refresh();
        });
    };

    return (
        <section className="border-border bg-background rounded-2xl border p-6 md:p-8">
            <h2 className="text-lg font-bold">관리자 계정</h2>
            <p className="text-description-foreground mt-1 text-sm">
                정지·말소·재발급은 대상의 로그인 세션을 즉시 끊습니다. 말소한
                계정은 잠겨 다시 로그인할 수 없습니다. 본인 계정과 마지막 루트
                관리자는 변경할 수 없습니다.
            </p>

            {issued && (
                <div
                    role="status"
                    className="bg-muted/50 mt-4 rounded-xl p-4 text-sm"
                >
                    <p>
                        로그인 이메일: <strong>{issued.email}</strong>
                    </p>
                    <p className="mt-1 break-all">
                        임시 비밀번호:{" "}
                        <strong>{issued.temporaryPassword}</strong>
                    </p>
                    <p className="text-description-foreground mt-2 text-xs">
                        승인된 메신저 또는 대면으로 즉시 전달해 주세요. 화면을
                        벗어나면 다시 조회할 수 없습니다.
                    </p>
                </div>
            )}

            <ul className="divide-border mt-4 divide-y">
                {accounts.map((account) => {
                    const isSelf = account.profile_id === selfId;
                    const lastRoot =
                        account.duty === "전체" &&
                        account.status === "ACTIVE" &&
                        activeRoots <= 1;
                    const actions: Action[] = [
                        account.status === "ACTIVE" ? "SUSPEND" : "RESTORE",
                        "REVOKE",
                        "REISSUE",
                    ];
                    const current =
                        selected?.id === account.profile_id
                            ? selected.action
                            : null;

                    return (
                        <li key={account.profile_id} className="py-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="font-semibold">
                                        {account.name}
                                        {isSelf && " (본인)"}
                                        <span className="bg-muted ml-2 rounded-md px-2 py-0.5 text-xs">
                                            {account.duty === "전체"
                                                ? "루트"
                                                : account.duty === "운영"
                                                  ? "운영"
                                                  : "유형 없음"}
                                        </span>
                                        <span
                                            className={`ml-2 text-xs ${account.status === "ACTIVE" ? "text-description-foreground" : "font-bold text-red-600"}`}
                                        >
                                            {STATUS_LABEL[account.status] ??
                                                account.status}
                                        </span>
                                    </p>
                                    <p className="text-muted-foreground text-sm break-all">
                                        {account.email}
                                    </p>
                                    <p className="text-muted-foreground mt-1 text-xs">
                                        첫 비밀번호{" "}
                                        {account.must_change_password
                                            ? "변경 전"
                                            : "변경 완료"}
                                        {" · "}2단계 인증{" "}
                                        {account.has_mfa ? "완료" : "미등록"}
                                        {account.granted_at &&
                                            ` · 발급 ${kstDateTime(account.granted_at) ?? account.granted_at}`}
                                        {` · 발급자 ${account.granted_by_name ?? "-"}`}
                                    </p>
                                </div>
                                {isSelf || lastRoot ? (
                                    <p className="text-muted-foreground text-xs">
                                        {isSelf
                                            ? "본인 계정은 변경할 수 없습니다."
                                            : "마지막 루트 관리자는 변경할 수 없습니다."}
                                    </p>
                                ) : (
                                    <div className="flex flex-wrap gap-2">
                                        {actions.map((action) => (
                                            <button
                                                key={action}
                                                type="button"
                                                disabled={pending}
                                                onClick={() =>
                                                    open(
                                                        account.profile_id,
                                                        action,
                                                    )
                                                }
                                                className="border-border rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
                                            >
                                                {ACTIONS[action].label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {current && (
                                <form
                                    onSubmit={(event) => submit(event, account)}
                                    className="bg-muted/50 mt-3 rounded-xl p-4"
                                >
                                    <label
                                        htmlFor={`reason-${account.profile_id}`}
                                        className="text-sm font-semibold"
                                    >
                                        {ACTIONS[current].label} 사유 (5~500자)
                                    </label>
                                    <textarea
                                        id={`reason-${account.profile_id}`}
                                        value={reason}
                                        onChange={(event) =>
                                            setReason(event.target.value)
                                        }
                                        minLength={5}
                                        maxLength={500}
                                        required
                                        disabled={pending}
                                        className="border-input bg-background mt-2 w-full rounded-lg border p-3"
                                    />
                                    <div className="mt-2 flex gap-2">
                                        <button
                                            disabled={
                                                pending ||
                                                reason.trim().length < 5
                                            }
                                            className="bg-brand text-brand-foreground rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50"
                                        >
                                            {pending
                                                ? "처리 중…"
                                                : `${ACTIONS[current].label} 확인`}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={pending}
                                            onClick={() => setSelected(null)}
                                            className="border-border bg-background rounded-lg border px-4 py-2 text-sm font-semibold"
                                        >
                                            취소
                                        </button>
                                    </div>
                                </form>
                            )}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
