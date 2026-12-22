"use client";

import type { ComponentProps } from "react";
import Link from "next/link";

import {
    trackReservationCta,
    type ReservationCtaLocation,
} from "@/lib/analytics";

/**
 * 예약하기(/reservation) CTA 링크 (#336).
 *
 *  next/link 그대로 쓰되 클릭 시 GA4 `reservation_cta_click` 에 버튼 위치(location)를 실어 보낸다.
 *  서버 컴포넌트에서도 쓸 수 있도록 클릭 처리만 클라이언트로 분리했다.
 *  동의가 없으면 trackReservationCta 가 아무것도 보내지 않는다.
 */
export function ReservationCtaLink({
    location,
    onClick,
    href = "/reservation",
    ...rest
}: Omit<ComponentProps<typeof Link>, "href"> & {
    location: ReservationCtaLocation;
    href?: ComponentProps<typeof Link>["href"];
}) {
    return (
        <Link
            href={href}
            onClick={(e) => {
                trackReservationCta(location);
                onClick?.(e);
            }}
            {...rest}
        />
    );
}
