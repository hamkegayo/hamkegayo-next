import { createClient } from "@/utils/supabase/server";
import {
    formatUseDate,
    koreanAgeLabel,
    kstTime,
    kstToday,
    toHhmm,
} from "@/lib/format";
import {
    planDisplay,
    type PlanCode,
    type ServiceState,
} from "@/lib/reservation";
import { calcPartnerPayout, formatMinutes, toEpochMs } from "@/lib/pricing";

/** 진행 관리 목록/상세 공용 뷰 */
export type PartnerServiceView = {
    id: string;
    state: ServiceState;
    plan: "Basic" | "Plus";
    /** 병원 표시명 — 주소 그대로(스키마에 병원명 컬럼 없음) */
    hospital: string;
    type: string;
    customerName: string;
    customerAge: string;
    dateLabel: string;
    timeLabel: string;
    /**
     * 예약 시작 예정시각(ISO). 매뉴얼 4단계 — 이 시각 전에는 시작할 수 없다.
     * 화면이 남은 시간을 세려면 문자열 라벨이 아니라 실제 시각이 필요하다.
     */
    plannedStartAt: string | null;
    /** 파트너 실지급 예상액(원) — 최종 요금(없으면 선결제액)에서 수수료를 뺀 값 */
    amount: number;
    /** 산정 기준 금액(원) — 고객이 결제하는 총액 */
    grossAmount: number;
    /** 최종 산정 전이면 true (선결제액 기준의 잠정 금액) */
    amountProvisional: boolean;
    /** 이용시간 표기 — 확정 전에는 예상 소요시간, 확정 후에는 청구 시간 */
    durationLabel: string;
    /** 주말·공휴일 30% 할증 적용 여부 */
    surcharged: boolean;
    code: string;
    /** 도착/시작/종료 기록 시각(없으면 null) */
    arrivedAtLabel: string | null;
    startedAtLabel: string | null;
    endedAtLabel: string | null;
    startMemo: string | null;
    endMemo: string | null;
    /** 단계별 진행 시각 (#55). 키는 DB 컬럼명과 같다. */
    times: Record<string, string | null>;
    /** 이용자 미도착으로 종료된 건 (약관 제15조 ③) */
    noShow: boolean;
    exceptionPending: boolean;
    exceptionResolved?: boolean;
    /** 시스템이 마감한 건. 실제 종료가 아니라는 표시 */
    autoClosedAt: string | null;
    /**
     * 수행 조건 — 매뉴얼 1장이 업무 시작 조건으로 정한 항목 (#77).
     * 인계자 성명·연락처는 **제3자 개인정보**라 확정 후에만 들어온다.
     */
    conditions: PlanDetail;
    /**
     * 확정 후에만 제공되는 연락 정보 (#335 — 처리방침 제5조 ② [단계 2]).
     * 성명·연락처·출발지 상세주소는 단계 1 에 없다. 이 값은 서비스 상세 조회(RLS partner_can_access)로만
     * 내려오므로 수행기록 제출 완료 또는 종료 후 24시간이 지나면 행 자체가 보이지 않는다(제9조 ④).
     */
    contact: ContactInfo;
    /**
     * 상세 화면 전용 예약 정보 (#340 — 처리방침 제5조 ② [단계 2]). 목록·홈은 조회하지 않고 null 이다
     * (제13조, 최소 처리).
     */
    detail: ReservationDetail | null;
};

export type ReservationDetail = {
    patientGender: string | null;
    mobilityStatus: string | null;
    cognitiveStatus: string | null;
    /** 예약자와 이용자의 관계 */
    relation: string | null;
    hospitalName: string | null;
    purpose: string | null;
    /** 서비스 시작 예정 시간 "HH:mm" */
    arriveTime: string | null;
    /** 병원 진료 예약 시간 "HH:mm" */
    reserveTime: string | null;
    /** 예상 이용 시간 표기 */
    duration: string | null;
    /** 서비스 시작 예정 시간 + 예상 이용 시간 "HH:mm" */
    expectedEndTime: string | null;
    handoverPlace: string | null;
};

