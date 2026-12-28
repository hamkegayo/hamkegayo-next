/**
 * 최초 유입 경로(first-touch) 저장 (#336).
 *
 *  개인정보처리방침 대조
 *   - 제1조 6호 · 제2조(자동수집정보) · 제8조 ② — 광고·마케팅 성과 측정과 분석·광고용 식별정보는
 *     이용자가 쿠키 배너에서 **동의한 경우에만** 처리한다.
 *     → 동의(`isConsentGranted()`)한 방문자만 저장하고, 동의 철회·거부 시 저장분을 지운다.
 *   - 읽기(예약 생성 시 전송)도 같은 게이트를 거친다. 동의가 없으면 서버로 아무것도 보내지 않는다.
 *
 *  저장 위치는 1st-party `localStorage` 다(쿠키 아님). 쿠키 동의와 같은 키 계열로 묶어 둔다.
 *  보관 기간: 브라우저 최대 90일, 예약에 연동한 값은 최대 1년(마이그레이션 124 파기 크론).
 *
 *  규칙
 *   - 캠페인 신호(utm_* · fbclid · gclid)가 있는 방문만 저장한다. 신호 없는 방문은 저장하지 않는다(수집 최소화).
 *   - 이미 저장된 값이 있고 90일이 지나지 않았다면 덮어쓰지 않는다(first-touch).
 *   - 랜딩 경로는 pathname 만 담는다. 쿼리스트링(토큰 등)은 담지 않는다.
 *   - 값은 길이·문자 형식을 제한한다. 서버(createReservation)와 DB 체크 제약이 같은 기준으로 다시 거른다.
 */
import { ATTRIBUTION_STORAGE_KEY, isConsentGranted } from "@/lib/consent";

export type FirstTouch = {
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    utm_content: string | null;
    utm_term: string | null;
    fbclid: string | null;
    gclid: string | null;
    /** 최초 랜딩 pathname (쿼리 제외) */
    landing_path: string | null;
    /** 최초 방문 시각 (ISO 8601) */
    first_seen_at: string | null;
};

/** 저장 유효 기간 — 이 기간이 지나면 새 캠페인 방문이 다시 최초 유입이 된다 */
export const ATTRIBUTION_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

/** 최초 방문 시각의 미래 허용 오차 — 기기 시계가 앞선 경우를 감안한다 */
export const CLOCK_SKEW_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** UTM 값 최대 길이 (DB 체크 제약과 같은 값) */
export const UTM_MAX_LENGTH = 100;
/** fbclid · gclid 최대 길이 (DB 체크 제약과 같은 값) */
export const CLICK_ID_MAX_LENGTH = 300;
/** 랜딩 경로 최대 길이 (DB 체크 제약과 같은 값) */
export const LANDING_PATH_MAX_LENGTH = 200;

const UTM_KEYS = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
] as const;
const CLICK_ID_KEYS = ["fbclid", "gclid"] as const;
/** 캠페인 파라미터 전체 — 미들웨어의 로그인 안내 리다이렉트도 이 목록만 남긴다 */
export const CAMPAIGN_PARAM_KEYS = [...UTM_KEYS, ...CLICK_ID_KEYS] as const;

/** fbclid · gclid 는 URL-safe 문자만 쓴다. 그 밖의 값은 버린다 */
const CLICK_ID_PATTERN = /^[A-Za-z0-9_.~-]+$/;
/** pathname 은 퍼센트 인코딩된 ASCII 만 허용한다 (DB 체크 제약과 같은 패턴) */
const LANDING_PATH_PATTERN = /^\/[A-Za-z0-9/_.~%-]*$/;

/** 마케팅 랜딩이 될 수 없는 표면 — 토큰·계정·운영 경로라 유입 경로로 저장하지 않는다 */
const EXCLUDED_PATH_PREFIXES = [
    "/pay",
    "/auth",
    "/admin",
    "/partner",
    "/mypage",
    "/api",
];

export const EMPTY_TOUCH: FirstTouch = {
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    fbclid: null,
    gclid: null,
    landing_path: null,
    first_seen_at: null,
};

/**
 * 제어 문자를 지우고 길이를 자른다. 비면 null.
 * DB 체크 제약(char_length 1-100, `!~ '[[:cntrl:]]'`)과 같은 기준이다:
 *  - \p{Cc} 로 C0·DEL·C1 제어 문자를 모두 지운다.
 *  - 코드 포인트 단위로 자른다(UTF-16 단위로 자르면 서로게이트 쌍이 끊겨 DB 가 거부할 수 있다).
 */
function cleanText(value: unknown, max: number): string | null {
    if (typeof value !== "string") return null;
    const stripped = value.replace(/\p{Cc}/gu, "").trim();
    if (!stripped) return null;
    return Array.from(stripped).slice(0, max).join("");
}

function cleanClickId(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const v = value.trim();
    if (!v || v.length > CLICK_ID_MAX_LENGTH) return null;
    return CLICK_ID_PATTERN.test(v) ? v : null;
}

function cleanLandingPath(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const v = value.trim();
    if (!v || v.length > LANDING_PATH_MAX_LENGTH) return null;
    return LANDING_PATH_PATTERN.test(v) ? v : null;
}

function cleanTimestamp(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) return null;
    return new Date(ms).toISOString();
}

