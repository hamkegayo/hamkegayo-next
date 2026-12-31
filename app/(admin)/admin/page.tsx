import type { Metadata } from "next";
import Link from "next/link";
import {
    AlertTriangle,
    ClipboardCheck,
    ScrollText,
    UserX,
    Wallet,
} from "lucide-react";

import { getAdminOverview } from "./_lib/admin.server";
import { LogoutButton } from "./logout-button";
import { COMPENSATION_ENABLED } from "./compensations/kinds";
import { kstDateTime } from "@/lib/format";
import { TRAINING_MATERIALS_READY } from "@/lib/partner-training";

export const metadata: Metadata = {
    title: "관리자",
    robots: { index: false, follow: false },
};

const ACTION_LABEL: Record<string, string> = {
    RESERVATION_LIST: "예약 목록 조회",
    RESERVATION_READ: "예약 상세 열람",
    ADMIN_GRANT: "관리자 권한 부여",
    ADMIN_REVOKE: "관리자 권한 말소",
    ADMIN_PASSWORD_REISSUE: "관리자 임시 비밀번호 재발급",
    ADMIN_ACCOUNT_LIST: "관리자 계정 목록 조회",
    ADMIN_ROLE_HISTORY_LIST: "관리자 권한 이력 조회",
    ACCOUNT_STATUS: "계정 상태 변경",
    QUALIFICATION_REVIEW: "자격 심사",
    QUALIFICATION_FILE_READ: "자격 증빙 열람",
    SETTLEMENT_STATUS: "정산 상태 변경",
    SETTLEMENT_LIST: "정산 목록 조회",
    SETTLEMENT_APPROVE: "정산 승인",
    SETTLEMENT_HOLD: "정산 보류",
    SETTLEMENT_RELEASE: "정산 보류 해제",
    CAMPAIGN_LIST: "이벤트 현황 조회",
    CAMPAIGN_STATUS: "이벤트 상태 변경",
    TRANSFER_RESULT_RECORD: "은행 지급 결과 기록",
    TRANSFER_RESULT_VIEW: "은행 지급 결과 조회",
    RESERVATION_WAITING_LIST: "매칭 대기 예약 목록 조회",
    RESERVATION_CONFIRMED_LIST: "배정 완료 예약 목록 조회",
    RESERVATION_DIRECT_VIEW: "직접 배정 예약 상세 조회",
    RESERVATION_PARTNER_CANDIDATES: "배정 후보 조회",
    RESERVATION_ASSIGN: "파트너 배정",
    RESERVATION_REASSIGN: "파트너 재배정",
    RESERVATION_INTAKE_ACK: "신규 접수 확인",
    RESERVATION_INTAKE_RESEND: "신규 접수 알림 재발송",
    RESERVATION_MATCH_FAILED: "매칭 실패 처리",
    RESERVATION_FAILURE_NOTICE: "매칭 실패 고객 안내 기록",
    RESERVATION_REFUND_ISSUES: "환불·안내 추적 목록 조회",
    RESERVATION_REFUND_RETRY: "환불 재시도",
    RESERVATION_REFUND_PG_CONFIRMED: "PG 취소 수동 확인",
    RESERVATION_CUSTOMER_NOTICE: "확정 안내 문자 완료 기록",
    PAYMENT_INCIDENT_LIST: "결제 사고 목록 조회",
    PAYMENT_INCIDENT_STATUS: "결제 사고 상태 변경",
    PAYMENT_INCIDENT_CONTACT: "결제 사고 고객 안내 기록",
    PARTNER_ACCOUNT_ISSUE: "파트너 계정 발급",
    SOCIAL_UNLINK_LIST: "카카오 연결 해제 목록 조회",
    SOCIAL_UNLINK_RESOLVE: "카카오 연결 해제 처리",
    MEMBER_WITHDRAWAL_LOOKUP: "운영자 탈퇴 대상 회원 조회",
    ADMIN_MEMBER_WITHDRAW: "운영자 회원 탈퇴 처리",
};

function formatAt(iso: string): string {
    return kstDateTime(iso) ?? iso;
}