export type ContactInfo = {
    patientPhone: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    /** 출발지 상세주소 */
    departAddress: string | null;
};

export type PlanDetail = {
    transportTo: string | null;
    transportHome: string | null;
    endMethod: string | null;
    notifyTarget: string | null;
    shareMedicalInfo: boolean;
    /**
     * 대리 예약(보호자 체크) 여부 — user_consent_mode = 'GUARDIAN_CHECK'.
     * 이용자 본인 동의가 아니라 보호자 체크이므로 서비스 시작 전 본인 확인이 필요하다.
     */
    guardianCheck: boolean;
    handover: HandoverPerson | null;
    backupHandover: HandoverPerson | null;
    /** 요청사항·동행 시 주의사항 — 처리방침 제5조 ② [단계 2] 표 (#255) */
    otherRequests: string | null;
    cautions: string | null;
};

export type HandoverPerson = {
    name: string;
    relation: string | null;
    phone: string | null;
};

type ServiceRow = {
    id: string;
    status: ServiceState;
    arrived_at: string | null;
    started_at: string | null;
    ended_at: string | null;
    start_memo: string | null;
    end_memo: string | null;
    notified_at: string | null;
    hospital_arrived_at: string | null;
    reception_at: string | null;
    wait_started_at: string | null;
    wait_ended_at: string | null;
    treatment_started_at: string | null;
    treatment_ended_at: string | null;
    checkout_started_at: string | null;
    checkout_ended_at: string | null;
    home_departed_at: string | null;
    handover_at: string | null;
    no_show: boolean | null;
    termination_kind: string;
    settlements: { amount: number; net: number; reason: string | null }[];
    auto_closed_at: string | null;
    reservations: {
        code: string;
        plan: string;
        hospital_address: string;
        treatment: string;
        patient_name: string;
        patient_birth: string;
        use_date: string;
        arrive_time: string;
        reserve_time: string;
        duration: string;
        surcharge_rate: number | string | null;
        prepaid_amount: number | null;
        billed_minutes: number | null;
        final_amount: number | null;
        transport_to: string | null;
        transport_home: string | null;
        end_method: string | null;
        notify_target: string | null;
        share_medical_info: boolean | null;
        user_consent_mode: string | null;
        handover_name: string | null;
        handover_relation: string | null;
        handover_phone: string | null;
        backup_handover_name: string | null;
        backup_handover_relation: string | null;
        backup_handover_phone: string | null;
        other_requests: string | null;
        cautions: string | null;
        patient_phone: string | null;
        guardian_name: string | null;
        guardian_phone: string | null;
        depart_address: string | null;
        // 상세 조회(DETAIL_SELECT)에서만 내려온다.
        patient_gender?: string | null;
        mobility_status?: string | null;
        cognitive_status?: string | null;
        relation?: string | null;
        hospital_name?: string | null;
        purpose?: string | null;
        duration_minutes?: number | null;
        handover_place?: string | null;
    } | null;
};

function formatDate(useDate: string): string {
    return formatUseDate(useDate);
}

/** ISO → "HH:mm" (기록 시각 표시용) */
function toTimeLabel(iso: string | null): string | null {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return kstTime(d);
}

function ageLabel(birth: string): string {
    return koreanAgeLabel(birth);
}

