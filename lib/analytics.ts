/**
 * GA4 + Meta Pixel 이벤트 전송 헬퍼.
 *
 * 원칙:
 *  - 모든 전송은 동의(consent) 게이트를 통과해야 한다. 스크립트 로딩 단계에서 한 번,
 *    여기 track 단계에서 한 번 더 확인해 "세션 중 철회" 같은 경우도 막는다.
 *  - 개인정보(이름·이메일·전화·주소·병원명·환자/보호자 정보·생년월일·성별·진료 내용·
 *    예약 상세·리포트·카드 정보·결제 원장 식별자)는 파라미터로 절대 전송하지 않는다.
 *    (고급 매칭은 개인정보처리방침 정비 후 별도 도입 예정 — 현재 미적용)
 *  - 결제 승인 완료 이벤트(GA4 purchase / Pixel Purchase)는 예약 선결제(BASE)만 결제 건당 1회 보낸다.
 *    추가결제(EXTENSION)는 보내지 않고, 취소·환불은 차감하지 않는다. 금액은 실제 카드 결제액만 싣고
 *    거래 식별자는 결제 건 ID 의 SHA-256 해시를 쓴다.
 *  - 기존 GA4 호출은 유지하고, 같은 지점에 Meta Pixel 호출을 나란히 둔다.
 *  - 이벤트 파라미터에는 채널(method)·버튼 위치(location)·상품 코드·금액 같은 비식별 값만 넣는다.
 */
import {
    hasInternalUrl,
    sanitizePageUrl,
    sanitizeUrl,
} from "@/lib/analytics-url";
import { PLAN_INFO, type PlanCode } from "@/lib/reservation";
import { isConsentGranted, PURCHASE_TRACKED_PREFIX } from "@/lib/consent";

declare global {
    interface Window {
        gtag?: (...args: unknown[]) => void;
        dataLayer?: unknown[];
        fbq?: (...args: unknown[]) => void;
    }
}

type GaParams = Record<string, unknown>;
type PixelParams = Record<string, unknown>;

const IS_DEV = process.env.NODE_ENV !== "production";
const DEBUG = process.env.NEXT_PUBLIC_ANALYTICS_DEBUG === "true";

/** 동의 + 클라이언트 환경 확인 (전송 전 항상 통과해야 함) */
function canTrack(): boolean {
    return typeof window !== "undefined" && isConsentGranted();
}

