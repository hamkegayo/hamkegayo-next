"use client";

import { formatContactPhone } from "@/lib/format";
import { PhoneContactLink } from "./phone-contact-link";

/**
 * 이용자·보호자·인계자 연락처 링크 (#335) — 관리자·파트너 화면용.
 *
 *  모바일은 `tel:` 로 바로 전화하고, PC 는 그 번호의 안내 모달(번호 복사·QR)을 연다. 고객센터 번호가 아니라
 *  `phone` 으로 받은 번호만 쓰므로, 같은 모달이라도 고객센터 번호·상담 시간·카카오톡 문의가 섞이지 않는다.
 *  고객센터 문의 집계(trackContact)는 걸지 않는다 — 고객 연락은 문의 전환이 아니다.
 *
 *  번호가 비어 있으면 아무것도 연결하지 않고 `fallback` 을 그린다.
 */
export function CustomerPhoneLink({
    phone,
    label,
    className,
    fallback = "-",
}: {
    /** 원본 번호(하이픈 유무 무관) */
    phone: string | null | undefined;
    /** 누구의 번호인지 — "이용자 연락처" 등. 모달 제목에 쓴다 */
    label: string;
    className?: string;
    fallback?: string;
}) {
    const digits = (phone ?? "").replace(/\D/g, "");
    if (!digits) return <>{fallback}</>;
    return (
        <PhoneContactLink
            href={`tel:${digits}`}
            contactLabel={label}
            aria-label={`${label} ${formatContactPhone(phone)} 전화`}
            className={
                className ??
                "text-brand font-bold underline-offset-4 hover:underline"
            }
        >
            {formatContactPhone(phone)}
        </PhoneContactLink>
    );
}
