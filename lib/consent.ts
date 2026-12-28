/**
 * 애널리틱스 동의(consent) 저장/조회 — localStorage 기반의 순수 함수 모음.
 * React 훅(hooks/use-consent.ts)과 track 헬퍼(lib/analytics.ts)가 함께 참조한다.
 */
export type ConsentValue = "granted" | "denied";

export const CONSENT_STORAGE_KEY = "hamkegayo:analytics-consent";

/**
 * 동의를 전제로 저장하는 1st-party 저장소 키들.
 * 최초 유입 경로(lib/attribution.ts) — 개인정보처리방침 제2조·제8조 ②에 따라 동의가 없으면
 * 저장하지 않고, 동의 거부·철회로 바뀌면 여기서 지운다.
 */
export const ATTRIBUTION_STORAGE_KEY = "hamkegayo:first-touch";
const CONSENT_GATED_STORAGE_KEYS = [ATTRIBUTION_STORAGE_KEY];
/** 결제 전환 중복 방지 기록(lib/analytics.ts). 결제 건마다 키가 생기므로 접두어로 지운다 */
export const PURCHASE_TRACKED_PREFIX = "hamkegayo:purchase-tracked:";

/** 저장된 동의값 (미선택이면 null) */
export function readConsent(): ConsentValue | null {
    if (typeof window === "undefined") return null;
    try {
        const v = localStorage.getItem(CONSENT_STORAGE_KEY);
        return v === "granted" || v === "denied" ? v : null;
    } catch {
        return null;
    }
}

export function writeConsent(value: ConsentValue): void {
    try {
        localStorage.setItem(CONSENT_STORAGE_KEY, value);
        // 동의가 아닌 값(거부·철회)이면 동의를 전제로 저장한 데이터를 함께 지운다.
        if (value !== "granted") {
            for (const key of CONSENT_GATED_STORAGE_KEYS) {
                localStorage.removeItem(key);
            }
            // 뒤에서부터 지워야 인덱스가 밀리지 않는다
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                if (key?.startsWith(PURCHASE_TRACKED_PREFIX)) {
                    localStorage.removeItem(key);
                }
            }
        }
    } catch {
        // localStorage 접근 불가(프라이빗 모드 등) 시 무시
    }
}

/** 추적 전송 전 게이트로 쓰는 동의 여부 */
export function isConsentGranted(): boolean {
    return readConsent() === "granted";
}
