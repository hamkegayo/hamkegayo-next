import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 성인 인계로 입력한 뒤 독립 귀가로 바꾸면 인계자·대체 인계자를 저장·표시하지 않는다 (#342).
 * 폼은 입력값을 지우지 않으므로 스토어에 값이 남은 상태를 그대로 재현한다.
 */

const mockInsert = vi.fn();

vi.mock("@/lib/direct-assignment", () => ({
    newReservationMatchingMode: () => "legacy_auto",
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {} }),
}));
vi.mock("@/utils/supabase/server", () => ({
    createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
        rpc: async () => ({ data: false }),
        from: () => ({
            insert: (row: unknown) => {
                mockInsert(row);
                return {
                    select: () => ({
                        single: async () => ({
                            data: { id: "res-1", code: "RES-001" },
                            error: null,
                        }),
                    }),
                };
            },
        }),
    }),
}));
vi.mock("@/utils/supabase/admin", () => ({
    createAdminClient: () => ({
        from: () => ({
            update: () => ({ eq: () => ({ eq: async () => ({}) }) }),
        }),
    }),
}));
vi.mock("@/lib/address-token.server", () => ({
    verifiedRegionCode: () => "1111010100",
}));
vi.mock("../../_lib/quote.server", () => ({
    quoteReservation: async () => ({
        durationMinutes: 120,
        hourlyRate: 20000,
        feeRate: 0.2,
        surchargeRate: 0,
        amount: 40000,
    }),
}));
vi.mock("@/lib/partner-new-request.server", () => ({
    notifyPartnersOfNewRequest: vi.fn(),
}));
vi.mock("../../_actions/payment", () => ({ resumeReservation: vi.fn() }));
vi.mock("../../_actions/quote", () => ({ getReservationQuote: vi.fn() }));
// 서버 렌더는 zustand 초기 상태만 읽으므로, 현재 상태를 읽도록 바꾼다.
vi.mock("../../_store/reservation-store", async (importOriginal) => {
    const actual =
        await importOriginal<typeof import("../../_store/reservation-store")>();
    const store = actual.useReservationStore;
    return {
        ...actual,
        useReservationStore: Object.assign(() => store.getState(), store),
    };
});

import { createReservation } from "../../_actions/reservation";
import { useReservationStore } from "../../_store/reservation-store";
import { StepReview } from "../step-review";
import { addCalendarDays } from "@/lib/reservation-window";
import { kstToday } from "@/lib/format";

const HANDOVER_COLUMNS = [
    "handover_name",
    "handover_relation",
    "handover_phone",
    "backup_handover_name",
    "backup_handover_relation",
    "backup_handover_phone",
] as const;

const HANDOVER_TEXTS = [
    "최인계",
    "010-5555-6666",
    "박대체",
    "010-7777-8888",
    "자택 현관",
];

const store = () => useReservationStore.getState();
const submit = () => createReservation(store().data);
const review = () => renderToStaticMarkup(createElement(StepReview));
const inserted = () => mockInsert.mock.calls[0][0] as Record<string, unknown>;

beforeEach(() => {
    vi.clearAllMocks();
    store().reset();
    store().patch({
        userName: "김이용",
        userBirth: "1950-03-15",
        userGender: "female",
        userPhone: "010-2222-3333",
        guardianName: "김보호",
        guardianPhone: "010-4444-5555",
        relation: "본인",
        treatment: "정형외과",
        purpose: "무릎",
        mobilityStatus: "혼자 보행 가능",
        cognitiveStatus: "양호",
        agreePreMatchingHealth: true,
        plan: "basic",
        useDate: addCalendarDays(kstToday(), 3) ?? "2099-01-01",
        arriveTime: "09:00",
        reserveTime: "10:00",
        duration: "2시간",
        departAddress: "서울특별시 종로구 세종대로 175",
        hospitalName: "테스트병원",
        hospitalAddress: "서울특별시 서대문구 연세로 50",
        transportTo: "TAXI",
        transportHome: "TAXI",
        endMethod: "ADULT_HANDOVER",
        handoverName: "최인계",
        handoverRelation: "자녀",
        handoverPhone: "010-5555-6666",
        handoverPlace: "자택 현관",
        backupHandoverName: "박대체",
        backupHandoverRelation: "형제",
        backupHandoverPhone: "010-7777-8888",
    });
});

describe("독립 귀가로 바꾼 예약", () => {
    beforeEach(() => store().patch({ endMethod: "INDEPENDENT" }));

    it("인계자·대체 인계자·인계 장소를 모두 null 로 저장한다", async () => {
        expect((await submit()).ok).toBe(true);
        for (const column of [...HANDOVER_COLUMNS, "handover_place"]) {
            expect(inserted()).toHaveProperty(column, null);
        }
    });

    it("신청 확인 단계에 인계자·대체 인계자를 보여주지 않는다", () => {
        const markup = review();
        for (const text of HANDOVER_TEXTS) {
            expect(markup).not.toContain(text);
        }
        expect(markup).not.toContain("인계자");
    });
});

describe("성인 인계 예약", () => {
    const expectSavedAndShown = async () => {
        const markup = review();
        for (const text of HANDOVER_TEXTS) expect(markup).toContain(text);

        expect((await submit()).ok).toBe(true);
        expect(inserted()).toMatchObject({
            handover_name: "최인계",
            handover_relation: "자녀",
            handover_phone: "010-5555-6666",
            handover_place: "자택 현관",
            backup_handover_name: "박대체",
            backup_handover_relation: "형제",
            backup_handover_phone: "010-7777-8888",
        });
    };

    it("인계자·대체 인계자를 저장하고 보여준다", expectSavedAndShown);

    it("독립 귀가로 바꿨다가 돌아오면 입력값 그대로 신청된다", async () => {
        store().patch({ endMethod: "INDEPENDENT" });
        store().patch({ endMethod: "ADULT_HANDOVER" });
        await expectSavedAndShown();
    });
});