const SELECT =
    "id, status, arrived_at, started_at, ended_at, start_memo, end_memo, " +
    // 매뉴얼이 각 단계에서 기록하라고 정한 시각 (#55).
    // 약관 제12조 ④ 가 이용시간 분쟁 시 함께 확인하는 자료다.
    "notified_at, hospital_arrived_at, reception_at, wait_started_at, wait_ended_at, " +
    "treatment_started_at, treatment_ended_at, checkout_started_at, checkout_ended_at, " +
    "home_departed_at, handover_at, no_show, auto_closed_at, termination_kind, settlements(amount,net,reason), " +
    "reservations!inner(code, plan, hospital_address, treatment, patient_name, patient_birth, " +
    "use_date, arrive_time, reserve_time, duration, surcharge_rate, prepaid_amount, billed_minutes, final_amount, " +
    // 확정 후에만 제공되는 단계 2 항목 (#77 · 처리방침 제5조 ②).
    // 인계자는 이용자 본인이 아닌 제3자의 개인정보다.
    "transport_to, transport_home, end_method, notify_target, share_medical_info, " +
    // 대리 예약(보호자 체크) 구분용 — 파트너가 본인 확인 대상인지 알아야 한다 (처리방침 제10조).
    "user_consent_mode, " +
    "handover_name, handover_relation, handover_phone, " +
    "backup_handover_name, backup_handover_relation, backup_handover_phone, " +
    // 요청사항·동행 시 주의사항도 단계 2 항목이다 (처리방침 제5조 ② 표, #255).
    "other_requests, cautions, " +
    // 연락 정보 (#335) — 확정 후 단계 2 항목(성명·연락처·출발지 상세주소). 결제정보는 넣지 않는다(제5조 ⑤).
    "patient_phone, guardian_name, guardian_phone, depart_address)";

/** 상세 화면 전용 (#340). 목록·홈 조회에는 넣지 않는다(처리방침 제13조). */
const DETAIL_SELECT = SELECT.replace(
    /\)$/,
    ", patient_gender, mobility_status, cognitive_status, relation, hospital_name, purpose, " +
        "duration_minutes, handover_place)",
);

/**
 * 예상 종료 시간 "HH:mm"(KST) = 서비스 시작 예정 시간 + 예상 이용 시간 (#340).
 * 값이 비어 있거나 해석할 수 없으면 null — 화면은 생략한다.
 */
export function expectedEndTime(
    useDate: string | null | undefined,
    arriveTime: string | null | undefined,
    durationMinutes: number | null | undefined,
): string | null {
    if (!useDate || !arriveTime || !durationMinutes) return null;
    const start = toEpochMs(useDate, arriveTime);
    return start === null ? null : kstTime(start + durationMinutes * 60_000);
}

function toDetail(
    res: NonNullable<ServiceRow["reservations"]>,
): ReservationDetail {
    const text = (v: string | null | undefined) => v?.trim() || null;
    return {
        patientGender: text(res.patient_gender),
        mobilityStatus: text(res.mobility_status),
        cognitiveStatus: text(res.cognitive_status),
        relation: text(res.relation),
        hospitalName: text(res.hospital_name),
        purpose: text(res.purpose),
        arriveTime: res.arrive_time ? toHhmm(res.arrive_time) : null,
        reserveTime: res.reserve_time ? toHhmm(res.reserve_time) : null,
        duration:
            text(res.duration) ??
            (res.duration_minutes ? formatMinutes(res.duration_minutes) : null),
        expectedEndTime: expectedEndTime(
            res.use_date,
            res.arrive_time,
            res.duration_minutes,
        ),
        handoverPlace: text(res.handover_place),
    };
}

/**
 * @param withContact 상세 화면만 true. 목록·홈은 연락·상세 정보를 화면에 쓰지 않으므로 비워 둔다 —
 *   필요 없는 개인정보를 클라이언트로 내리지 않는다(처리방침 제13조, 최소 처리).
 */
