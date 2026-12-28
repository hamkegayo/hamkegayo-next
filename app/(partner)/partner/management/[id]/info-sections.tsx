import { CustomerPhoneLink } from "@/components/contact/customer-phone-link";
import { END_METHOD_LABEL, type EndMethodCode } from "@/lib/handover";
import type {
    HandoverPerson,
    PartnerServiceView,
} from "../../../_lib/services.server";

/** 값이 없을 때의 표시. 매뉴얼상 "확인되지 않음" 은 운영센터 확인 신호다. */
export const MISSING = "정보 없음";

export type InfoSection = {
    title: string;
    note?: string;
    rows: { label: string; value: React.ReactNode }[];
};

const GENDER_LABEL: Record<string, string> = { female: "여성", male: "남성" };

function phone(value: string | null | undefined, label: string) {
    return (
        <CustomerPhoneLink
            phone={value ?? null}
            label={label}
            fallback={MISSING}
        />
    );
}

function handoverRows(prefix: string, person: HandoverPerson | null) {
    return [
        { label: `${prefix} 성함`, value: person?.name ?? MISSING },
        { label: `${prefix} 관계`, value: person?.relation ?? MISSING },
        {
            label: `${prefix} 연락처`,
            value: phone(person?.phone, `${prefix} 연락처`),
        },
    ];
}

/**
 * 세부 진행 화면과 "예약/요청 정보" 모달이 함께 쓰는 예약 정보 (#340).
 *
 * 처리방침 제5조 ② [단계 2] 항목이다. 상세 조회는 RLS(partner_can_access)를 거치므로
 * 수행기록 제출 완료 또는 종료 24시간 후에는 화면 자체가 열리지 않는다(제9조 ④).
 * 결제정보는 넣지 않는다(제5조 ⑤).
 */
export function buildInfoSections(service: PartnerServiceView): InfoSection[] {
    const { contact, conditions: cond, detail } = service;
    const adultHandover = cond.endMethod === "ADULT_HANDOVER";
    // 독립 귀가는 인계 절차가 없다. 남아 있는 인계자 값은 보여주지 않는다.
    // 종료 방식이 없는 기존 예약은 값이 있으면 보여준다.
    const independent = cond.endMethod === "INDEPENDENT";
    const showHandover =
        adultHandover || (!independent && cond.handover !== null);

    return [
        {
            title: "이용자 및 예약자 정보",
            note: "서비스 수행에 필요한 연락에만 사용해 주세요. 수행기록 제출 또는 종료 24시간 후에는 볼 수 없어요.",
            rows: [
                { label: "이용자", value: service.customerName || MISSING },
                { label: "나이", value: service.customerAge || MISSING },
                {
                    label: "성별",
                    value: GENDER_LABEL[detail?.patientGender ?? ""] ?? MISSING,
                },
                {
                    label: "이용자 연락처",
                    value: phone(contact.patientPhone, "이용자 연락처"),
                },
                {
                    label: "거동 상태",
                    value: detail?.mobilityStatus ?? MISSING,
                },
                {
                    label: "인지 상태",
                    value: detail?.cognitiveStatus ?? MISSING,
                },
                {
                    label: "예약자(보호자)",
                    value: contact.guardianName ?? MISSING,
                },
                {
                    label: "예약자 연락처",
                    value: phone(contact.guardianPhone, "예약자 연락처"),
                },
                {
                    label: "이용자와의 관계",
                    value: detail?.relation ?? MISSING,
                },
            ],
        },
        {
            title: "일정 및 장소",
            rows: [
                { label: "이용 날짜", value: service.dateLabel || MISSING },
                { label: "병원명", value: detail?.hospitalName ?? MISSING },
                { label: "병원 주소", value: service.hospital || MISSING },
                {
                    label: "출발지 상세주소",
                    value: contact.departAddress ?? MISSING,
                },
                {
                    label: "서비스 시작 예정 시간",
                    value: detail?.arriveTime ?? MISSING,
                },
                {
                    label: "병원 진료 예약 시간",
                    value: detail?.reserveTime ?? MISSING,
                },
                { label: "예상 이용 시간", value: detail?.duration ?? MISSING },
                // 계산할 값이 비어 있는 예외 건은 행을 생략한다.
                ...(detail?.expectedEndTime
                    ? [
                          {
                              label: "예상 종료 시간",
                              value: detail.expectedEndTime,
                          },
                      ]
                    : []),
                { label: "진료 내용", value: service.type || MISSING },
                { label: "진료 목적", value: detail?.purpose ?? MISSING },
            ],
        },
        {
            title: "인계 정보",
            note: showHandover
                ? "현장에서 성함·관계·연락처를 대조한 뒤 인계합니다 (매뉴얼 12단계)."
                : undefined,
            rows: [
                {
                    label: "종료 방식",
                    value:
                        END_METHOD_LABEL[cond.endMethod as EndMethodCode] ??
                        MISSING,
                },
                ...(showHandover ? handoverRows("인계자", cond.handover) : []),
                ...(adultHandover || (!independent && detail?.handoverPlace)
                    ? [
                          {
                              label: "인계 장소 및 상세 정보",
                              value: detail?.handoverPlace ?? MISSING,
                          },
                      ]
                    : []),
                ...(!independent && cond.backupHandover
                    ? handoverRows("대체 인계자", cond.backupHandover)
                    : []),
            ],
        },
        {
            title: "요청 및 주의사항",
            rows: [
                {
                    label: "고객 요청사항",
                    value: cond.otherRequests ?? "없음",
                },
                { label: "동행 시 주의사항", value: cond.cautions ?? "없음" },
            ],
        },
    ];
}
