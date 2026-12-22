"use client";

import {
    trackContact,
    type ContactLocation,
    type ContactMethod,
} from "@/lib/analytics";
import { PhoneContactLink } from "@/components/contact/phone-contact-link";

/**
 * 문의 창구(전화·카카오톡·이메일)로 연결하는 공통 링크 (#336).
 *
 *  고객 문의 전환을 측정할 `tel:` · 카카오톡 채널(COMPANY.kakaoUrl) · `mailto:` 링크에 쓴다.
 *  파트너 대상 안내(partner-evidence-notice)·토큰 결제 화면(`/pay/*`)·예약 흐름 안 링크는
 *  고객 문의 전환 수치를 오염시키지 않도록 의도적으로 제외한다(각 파일에 사유 주석).
 *  클릭하면 GA4 `contact` · Pixel `Contact` 를 보내며, 채널은 href 에서 정한다.
 *
 *    tel:     → method "phone"
 *    mailto:  → method "email"
 *    그 밖(카카오톡 채널 등 외부 주소) → method "kakao", 새 탭으로 연다
 *
 *  `location` 은 버튼이 놓인 위치다. 같은 채널이라도 어느 화면에서 눌렀는지 구분한다.
 *
 *  ⚠️ 이벤트 이름(contact · Contact)은 그대로 둔다. 지금까지의 집계와 끊기면 전후 비교가
 *     불가능해진다. 파라미터(method · location)만 늘렸다.
 *
 *  `tel:` 는 PhoneContactLink 로 넘긴다(#304) — PC 에서는 전화 앱 대신 번호·QR·
 *  카카오톡 안내 모달을 연다. 이벤트는 PC·모바일 모두 클릭당 한 번 보낸다.
 */

/** href 로 문의 채널을 정한다 */
export function contactMethodOf(href: string): ContactMethod {
    if (href.startsWith("tel:")) return "phone";
    if (href.startsWith("mailto:")) return "email";
    return "kakao";
}

export function ContactLink({
    href,
    location,
    className,
    children,
}: {
    /** tel: · mailto: · 카카오톡 채널 주소 */
    href: string;
    /** 버튼이 놓인 위치 (GA4 contact 의 location) */
    location: ContactLocation;
    className?: string;
    children: React.ReactNode;
}) {
    const method = contactMethodOf(href);
    const onClick = () => trackContact(method, location);

    if (method === "phone") {
        return (
            <PhoneContactLink
                href={href}
                className={className}
                onClick={onClick}
            >
                {children}
            </PhoneContactLink>
        );
    }
    return (
        <a
            href={href}
            onClick={onClick}
            className={className}
            // 카카오톡 채널 같은 외부 주소만 새 탭으로 연다. mailto: 는 메일 앱이 처리한다.
            {...(method === "kakao"
                ? { target: "_blank", rel: "noreferrer noopener" }
                : {})}
        >
            {children}
        </a>
    );
}
