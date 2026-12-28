import {
    END_METHOD_LABEL,
    NOTIFY_TARGET_LABEL,
    TRANSPORT_LABEL,
    type EndMethodCode,
    type NotifyTargetCode,
    type TransportCode,
} from "@/lib/handover";
import { formatContactPhone, formatUseDate, kstDateTime } from "@/lib/format";
import { PLAN_INFO, type PlanCode } from "@/lib/reservation";

/**
 * 관리자 직접 배정 상세 — 고객이 입력한 예약 정보 섹션 구성 (#335).
 *
 *  admin_get_direct_reservation 이 돌려준 예약 행을 화면 섹션으로 나눈다. 순수 함수라 서버 컴포넌트와
 *  단위 테스트가 같은 결과를 본다. 연락처는 `phone` 값으로 따로 표시해 화면이 전화 연결 링크로 그린다.
 *
 *  근거: 개인정보처리방침 제2조(처리 항목), 제13조(접근권한 관리 — 조회는 RPC 가 접속기록을 남긴다).
 *  관리자 화면은 내부 열람이라 제5조 단계 구분(파트너 대상)을 적용하지 않는다.
 */

export type InfoRow =
    | { label: string; value: string; phone?: undefined; who?: undefined }
    /** 전화 연결 링크로 그릴 연락처. value 는 화면 표기(하이픈 포함) */
    | { label: string; value: string; phone: string; who: string };

export type InfoSection = { title: string; rows: InfoRow[] };

type Row = Record<string, unknown>;

const NONE = "";

function text(v: unknown): string {
    return typeof v === "string" ? v.trim() : NONE;
}

function phoneRow(label: string, who: string, raw: unknown): InfoRow {
    const value = formatContactPhone(text(raw));
    const digits = text(raw).replace(/\D/g, "");
    return digits
        ? { label, value, phone: digits, who }
        : { label, value: NONE };
}

function labelOf<T extends string>(
    map: Record<T, string>,
    code: unknown,
): string {
    const c = text(code);
    return c ? ((map as Record<string, string>)[c] ?? c) : NONE;
}

function person(name: unknown, relation: unknown): string {
    const n = text(name);
    if (!n) return NONE;
    const r = text(relation);
    return r ? `${n} (${r})` : n;
}

function at(iso: unknown): string {
    const s = text(iso);
    return (s && kstDateTime(s)) || NONE;
}

/** 서비스 유형 — 코드(basic/plus)가 아니라 고객에게 보이는 이름으로 표시한다 */
export function planLabel(plan: unknown): string {
    const p = text(plan) as PlanCode;
    return PLAN_INFO[p]?.label ?? text(plan);
}

/** 대리 예약 여부 — user_consent_mode (처리방침 제10조, #326) */
export function proxyLabel(mode: unknown): string {
    switch (text(mode)) {
        case "SELF":
            return "본인 예약";
        case "GUARDIAN_CHECK":
            return "대리 예약 (보호자 동의 체크)";
        // 레거시(#306) 기록
        case "USER_DIRECT":
            return "대리 예약 (이용자 본인 직접 동의 · 이전 방식)";
        case "GUARDIAN_PROXY":
            return "대리 예약 (보호자 대리 동의 · 이전 방식)";
        default:
            return NONE;
    }
}

/** 본인 동의 상태 — user_consent_status. 대리 예약은 보호자 체크이므로 이용자 본인 확인이 따로 필요하다 */
export function consentStatusLabel(mode: unknown, status: unknown): string {
    const m = text(mode);
    const s = text(status);
    if (m === "SELF" || s === "NOT_REQUIRED") return "해당 없음 (본인 예약)";
    if (m === "GUARDIAN_CHECK")
        return "보호자 체크 완료 — 이용자 본인 의사는 서비스 시작 전 직접 확인 필요";
    if (s === "CONFIRMED") return "동의 완료";
    if (s === "PENDING_USER") return "이용자 본인 동의 대기 (이전 방식)";
    return s;
}

function yesNo(v: unknown, yes: string, no: string): string {
    return v === true ? yes : no;
}