/** 캠페인 신호가 하나라도 있는지 */
export function hasCampaignSignal(t: FirstTouch): boolean {
    return (
        UTM_KEYS.some((k) => t[k] !== null) ||
        CLICK_ID_KEYS.some((k) => t[k] !== null)
    );
}

/**
 * 외부 입력(localStorage · 서버 액션 인자)을 안전한 FirstTouch 로 만든다.
 * 캠페인 신호가 없거나 객체가 아니면 null.
 * 최초 방문 시각이 보관 기간(90일)을 넘었거나 허용 오차보다 미래면 통째로 버린다.
 * 시각이 없거나 읽을 수 없으면 시각만 null 로 둔다.
 */
export function sanitizeFirstTouch(
    input: unknown,
    now: Date = new Date(),
): FirstTouch | null {
    if (typeof input !== "object" || input === null) return null;
    const o = input as Record<string, unknown>;
    const touch: FirstTouch = {
        utm_source: cleanText(o.utm_source, UTM_MAX_LENGTH),
        utm_medium: cleanText(o.utm_medium, UTM_MAX_LENGTH),
        utm_campaign: cleanText(o.utm_campaign, UTM_MAX_LENGTH),
        utm_content: cleanText(o.utm_content, UTM_MAX_LENGTH),
        utm_term: cleanText(o.utm_term, UTM_MAX_LENGTH),
        fbclid: cleanClickId(o.fbclid),
        gclid: cleanClickId(o.gclid),
        landing_path: cleanLandingPath(o.landing_path),
        first_seen_at: cleanTimestamp(o.first_seen_at),
    };
    if (touch.first_seen_at) {
        const age = now.getTime() - Date.parse(touch.first_seen_at);
        if (age >= ATTRIBUTION_WINDOW_MS || age < -CLOCK_SKEW_TOLERANCE_MS)
            return null;
    }
    return hasCampaignSignal(touch) ? touch : null;
}

/** 이 경로가 유입 경로 저장 대상인지 */
export function isCapturablePath(pathname: string): boolean {
    return !EXCLUDED_PATH_PREFIXES.some(
        (p) => pathname === p || pathname.startsWith(`${p}/`),
    );
}

/**
 * URL 에서 캠페인 신호를 읽는다. 신호가 없거나 대상 경로가 아니면 null.
 * 동의 여부는 보지 않는다 — 호출하는 쪽(captureFirstTouch)이 게이트를 건다.
 */
export function parseFirstTouch(
    pathname: string,
    search: string,
    now: Date = new Date(),
): FirstTouch | null {
    if (!isCapturablePath(pathname)) return null;
    const params = new URLSearchParams(search);
    const raw: Record<string, unknown> = {
        landing_path: pathname,
        first_seen_at: now.toISOString(),
    };
    for (const key of [...UTM_KEYS, ...CLICK_ID_KEYS]) {
        raw[key] = params.get(key);
    }
    return sanitizeFirstTouch(raw, now);
}

/* ---------- 저장소 (동의 게이트) ---------- */

function readStored(now: Date): FirstTouch | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = localStorage.getItem(ATTRIBUTION_STORAGE_KEY);
        if (!raw) return null;
        const parsed = sanitizeFirstTouch(JSON.parse(raw), now);
        if (!parsed) localStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
        return parsed;
    } catch {
        return null;
    }
}

/** 저장된 유입 경로를 지운다 (동의 철회·거부 시) */
export function clearFirstTouch(): void {
    if (typeof window === "undefined") return;
    try {
        localStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
    } catch {
        // localStorage 접근 불가 시 무시
    }
}

function isFresh(touch: FirstTouch, now: Date): boolean {
    if (!touch.first_seen_at) return false;
    const age = now.getTime() - Date.parse(touch.first_seen_at);
    return age >= 0 && age < ATTRIBUTION_WINDOW_MS;
}

/** 보관 기간 안의 저장값. 지난 값은 지운다 */
function readFresh(now: Date): FirstTouch | null {
    const stored = readStored(now);
    if (!stored) return null;
    if (isFresh(stored, now)) return stored;
    clearFirstTouch();
    return null;
}

/**
 * 현재 URL 의 캠페인 신호를 first-touch 로 저장한다.
 * 동의하지 않았으면 아무것도 쓰지 않는다. 저장했으면 true.
 * 보관 기간(90일)이 지난 저장분은 캠페인 신호가 없는 방문에서도 지운다.
 */
export function captureFirstTouch(
    pathname: string,
    search: string,
    now: Date = new Date(),
): boolean {
    if (typeof window === "undefined" || !isConsentGranted()) return false;
    const existing = readFresh(now);
    if (existing) return false;
    const touch = parseFirstTouch(pathname, search, now);
    if (!touch) return false;
    try {
        localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(touch));
        return true;
    } catch {
        return false;
    }
}

/**
 * 예약 생성에 실어 보낼 최초 유입 경로. 동의하지 않았으면 null — 서버로 아무것도 보내지 않는다.
 * 보유 기간(90일)이 지난 값은 보내지 않는다.
 */
export function readFirstTouchForReservation(
    now: Date = new Date(),
): FirstTouch | null {
    if (typeof window === "undefined" || !isConsentGranted()) return null;
    return readFresh(now);
}