/** Conversions API 중복 제거용 고유 이벤트 ID */
function eventId(): string {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/* ---------- 로우레벨 전송 ---------- */

export function gaEvent(name: string, params?: GaParams): void {
    if (!canTrack() || typeof window.gtag !== "function") return;
    window.gtag("event", name, params ?? {});
}

/**
 * Meta Pixel 표준 이벤트 전송.
 *  - 고유 eventID 를 함께 보내 서버(Conversions API)와의 중복 집계를 막는다.
 *  - 개발 환경에서는 콘솔 로그로도 확인할 수 있게 남긴다(실제 발송은 스크립트가 로드된
 *    경우에만 — dev 는 NEXT_PUBLIC_ANALYTICS_DEBUG=true 일 때만 로드).
 */
function pixel(name: string, params?: PixelParams, id?: string): void {
    const options = { eventID: id ?? eventId() };
    if (IS_DEV || DEBUG) {
        console.log("[pixel]", name, params ?? {}, options);
    }
    if (!canTrack() || typeof window.fbq !== "function") return;
    // Pixel 은 현재 주소를 그대로 수집하고 덮어쓸 방법이 없다. 내부 식별자가 있으면 보내지 않는다 (#349).
    const { pathname = "", search = "" } = window.location ?? {};
    if (hasInternalUrl(pathname, search)) return;
    window.fbq("track", name, params ?? {}, options);
}

/* ---------- 공통: 페이지뷰 ---------- */

/**
 * gtag 준비 + 최초 page_view (#349). gtag.js 를 불러오기 전에 호출한다.
 *
 *  자동 page_view 는 주소창 URL 을 그대로 보내므로 끄고(`send_page_view: false`) 직접 보낸다.
 *  `set` 한 page_location · page_referrer 는 이후의 모든 GA4 이벤트에도 적용된다.
 */
export function initGa(gaId: string): void {
    if (typeof window.gtag === "function") return;
    const dataLayer = (window.dataLayer ??= []);
    window.gtag = function gtag() {
        // gtag.js 는 배열이 아니라 arguments 객체만 명령으로 처리한다.
        // eslint-disable-next-line prefer-rest-params
        dataLayer.push(arguments);
    };
    window.gtag("js", new Date());
    const referrer = sanitizeUrl(document.referrer, window.location.host);
    if (referrer) window.gtag("set", { page_referrer: referrer });
    const { pathname, search } = window.location;
    const page = sanitizePageUrl(window.location.origin, pathname + search);
    window.gtag("set", { page_location: page.page_location });
    window.gtag("config", gaId, { send_page_view: false });
    sendGaPageView(page);
}

function sendGaPageView(page: ReturnType<typeof sanitizePageUrl>): void {
    if (!canTrack() || typeof window.gtag !== "function") return;
    window.gtag("event", "page_view", {
        ...page,
        page_title: document.title,
    });
}

/**
 * Meta Pixel 로더 스니펫.
 *  - `autoConfig` 끔 — 버튼 클릭 등의 자동 수집은 pixel() 의 주소 검사를 거치지 않는다.
 *  - `disablePushState` — 라우트 변경은 trackPageView 가 보낸다. Pixel 의 자동 전송은
 *    주소를 거르지 못하고 수동 전송과 겹친다.
 *  - `allowDuplicatePageViews` — 없으면 fbevents.js 가 두 번째부터의 수동 PageView 를 버린다.
 *  - `pageView` — 내부 식별자가 있는 주소로 진입해 로드를 미뤘다면 false.
 *    주소가 정리되는 라우트 변경에서 trackPageView 가 보낸다.
 */
export function metaPixelSnippet(pixelId: string, pageView: boolean): string {
    return `!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window,document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq.disablePushState=true;
fbq.allowDuplicatePageViews=true;
fbq('set','autoConfig',false,'${pixelId}');
fbq('init','${pixelId}');${pageView ? "fbq('track','PageView');" : ""}`;
}

/** 라우트 변경 시 수동 page_view. 내부 식별자는 지우거나 가리고 보낸다 */
export function trackPageView(path: string): void {
    if (canTrack() && typeof window.gtag === "function") {
        const page = sanitizePageUrl(window.location.origin, path);
        window.gtag("set", { page_location: page.page_location });
        sendGaPageView(page);
    }
    pixel("PageView");
}

/* ---------- 퍼널/전환 이벤트 ---------- */

/** 회원가입 완료 */
export function trackSignUp(): void {
    gaEvent("sign_up");
    pixel("CompleteRegistration");
}

/**
 * 예약 시작 — 인트로 모달 "예약 시작하기" 클릭 시점(#336).
 * GA begin_checkout 과 Pixel InitiateCheckout 을 같은 동작에서 한 번씩 보내
 * 두 도구의 시작 기준을 맞춘다. (예전에는 GA 가 /reservation 진입, Pixel 이 이 클릭이었다.)
 * 적용일 이후로는 begin_checkout 수치가 낮아질 수 있으니 광고 보고서 비교 시 참고한다.
 */
export function trackCheckoutStart(): void {
    gaEvent("begin_checkout");
    pixel("InitiateCheckout", { num_items: 1 });
}

/** 서비스 소개(/service) 조회 — Pixel ViewContent */
export function trackServiceView(): void {
    pixel("ViewContent", {
        content_name: "서비스 소개",
        content_type: "product",
    });
}

/** 플랜(베이직/플러스) 선택 — Pixel AddToCart (금액은 상품 데이터에서) */
export function trackAddToCart(plan: PlanCode): void {
    const info = PLAN_INFO[plan];
    pixel("AddToCart", {
        content_name: info.label,
        content_ids: [plan],
        contents: [{ id: plan, quantity: 1, item_price: info.price }],
        value: info.price,
        currency: "KRW",
    });
}

/**
 * 예약 신청 완료 (서버가 성공 응답을 반환한 직후 콜백에서 호출).
 * GA generate_lead 유지 + Pixel Schedule/Lead.
 * 단순 신청 접수이므로 Purchase 는 사용하지 않는다.
 *
 * @param amount 선결제 예상액(원). 없으면 시간당 기본요금으로 갈음한다.
 */
export function trackReservationComplete(
    plan: PlanCode,
    amount?: number,
): void {
    gaEvent("generate_lead");
    const info = PLAN_INFO[plan];
    const params: PixelParams = {
        content_name: info.label,
        content_ids: [plan],
        value: amount ?? info.price,
        currency: "KRW",
    };
    pixel("Schedule", params);
    pixel("Lead", params);
}

/** 문의 채널 — GA4 contact 의 method 값 */
export type ContactMethod = "phone" | "kakao" | "email";

/**
 * 문의·예약 버튼이 놓인 위치. 새 위치를 쓰려면 여기에 먼저 추가한다
 * (자유 문자열을 받으면 GA4 맞춤 측정기준이 흩어진다).
 */
export type ContactLocation =
    | "home_hero"
    | "home_cta"
    | "opening_popup"
    | "service_faq"
    | "faq_cta"
    | "footer"
    | "phone_modal"
    | "mypage_support"
    | "refund_policy"
    | "review_consent";

export type ReservationCtaLocation =
    | "header"
    | "mobile_nav"
    | "home_hero"
    | "home_how_to_use"
    | "home_cta"
    | "opening_popup"
    | "service_plans"
    | "service_faq"
    | "mypage_empty"
    | "mypage_coupons"
    | "mypage_support";

/**
 * 문의 버튼 클릭. 이벤트 이름(GA4 contact · Pixel Contact)은 유지하고 파라미터만 늘렸다(#336).
 *  - method   phone / kakao / email
 *  - location 버튼이 놓인 위치
 * Pixel 에는 같은 값을 커스텀 파라미터로 전달한다.
 */
export function trackContact(
    method: ContactMethod,
    location: ContactLocation,
): void {
    gaEvent("contact", { method, location });
    pixel("Contact", { method, location });
}

/** 예약하기(/reservation) CTA 클릭 — 어떤 버튼에서 예약으로 넘어갔는지 구분한다 (#336) */
export function trackReservationCta(location: ReservationCtaLocation): void {
    gaEvent("reservation_cta_click", { location });
}

/* ---------- 결제 완료 (Purchase) ---------- */

/** gtag·fbq 스크립트가 afterInteractive 로 늦게 올라오는 경우를 기다리는 한도 */
const PURCHASE_READY_TIMEOUT_MS = 8000;
const PURCHASE_READY_POLL_MS = 250;
/** 같은 페이지에서 동시에 두 번 불리는 경우(StrictMode 등)를 막는 진행 중 표시 */
const purchaseInFlight = new Set<string>();

export type PurchaseInput = {
    /**
     * 결제 건 ID 의 SHA-256 해시(원본 payments.id 아님). 중복 전송 방지·GA4 transaction_id·
     * Pixel eventID 로만 쓴다
     */
    transactionId: string;
    /** 실제 카드 결제 금액(원) — 포인트·쿠폰 할인 후 PG 승인 금액 */
    amount: number;
    plan?: PlanCode;
};

type PurchaseTool = "gtag" | "fbq";

function purchaseKey(tool: PurchaseTool, transactionId: string): string {
    return `${PURCHASE_TRACKED_PREFIX}${tool}:${transactionId}`;
}

function purchaseTracked(tool: PurchaseTool, transactionId: string): boolean {
    try {
        return localStorage.getItem(purchaseKey(tool, transactionId)) !== null;
    } catch {
        return false;
    }
}

function markPurchaseTracked(tool: PurchaseTool, transactionId: string): void {
    try {
        localStorage.setItem(purchaseKey(tool, transactionId), "1");
    } catch {
        // 저장할 수 없으면 새로고침 중복은 GA4 transaction_id · Pixel eventID 에 맡긴다
    }
}

function sendPurchase(tool: PurchaseTool, input: PurchaseInput): void {
    const { transactionId, amount, plan } = input;
    const info = plan ? PLAN_INFO[plan] : undefined;
    if (tool === "gtag") {
        gaEvent("purchase", {
            transaction_id: transactionId,
            value: amount,
            currency: "KRW",
            ...(info
                ? {
                      items: [
                          {
                              item_id: plan,
                              item_name: info.label,
                              price: amount,
                              quantity: 1,
                          },
                      ],
                  }
                : {}),
        });
        return;
    }
    pixel(
        "Purchase",
        {
            value: amount,
            currency: "KRW",
            ...(info
                ? {
                      content_name: info.label,
                      content_ids: [plan],
                      content_type: "product",
                  }
                : {}),
        },
        transactionId,
    );
}

/**
 * 결제 승인 완료 — GA4 purchase / Meta Pixel Purchase (#336).
 *
 *  - 도구별로 결제 건(transactionId)당 1회만 보내고 localStorage 에 남긴다(새로고침·재방문 중복 방지).
 *  - 결제창 복귀 직후에는 gtag·fbq 가 아직 없을 수 있어 최대 8초 기다리며, 올라온 도구부터 보낸다.
 *    한쪽이 늦거나 없어도 다른 쪽 전송을 잃지 않는다.
 *  - 동의가 없거나 스크립트가 로드되지 않으면(운영 호스트 밖 등) 보내지 않고 기록도 남기지 않는다.
 */
export async function trackPurchaseOnce(input: PurchaseInput): Promise<void> {
    const { transactionId, amount } = input;
    if (
        !canTrack() ||
        !transactionId ||
        !Number.isFinite(amount) ||
        amount < 0
    ) {
        return;
    }
    if (purchaseInFlight.has(transactionId)) return;
    purchaseInFlight.add(transactionId);
    try {
        let pending = (["gtag", "fbq"] as const).filter(
            (tool) => !purchaseTracked(tool, transactionId),
        );
        const deadline = Date.now() + PURCHASE_READY_TIMEOUT_MS;
        // 기다리는 사이 동의가 철회될 수 있어 매번 다시 확인한다
        while (pending.length > 0 && canTrack()) {
            pending = pending.filter((tool) => {
                if (typeof window[tool] !== "function") return true;
                sendPurchase(tool, input);
                markPurchaseTracked(tool, transactionId);
                return false;
            });
            if (pending.length === 0 || Date.now() >= deadline) return;
            await new Promise((r) => setTimeout(r, PURCHASE_READY_POLL_MS));
        }
    } finally {
        purchaseInFlight.delete(transactionId);
    }
}