export function buildReservationInfoSections(r: Row): InfoSection[] {
    const gender =
        text(r.patient_gender) === "male"
            ? "남성"
            : text(r.patient_gender) === "female"
              ? "여성"
              : NONE;
    const birth = text(r.patient_birth);
    const docs = [
        r.doc_prescription === true ? "처방전" : null,
        r.doc_receipt === true ? "영수증" : null,
        r.doc_certificate === true ? "증명서" : null,
    ].filter(Boolean);

    const useDate = text(r.use_date);
    const handover = person(r.handover_name, r.handover_relation);
    const backup = person(r.backup_handover_name, r.backup_handover_relation);

    return [
        {
            title: "이용자",
            rows: [
                { label: "이름", value: text(r.patient_name) },
                { label: "성별", value: gender },
                { label: "생년월일", value: birth },
                phoneRow("연락처", "이용자 연락처", r.patient_phone),
                { label: "거동 상태", value: text(r.mobility_status) },
                { label: "인지 상태", value: text(r.cognitive_status) },
            ],
        },
        {
            title: "예약자(보호자)",
            rows: [
                { label: "이름", value: text(r.guardian_name) },
                phoneRow("연락처", "예약자 연락처", r.guardian_phone),
                { label: "이용자와의 관계", value: text(r.relation) },
            ],
        },
        {
            title: "일정·장소",
            rows: [
                {
                    label: "이용일시",
                    value: useDate
                        ? `${formatUseDate(useDate)} ${text(r.arrive_time)}`.trim()
                        : NONE,
                },
                { label: "병원 진료 시각", value: text(r.reserve_time) },
                {
                    label: "이용시간",
                    value:
                        text(r.duration) ||
                        (typeof r.duration_minutes === "number"
                            ? `${r.duration_minutes}분`
                            : NONE),
                },
                { label: "서비스 유형", value: planLabel(r.plan) },
                { label: "병원", value: text(r.hospital_name) },
                { label: "병원 주소", value: text(r.hospital_address) },
                { label: "출발지 주소", value: text(r.depart_address) },
                { label: "진료 내용", value: text(r.treatment) },
                { label: "진료 목적", value: text(r.purpose) },
                { label: "요청 서류", value: docs.join(", ") },
            ],
        },
        {
            title: "이동·종료",
            rows: [
                {
                    label: "병원까지 이동수단",
                    value: labelOf<TransportCode>(
                        TRANSPORT_LABEL,
                        r.transport_to,
                    ),
                },
                {
                    label: "귀가 수단",
                    value: labelOf<TransportCode>(
                        TRANSPORT_LABEL,
                        r.transport_home,
                    ),
                },
                {
                    label: "종료 방식",
                    value: labelOf<EndMethodCode>(
                        END_METHOD_LABEL,
                        r.end_method,
                    ),
                },
                {
                    label: "통보 대상",
                    value: labelOf<NotifyTargetCode>(
                        NOTIFY_TARGET_LABEL,
                        r.notify_target,
                    ),
                },
                {
                    label: "진료정보 보호자 전달",
                    value: yesNo(
                        r.share_medical_info,
                        "전달 동의",
                        "전달 안 함",
                    ),
                },
            ],
        },
        {
            title: "인계",
            rows: [
                { label: "인계자", value: handover },
                phoneRow("인계자 연락처", "인계자 연락처", r.handover_phone),
                {
                    label: "인계 장소 및 상세 정보",
                    value: text(r.handover_place),
                },
                { label: "예비 인계자", value: backup },
                phoneRow(
                    "예비 인계자 연락처",
                    "예비 인계자 연락처",
                    r.backup_handover_phone,
                ),
            ],
        },
        {
            title: "요청·주의",
            rows: [
                { label: "고객 요청사항", value: text(r.other_requests) },
                { label: "동행 시 주의사항", value: text(r.cautions) },
            ],
        },
        {
            title: "동의 상태",
            rows: [
                { label: "예약 방식", value: proxyLabel(r.user_consent_mode) },
                {
                    label: "본인 동의 상태",
                    value: consentStatusLabel(
                        r.user_consent_mode,
                        r.user_consent_status,
                    ),
                },
                {
                    label: "동의 확정 시각",
                    value: at(r.user_consent_confirmed_at),
                },
                {
                    label: "매칭 전 건강정보 제공 동의",
                    value: r.pre_matching_health_consented_at
                        ? `${at(r.pre_matching_health_consented_at)} 동의`
                        : "동의 기록 없음",
                },
            ],
        },
    ];
}
