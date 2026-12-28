import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 파트너 세부 진행 예약 정보 (#340) — 예상 종료 시간, 상세 전용 조회(처리방침 제13조), 4개 섹션.
 */

const selectSpy = vi.fn();
const rows: unknown[] = [];

vi.mock("@/utils/supabase/server", () => ({
    createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "P1" } } }) },
        from: () => ({
            select: (cols: string) => {
                selectSpy(cols);
                const q: Record<string, unknown> = {};
                for (const m of ["eq", "in", "order", "returns"])
                    q[m] = () => q;
                q.maybeSingle = () =>
                    Promise.resolve({ data: rows[0], error: null });
                q.then = (res: (v: unknown) => unknown) =>
                    Promise.resolve({ data: rows, error: null }).then(res);
                return q;
            },
        }),
    }),
}));

import {
    expectedEndTime,
    getPartnerService,
    getPartnerServices,
    getPartnerTodayServices,
} from "../../../../_lib/services.server";
import { buildInfoSections } from "../info-sections";
import { RequestInfoModal } from "../request-info-modal";

const DETAIL_COLUMNS = [
    "patient_gender",
    "mobility_status",
    "cognitive_status",
    "relation",
    "hospital_name",
    "purpose",
    "duration_minutes",
    "handover_place",
];

const reservation = {
    code: "R-1",
    plan: "basic",
    hospital_address: "서울 종로구 대학로 101",
    treatment: "정형외과",
    patient_name: "김이용",
    patient_birth: "1948-03-02",
    patient_gender: "female",
    use_date: "2026-12-30",
    arrive_time: "09:00",
    reserve_time: "10:00",
    duration: "3시간",
    duration_minutes: 180,
    mobility_status: "보행 보조 필요",
    cognitive_status: "양호",
    relation: "자녀",
    hospital_name: "서울대병원",
    purpose: "무릎 통증",
    end_method: "ADULT_HANDOVER",
    handover_name: "최인계",
    handover_relation: "배우자",
    handover_phone: "01055556666",
    handover_place: "자택 101동 1층 현관",
    backup_handover_name: "정예비",
    backup_handover_relation: "친척",
    backup_handover_phone: "0212345678",
    other_requests: "휠체어 대여 부탁",
    cautions: "계단 주의",
    patient_phone: "01011112222",
    guardian_name: "박보호",
    guardian_phone: "01033334444",
    depart_address: "서울 강남구 테헤란로 1",
};

function row(over: Record<string, unknown> = {}) {
    return {
        id: "S1",
        status: "SCHEDULED",
        settlements: [],
        termination_kind: "NORMAL",
        reservations: { ...reservation, ...over },
    };
}

beforeEach(() => {
    selectSpy.mockClear();
    rows.length = 0;
    rows.push(row());
});

describe("expectedEndTime", () => {
    it("서비스 시작 예정 시간에 예상 이용 시간을 더한다", () => {
        expect(expectedEndTime("2026-12-30", "09:00", 180)).toBe("12:00");
        expect(expectedEndTime("2026-12-30", "16:30", 150)).toBe("19:00");
    });

    it("값이 비어 있거나 해석할 수 없으면 null", () => {
        expect(expectedEndTime(null, "09:00", 120)).toBeNull();
        expect(expectedEndTime("2026-12-30", null, 120)).toBeNull();
        expect(expectedEndTime("2026-12-30", "09:00", null)).toBeNull();
        expect(expectedEndTime("2026-12-30", "09:00", 0)).toBeNull();
        expect(expectedEndTime("2026-12-30", "미정", 120)).toBeNull();
    });
});

describe("상세 전용 조회", () => {
    it("상세 조회만 추가 컬럼을 고르고 상세 정보를 채운다", async () => {
        const detail = await getPartnerService("S1");
        const cols = selectSpy.mock.calls[0][0] as string;
        for (const c of DETAIL_COLUMNS)
            expect(cols).toMatch(new RegExp(`\\b${c}\\b`));
        expect(cols).not.toMatch(/payments|card|order_id|transaction/i);
        expect(detail?.detail).toMatchObject({
            patientGender: "female",
            relation: "자녀",
            hospitalName: "서울대병원",
            arriveTime: "09:00",
            reserveTime: "10:00",
            expectedEndTime: "12:00",
            handoverPlace: "자택 101동 1층 현관",
        });
    });

    it("목록·오늘 일정은 추가 컬럼을 조회하지 않고 detail 도 비운다", async () => {
        const list = await getPartnerServices();
        const today = await getPartnerTodayServices();
        for (const [cols] of selectSpy.mock.calls as [string][]) {
            for (const c of DETAIL_COLUMNS)
                expect(cols).not.toMatch(new RegExp(`\\b${c}\\b`));
        }
        expect(list[0].detail).toBeNull();
        expect(today[0].detail).toBeNull();
    });
});

describe("예약 정보 섹션", () => {
    async function sections() {
        return buildInfoSections((await getPartnerService("S1"))!);
    }
    const labels = async (title: string) =>
        (await sections())
            .find((s) => s.title === title)!
            .rows.map((r) => r.label);

    it("모달이 4개 섹션과 인계 장소·전화 링크를 보여준다", async () => {
        const service = (await getPartnerService("S1"))!;
        const markup = renderToStaticMarkup(
            createElement(RequestInfoModal, {
                open: true,
                onClose: () => {},
                service,
            }),
        );
        for (const text of [
            "이용자 및 예약자 정보",
            "일정 및 장소",
            "인계 정보",
            "요청 및 주의사항",
            "여성",
            "보행 보조 필요",
            "서울대병원",
            "예상 종료 시간",
            "12:00",
            "인계 장소 및 상세 정보",
            "자택 101동 1층 현관",
            "휠체어 대여 부탁",
            "계단 주의",
            'href="tel:01055556666"',
            'href="tel:0212345678"',
        ]) {
            expect(markup).toContain(text);
        }
        // 종료 방식은 "인계 정보" 에만 있다 (중복 제거)
        expect(markup.split("종료 방식")).toHaveLength(2);
    });

    it("예상 종료를 계산할 수 없으면 행을 생략한다", async () => {
        rows[0] = row({ duration_minutes: null });
        expect(await labels("일정 및 장소")).not.toContain("예상 종료 시간");
    });

    it("독립 귀가는 종료 방식만 보여준다", async () => {
        rows[0] = row({
            end_method: "INDEPENDENT",
            handover_name: null,
            handover_place: null,
            backup_handover_name: null,
        });
        expect(await labels("인계 정보")).toEqual(["종료 방식"]);
    });

    it("독립 귀가에 인계자·대체 인계자 값이 남아 있어도 숨긴다", async () => {
        rows[0] = row({ end_method: "INDEPENDENT" });
        const handover = (await sections()).find(
            (s) => s.title === "인계 정보",
        )!;
        expect(handover.rows.map((r) => r.label)).toEqual(["종료 방식"]);
        expect(handover.note).toBeUndefined();
    });

    it("종료 방식이 없는 기존 예약은 남은 인계자 값을 보여준다", async () => {
        rows[0] = row({ end_method: null });
        expect(await labels("인계 정보")).toEqual(
            expect.arrayContaining(["인계자 성함", "대체 인계자 성함"]),
        );
    });

    it("기존 성인 인계 예약(장소 없음)은 '정보 없음'", async () => {
        rows[0] = row({ handover_place: null });
        const place = (await sections())
            .find((s) => s.title === "인계 정보")!
            .rows.find((r) => r.label === "인계 장소 및 상세 정보");
        expect(place?.value).toBe("정보 없음");
    });
});
