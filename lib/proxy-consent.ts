/**
 * 대리 예약 보호자 동의 체크 (#326, 이전 #306 본인 확인 링크 방식 대체)
 *
 * 개인정보처리방침:
 *   - 제10조 ②: 이용자 본인의 의사 확인은 회사(파트너·운영자)가 서비스 밖에서 수행한다. 서비스는 보호자의 동의 체크만 기록한다.
 *   - 제10조 ④: 진료·검사 내용의 보호자 전달 동의는 보호자가 예약 시 선택한다.
 *   - 제5조 ②·④·⑥: 매칭 전 최소 건강정보 제공 동의는 예약 화면에서 받는다.
 *
 * 클라이언트·서버 공용 상수와 판정 함수만 둔다 (서버 전용 로직은 *.server.ts).
 */

/** 본인 예약 판별 기준 — 예약 1단계 관계 선택값 (RELATION_OPTIONS 의 첫 항목) */
export const SELF_RELATION = "본인";

export function isSelfRelation(relation: string | undefined | null): boolean {
    return relation === SELF_RELATION;
}

/**
 * 동의 주체. DB reservations.user_consent_mode 와 같은 값.
 * USER_DIRECT·GUARDIAN_PROXY 는 #306 레거시 기록이며 신규 예약에는 쓰지 않는다.
 */
export type UserConsentMode =
    "SELF" | "GUARDIAN_CHECK" | "USER_DIRECT" | "GUARDIAN_PROXY";
/** DB reservations.user_consent_status 와 같은 값. PENDING_USER 는 레거시 기록 */
export type UserConsentStatus = "NOT_REQUIRED" | "PENDING_USER" | "CONFIRMED";

/** 예약 관계가 가리키는 동의 주체. 본인이면 SELF, 그 외는 보호자 확인(GUARDIAN_CHECK) */
export function resolveConsentMode(
    relation: string | undefined | null,
): "SELF" | "GUARDIAN_CHECK" {
    return isSelfRelation(relation) ? "SELF" : "GUARDIAN_CHECK";
}
