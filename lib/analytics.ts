/**
 * GA4 + Meta Pixel 이벤트 전송 헬퍼.
 *
 * 원칙:
 *  - 모든 전송은 동의(consent) 게이트를 통과해야 한다. 스크립트 로딩 단계에서 한 번,
 *    여기 track 단계에서 한 번 더 확인해 "세션 중 철회" 같은 경우도 막는다.
 *  - 개인정보(이름·이메일·전화·주소·병원명·환자/보호자 정보·생년월일·성별·진료 내용·
 *    예약 상세·리포트·결제/카드 정보)는 파라미터로 절대 전송하지 않는다.
 *    (고급 매칭은 개인정보처리방침 정비 후 별도 도입 예정 — 현재 미적용)
 *  - 예약 신청 접수(결제 전)는 generate_lead / Schedule·Lead 로, 결제 승인(NICEPAY) 이후는
 *    purchase / Purchase 로 구분한다(#336). Purchase 는 승인 완료 복귀 화면에서 결제 건당 1회만 보낸다.
 *  - 기존 GA4 호출은 유지하고, 같은 지점에 Meta Pixel 호출을 나란히 둔다.
 *  - 이벤트 파라미터에는 채널(method)·버튼 위치(location)·상품 코드·금액 같은 비식별 값만 넣는다.
 */
import { PLAN_INFO, type PlanCode } from "@/lib/reservation";
import { isConsentGranted } from "@/lib/consent";

declare global {
    interface Window {
        gtag?: (...args: unknown[]) => void;
        fbq?: (...args: unknown[]) => void;
    }
}

type GaParams = Record<string, string | number | boolean>;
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
function pixel(name: string, params?: PixelParams): void {
    const options = { eventID: eventId() };
    if (IS_DEV || DEBUG) {
        console.log("[pixel]", name, params ?? {}, options);
    }
    if (!canTrack() || typeof window.fbq !== "function") return;
    window.fbq("track", name, params ?? {}, options);
}

/* ---------- 공통: 페이지뷰 ---------- */

/** 라우트 변경 시 수동 page_view (경로 외 식별정보 없음) */
export function trackPageView(path: string): void {
    if (canTrack() && typeof window.gtag === "function") {
        window.gtag("event", "page_view", {
            page_path: path,
            page_location: window.location.href,
            page_title: document.title,
        });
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
    | "partner_evidence_notice"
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

const PURCHASE_TRACKED_PREFIX = "hamkegayo:purchase-tracked:";
/** gtag·fbq 스크립트가 afterInteractive 로 늦게 올라오는 경우를 기다리는 한도 */
const PURCHASE_READY_TIMEOUT_MS = 8000;
const PURCHASE_READY_POLL_MS = 250;
/** 같은 페이지에서 동시에 두 번 불리는 경우(StrictMode 등)를 막는 진행 중 표시 */
const purchaseInFlight = new Set<string>();

function purchaseKey(paymentId: string): string {
    return `${PURCHASE_TRACKED_PREFIX}${paymentId}`;
}

function purchaseAlreadyTracked(paymentId: string): boolean {
    try {
        return localStorage.getItem(purchaseKey(paymentId)) !== null;
    } catch {
        return false;
    }
}

function markPurchaseTracked(paymentId: string): void {
    try {
        localStorage.setItem(purchaseKey(paymentId), new Date().toISOString());
    } catch {
        // 저장 불가 시 같은 세션 안에서만 중복이 막힌다
    }
}

function trackingToolsReady(): boolean {
    return (
        typeof window.gtag === "function" || typeof window.fbq === "function"
    );
}

export type PurchaseInput = {
    /** 결제 건 식별자(payments.id). 중복 전송 방지·GA4 transaction_id 로만 쓴다 */
    paymentId: string;
    /** 실제 결제 금액(원) — 포인트·쿠폰 할인 후 PG 승인 금액 */
    amount: number;
    plan?: PlanCode;
};

/**
 * 결제 승인 완료 — GA4 purchase / Meta Pixel Purchase (#336).
 *
 *  - 결제 건(paymentId)당 1회만 보낸다. 전송 기록을 localStorage 에 남겨 새로고침·재방문·뒤로가기로
 *    다시 불려도 보내지 않는다.
 *  - 동의가 없거나 스크립트가 로드되지 않은 환경(운영 호스트 밖 등)에서는 보내지 않고 기록도 남기지 않는다.
 *  - 결제창 복귀 직후에는 gtag·fbq 가 아직 올라오지 않았을 수 있어 최대 8초 기다린다.
 *  - 보낸 파라미터: 금액·통화·결제 건 ID·상품 코드. 개인정보·예약 상세는 넣지 않는다.
 *
 * @returns 실제로 전송했으면 true
 */
export async function trackPurchaseOnce(
    input: PurchaseInput,
): Promise<boolean> {
    const { paymentId, amount, plan } = input;
    if (!canTrack() || !paymentId || !Number.isFinite(amount) || amount < 0) {
        return false;
    }
    if (purchaseAlreadyTracked(paymentId) || purchaseInFlight.has(paymentId)) {
        return false;
    }
    purchaseInFlight.add(paymentId);
    try {
        const deadline = Date.now() + PURCHASE_READY_TIMEOUT_MS;
        while (!trackingToolsReady()) {
            if (Date.now() >= deadline) return false;
            await new Promise((r) => setTimeout(r, PURCHASE_READY_POLL_MS));
        }
        // 기다리는 사이 동의가 철회됐을 수 있다
        if (!canTrack() || purchaseAlreadyTracked(paymentId)) return false;

        const info = plan ? PLAN_INFO[plan] : undefined;
        const items = info
            ? [{ item_id: plan, item_name: info.label, quantity: 1 }]
            : undefined;
        if (typeof window.gtag === "function") {
            window.gtag("event", "purchase", {
                transaction_id: paymentId,
                value: amount,
                currency: "KRW",
                ...(items ? { items } : {}),
            });
        }
        pixel("Purchase", {
            value: amount,
            currency: "KRW",
            ...(plan
                ? {
                      content_ids: [plan],
                      content_type: "product",
                      contents: [{ id: plan, quantity: 1 }],
                  }
                : {}),
        });
        markPurchaseTracked(paymentId);
        return true;
    } finally {
        purchaseInFlight.delete(paymentId);
    }
}
