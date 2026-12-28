"use client";

import { Suspense, useEffect, useState } from "react";
import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";

import { useConsent } from "@/hooks/use-consent";
import { initGa, metaPixelSnippet } from "@/lib/analytics";
import { hasInternalUrl } from "@/lib/analytics-url";

const GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

// 운영 서비스 도메인에서만 로드한다.
//  - Vercel 은 프리뷰 배포에서도 NODE_ENV=production 이므로 NODE_ENV 로는 프리뷰가
//    걸러지지 않고, 프로덕션 배포도 *.vercel.app 도메인으로 접근할 수 있다.
//    두 경우 모두 운영 데이터셋을 오염시키므로 호스트를 기준으로 판단한다.
//  - 로컬/프리뷰에서 GA DebugView·Meta Pixel Helper 로 검증할 때만
//    .env.local 에 NEXT_PUBLIC_ANALYTICS_DEBUG=true 를 설정한다(확인 후 되돌릴 것).
const DEBUG = process.env.NEXT_PUBLIC_ANALYTICS_DEBUG === "true";
const PRODUCTION_HOSTS = ["hamkegayo.kr", "www.hamkegayo.kr"];

function isProductionHost(): boolean {
    if (typeof window === "undefined") return false;
    return PRODUCTION_HOSTS.includes(window.location.hostname);
}

function GoogleAnalyticsLoader({ gaId }: { gaId: string }) {
    useEffect(() => {
        initGa(gaId);
    }, [gaId]);

    return (
        <Script
            id="ga-js"
            src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
            strategy="afterInteractive"
        />
    );
}

/**
 * Meta Pixel 은 수집 URL 을 덮어쓸 수 없어, 주소에 내부 식별자가 있는 동안은 로드하지
 * 않는다 (#349). 결제 복귀(`?pay=&rid=`)는 예약 화면이 쿼리를 지운 뒤 로드되고,
 * 추가결제 링크(`/pay/[token]`)처럼 경로에 식별자가 있는 화면에서는 로드되지 않는다.
 * 주소창은 건드리지 않는다. 한 번 삽입한 스크립트는 다시 실행되지 않는다.
 *
 * ⚠️ 루트 레이아웃에서 PageViewTracker 보다 앞에 있어야 한다. 미뤄진 로드의 PageView 는
 *    같은 라우트 변경에서 뒤이어 실행되는 PageViewTracker 가 보낸다.
 */
function MetaPixelLoader({ pixelId }: { pixelId: string }) {
    const pathname = usePathname();
    const search = useSearchParams().toString();
    const internal = hasInternalUrl(pathname, search);
    const [deferred] = useState(internal);

    if (internal) return null;

    return (
        <Script id="meta-pixel" strategy="afterInteractive">
            {metaPixelSnippet(pixelId, !deferred)}
        </Script>
    );
}

/**
 * GA4 + Meta Pixel 스크립트 로더.
 * 운영 도메인(또는 디버그) + 동의(granted) + ID 존재 시에만 스크립트를 삽입한다.
 * 동의 전/거부 시에는 아무 스크립트도 로드하지 않는다.
 */
export function AnalyticsScripts() {
    const { granted } = useConsent();

    const enabled = DEBUG || isProductionHost();
    if (!enabled || !granted) return null;

    return (
        <>
            {GA_ID ? <GoogleAnalyticsLoader gaId={GA_ID} /> : null}

            {PIXEL_ID ? (
                <Suspense fallback={null}>
                    <MetaPixelLoader pixelId={PIXEL_ID} />
                </Suspense>
            ) : null}
        </>
    );
}