export default async function AdminHome() {
    const overview = await getAdminOverview();

    const cards = [
        {
            icon: ClipboardCheck,
            label: "자격 심사 대기",
            value: overview.pendingQualifications,
            href: "/admin/qualifications",
        },
        {
            icon: Wallet,
            label: "지급 대기 정산",
            value: overview.pendingSettlements,
            href: "/admin/settlements",
        },
        {
            icon: ScrollText,
            label: "예약",
            value: overview.reservationCount,
            href: "/admin/reservations",
        },
        {
            icon: AlertTriangle,
            label: "미처리 결제 사고",
            value: overview.openPaymentIncidents,
            href: "/admin/payments",
            unavailable: overview.paymentIncidentSummaryUnavailable,
        },
        {
            icon: UserX,
            label: "미처리 카카오 연결 해제",
            value: overview.openSocialUnlinks,
            href: "/admin/social-unlinks",
            unavailable: overview.socialUnlinkSummaryUnavailable,
        },
    ];

    return (
        <div>
            <h1 className="text-foreground text-2xl font-extrabold md:text-3xl">
                관리자
            </h1>
            {overview.isRoot !== null && (
                <p className="bg-muted mt-3 inline-block rounded-md px-2.5 py-1 text-sm font-bold">
                    {overview.isRoot ? "루트 관리자" : "운영 관리자"}
                </p>
            )}
            <p className="text-muted-foreground mt-2 text-sm">
                {overview.name} 님으로 로그인했습니다. 2단계 인증 완료
                상태입니다.
            </p>

            <Link
                href="/admin/campaigns/opening"
                className="text-brand mt-4 inline-block font-bold"
            >
                오픈 이벤트 관리
            </Link>
            <Link
                href="/admin/service-exceptions"
                className="text-brand ml-4 text-sm underline"
            >
                예외 종료 운영 확인
            </Link>

            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {cards.map(
                    ({
                        icon: Icon,
                        label,
                        value,
                        href,
                        unavailable = false,
                    }) => {
                        const content = (
                            <>
                                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                                    <Icon className="size-4" />
                                    {label}
                                </p>
                                <p className="text-foreground mt-2 text-3xl font-extrabold">
                                    {unavailable
                                        ? "확인 필요"
                                        : value.toLocaleString()}
                                </p>
                                {label === "미처리 결제 사고" &&
                                    !unavailable &&
                                    overview.criticalPaymentIncidents > 0 && (
                                        <p className="mt-2 text-xs font-bold text-red-600">
                                            최상{" "}
                                            {overview.criticalPaymentIncidents}
                                            건
                                        </p>
                                    )}
                            </>
                        );

                        return href ? (
                            <Link
                                key={label}
                                href={href}
                                className="border-border bg-background hover:border-brand rounded-2xl border p-6 transition-colors"
                            >
                                {content}
                            </Link>
                        ) : (
                            <div
                                key={label}
                                className="border-border bg-background rounded-2xl border p-6"
                            >
                                {content}
                            </div>
                        );
                    },
                )}
            </div>

            <div className="border-border bg-background mt-5 rounded-2xl border p-6 md:p-7">
                <h2 className="text-foreground text-lg font-bold">
                    내 접속기록
                </h2>
                <p className="text-description-foreground mt-1 text-sm leading-relaxed">
                    개인정보 열람 이력은 법령에 따라 2년간 보관됩니다.
                </p>

                {overview.recentAccess.length === 0 ? (
                    <div className="text-muted-foreground mt-4 rounded-xl border border-dashed px-6 py-10 text-center text-sm">
                        기록이 없습니다.
                    </div>
                ) : (
                    <ul className="divide-border mt-4 divide-y">
                        {overview.recentAccess.map((r) => (
                            <li
                                key={r.id}
                                className="flex items-center justify-between gap-4 py-3"
                            >
                                <div className="min-w-0">
                                    <p className="text-foreground font-semibold">
                                        {ACTION_LABEL[r.action] ?? r.action}
                                    </p>
                                    {r.reason && (
                                        <p className="text-muted-foreground mt-0.5 truncate text-xs">
                                            {r.reason}
                                        </p>
                                    )}
                                </div>
                                <span className="text-muted-foreground shrink-0 text-xs">
                                    {formatAt(r.occurredAt)}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <Link
                href="/admin/accounts"
                className="text-brand mt-6 mr-5 inline-block font-semibold underline"
            >
                {overview.isRoot
                    ? "관리자·파트너 계정 관리"
                    : "파트너 계정 발급"}
            </Link>
            <Link
                href="/admin/qualifications"
                className="text-brand mt-6 inline-block font-semibold underline"
            >
                파트너 자격 심사
            </Link>
            {TRAINING_MATERIALS_READY && (
                <Link
                    href="/admin/trainings"
                    className="text-brand mt-6 ml-4 inline-block font-semibold underline"
                >
                    파트너 교육 이수
                </Link>
            )}
            <Link
                href="/admin/review-publications"
                className="text-brand ml-5 font-semibold underline"
            >
                후기 공개 관리
            </Link>
            <Link
                href="/admin/withdrawals"
                className="text-brand ml-5 font-semibold underline"
            >
                운영자 회원 탈퇴
            </Link>
            <div className="mt-6 inline-flex items-center gap-5">
                <Link
                    href="/admin/settlements"
                    className="text-brand inline-block font-semibold underline"
                >
                    정산 관리
                </Link>
                <Link
                    href="/admin/refunds"
                    className="text-brand text-sm underline"
                >
                    미달분 환불 승인
                </Link>
                {COMPENSATION_ENABLED && (
                    <Link
                        href="/admin/compensations"
                        className="text-brand text-sm underline"
                    >
                        귀책 보상 포인트
                    </Link>
                )}
                <LogoutButton />
            </div>
        </div>
    );
}
