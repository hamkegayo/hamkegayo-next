"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { useConsent } from "@/hooks/use-consent";
import { captureFirstTouch } from "@/lib/attribution";

/**
 * 최초 유입 경로(UTM·fbclid·gclid) 저장 (#336).
 *
 *  동의(granted)한 방문자의 URL 에 캠페인 신호가 있으면 1st-party localStorage 에
 *  first-touch 로 보관한다. 동의 전·거부 상태에서는 아무것도 저장하지 않는다.
 *  배너에서 "동의"를 누르는 순간에도 다시 확인한다 — 광고 링크로 들어와 배너에서 동의한 경우.
 *  (useSearchParams 사용으로 Suspense 필요)
 */
export function AttributionCapture() {
    const { granted } = useConsent();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const search = searchParams.toString();

    useEffect(() => {
        if (!granted) return;
        captureFirstTouch(pathname, search);
    }, [granted, pathname, search]);

    return null;
}