function toView(r: ServiceRow, withContact = false): PartnerServiceView {
    const res = r.reservations;
    const planCode: PlanCode = res?.plan === "plus" ? "plus" : "basic";

    // 최종 산정 전에는 선결제액을 잠정 기준으로 보여준다.
    // 파트너 도착 희망시각이 시작 기준이다(예약 폼의 arrive_time).
    const plannedStartMs = res
        ? toEpochMs(res.use_date, res.arrive_time)
        : null;

    const grossAmount = res?.final_amount ?? res?.prepaid_amount ?? 0;
    const payout = calcPartnerPayout(planCode, grossAmount);
    const exceptionSettlement =
        ["PROVIDER_FAULT", "EMERGENCY"].includes(r.termination_kind) &&
        r.status === "COMPLETED"
            ? r.settlements?.find((s) => s.reason === "SERVICE_EXCEPTION")
            : undefined;

    const person = (
        name: string | null | undefined,
        relation: string | null | undefined,
        phone: string | null | undefined,
    ): HandoverPerson | null =>
        name?.trim()
            ? {
                  name: name.trim(),
                  relation: relation?.trim() || null,
                  phone: phone?.trim() || null,
              }
            : null;

    return {
        id: r.id,
        state: r.status,
        plan: planDisplay(planCode),
        hospital: res?.hospital_address ?? "",
        type: res?.treatment ?? "",
        customerName: res?.patient_name ?? "",
        customerAge: res ? ageLabel(res.patient_birth) : "",
        dateLabel: res ? formatDate(res.use_date) : "",
        timeLabel: res ? toHhmm(res.reserve_time) : "",
        plannedStartAt: plannedStartMs
            ? new Date(plannedStartMs).toISOString()
            : null,
        amount: exceptionSettlement?.net ?? payout.net,
        grossAmount,
        amountProvisional: res?.final_amount == null,
        durationLabel: res?.billed_minutes
            ? formatMinutes(res.billed_minutes)
            : (res?.duration ?? ""),
        surcharged: Number(res?.surcharge_rate ?? 0) > 0,
        code: res?.code ?? "",
        arrivedAtLabel: toTimeLabel(r.arrived_at),
        startedAtLabel: toTimeLabel(r.started_at),
        endedAtLabel: toTimeLabel(r.ended_at),
        startMemo: r.start_memo,
        endMemo: r.end_memo,
        times: {
            notified_at: r.notified_at,
            hospital_arrived_at: r.hospital_arrived_at,
            reception_at: r.reception_at,
            wait_started_at: r.wait_started_at,
            wait_ended_at: r.wait_ended_at,
            treatment_started_at: r.treatment_started_at,
            treatment_ended_at: r.treatment_ended_at,
            checkout_started_at: r.checkout_started_at,
            checkout_ended_at: r.checkout_ended_at,
            home_departed_at: r.home_departed_at,
            handover_at: r.handover_at,
        },
        noShow: r.no_show === true,
        exceptionPending:
            r.status !== "COMPLETED" &&
            ["PROVIDER_FAULT", "EMERGENCY"].includes(r.termination_kind),
        exceptionResolved: !!exceptionSettlement,
        autoClosedAt: r.auto_closed_at,
        conditions: {
            transportTo: res?.transport_to ?? null,
            transportHome: res?.transport_home ?? null,
            endMethod: res?.end_method ?? null,
            notifyTarget: res?.notify_target ?? null,
            shareMedicalInfo: res?.share_medical_info === true,
            guardianCheck: res?.user_consent_mode === "GUARDIAN_CHECK",
            handover: person(
                res?.handover_name,
                res?.handover_relation,
                res?.handover_phone,
            ),
            backupHandover: person(
                res?.backup_handover_name,
                res?.backup_handover_relation,
                res?.backup_handover_phone,
            ),
            otherRequests: res?.other_requests?.trim() || null,
            cautions: res?.cautions?.trim() || null,
        },
        contact: {
            patientPhone: (withContact && res?.patient_phone?.trim()) || null,
            guardianName: (withContact && res?.guardian_name?.trim()) || null,
            guardianPhone: (withContact && res?.guardian_phone?.trim()) || null,
            departAddress: (withContact && res?.depart_address?.trim()) || null,
        },
        detail: withContact && res ? toDetail(res) : null,
    };
}

/** 로그인 파트너의 서비스(진행 관리) 목록 — 최신순 */
export async function getPartnerServices(): Promise<PartnerServiceView[]> {
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();
        if (!user) return [];

        const { data, error } = await supabase
            .from("services")
            .select(SELECT)
            .eq("partner_id", user.id)
            .order("created_at", { ascending: false })
            .returns<ServiceRow[]>();

        if (error || !data) return [];
        return data.map((r) => toView(r));
    } catch {
        return [];
    }
}

/**
 * 오늘 날짜(YYYY-MM-DD · KST).
 *
 *  서버가 UTC 로 돌면 KST 09시 이전에는 어제가 나온다 — "오늘 일정" 에
 *  전날 건이 뜨고 오늘 건이 빠진다.
 */
function localToday(): string {
    return kstToday();
}

/**
 * 진행 관리 뱃지용 카운트 — 아직 완료되지 않은(진행 예정/진행중) 서비스 수.
 * 비로그인/조회 실패 시 0.
 */
export async function getPartnerActiveCount(): Promise<number> {
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();
        if (!user) return 0;

        const { count, error } = await supabase
            .from("services")
            .select("id", { count: "exact", head: true })
            .eq("partner_id", user.id)
            .in("status", ["SCHEDULED", "IN_PROGRESS"]);

        if (error) return 0;
        return count ?? 0;
    } catch {
        return 0;
    }
}

/**
 * 오늘(use_date=오늘) 진행 예정/진행중 서비스 — 파트너 홈 "오늘 일정"용.
 * 시간(HH:mm) 오름차순 정렬.
 */
export async function getPartnerTodayServices(): Promise<PartnerServiceView[]> {
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();
        if (!user) return [];

        const { data, error } = await supabase
            .from("services")
            .select(SELECT)
            .eq("partner_id", user.id)
            .in("status", ["SCHEDULED", "IN_PROGRESS"])
            .eq("reservations.use_date", localToday())
            .returns<ServiceRow[]>();

        if (error || !data) return [];
        return data
            .map((r) => toView(r))
            .sort((a, b) => a.timeLabel.localeCompare(b.timeLabel));
    } catch {
        return [];
    }
}

/** 서비스 단건(진행 관리 상세) */
/**
 * 파트너가 남긴 현장 고지·오류 기록 (#55 — 대응카드 13 · 26).
 *
 *  현장 확인표가 "기록했다" 를 확인하라고 요구한다. 확인할 화면이 없으면
 *  규정은 지켜졌는지 알 수 없다. RLS 가 본인 것만 내려준다.
 */
export type ServiceNoticeView = {
    id: string;
    kind: "OVERRUN_NOTICE" | "BUTTON_ERROR";
    status: "OPEN" | "RESOLVED";
    /** 파트너가 적은 실제 시각 "HH:mm" */
    occurredAtLabel: string;
    detail: string;
    errorText: string;
    /** 운영센터 안내. 처리 완료된 건에만 있다. */
    memo: string;
};

export async function getServiceNotices(
    serviceId: string,
): Promise<ServiceNoticeView[]> {
    try {
        const supabase = await createClient();
        const { data } = await supabase
            .from("service_notices")
            .select("id, kind, status, occurred_at, detail, error_text, memo")
            .eq("service_id", serviceId)
            .order("reported_at", { ascending: false });

        return (data ?? []).map((n) => ({
            id: n.id,
            kind: n.kind,
            status: n.status,
            occurredAtLabel: toTimeLabel(n.occurred_at) ?? "",
            detail: n.detail ?? "",
            errorText: n.error_text ?? "",
            memo: n.memo ?? "",
        }));
    } catch {
        return [];
    }
}

export async function getPartnerService(
    serviceId: string,
): Promise<PartnerServiceView | null> {
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();
        if (!user) return null;

        const { data, error } = await supabase
            .from("services")
            .select(DETAIL_SELECT)
            .eq("id", serviceId)
            .eq("partner_id", user.id)
            .maybeSingle<ServiceRow>();

        if (error || !data) return null;
        return toView(data, true);
    } catch {
        return null;
    }
}
