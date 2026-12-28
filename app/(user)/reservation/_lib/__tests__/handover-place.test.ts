import { beforeEach, describe, expect, it, vi } from "vitest";

/** 인계 장소 및 상세 정보 (#340) — 성인 인계에서만 필수, 그 외에는 null 저장. */

const mockInsert = vi.fn();
const mockSingle = vi.fn();

vi.mock("@/lib/direct-assignment", () => ({
    newReservationMatchingMode: () => "legacy_auto",
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/utils/supabase/server", () => ({
    createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
        rpc: async () => ({ data: false }),
        from: () => ({
            insert: (row: unknown) => {
                mockInsert(row);
                return { select: () => ({ single: mockSingle }) };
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
vi.mock("../quote.server", () => ({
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

import { createReservation } from "../../_actions/reservation";
import { addCalendarDays } from "@/lib/reservation-window";
import { kstToday } from "@/lib/format";
import { reservationServerSchema, step2Form } from "../schema";

const MESSAGE = "인계 장소 및 상세 정보를 입력해 주세요.";

function input(over: Record<string, unknown> = {}) {
    return {
        userName: "김이용",
        userBirth: "1950-03-15",
        userGender: "female" as const,
        userPhone: "010-2222-3333",
        guardianName: "김보호",
        guardianPhone: "010-4444-5555",
        relation: "본인",
        treatment: "정형외과",
        purpose: "무릎",
        mobilityStatus: "혼자 보행 가능",
        cognitiveStatus: "양호",
        agreePreMatchingHealth: true,
        notifyTarget: "BOTH" as const,
        shareMedicalInfo: false,
        plan: "basic" as const,
        useDate: addCalendarDays(kstToday(), 3) ?? "2099-01-01",
        arriveTime: "09:00",
        reserveTime: "10:00",
        duration: "2시간",
        departAddress: "서울특별시 종로구 세종대로 175",
        hospitalName: "테스트병원",
        hospitalAddress: "서울특별시 서대문구 연세로 50",
        transportTo: "TAXI" as const,
        transportHome: "TAXI" as const,
        endMethod: "ADULT_HANDOVER" as const,
        handoverName: "최인계",
        handoverRelation: "자녀",
        handoverPhone: "010-5555-6666",
        handoverPlace: " 자택 현관 ",
        ...over,
    };
}

const paths = (r: {
    success: boolean;
    error?: { issues: { path: unknown[] }[] };
}) => (r.success ? [] : r.error!.issues.map((i) => String(i.path[0])));

describe("handoverPlace 검증", () => {
    it.each([
        ["step2Form", step2Form],
        ["reservationServerSchema", reservationServerSchema],
    ])("%s — 성인 인계에서는 필수", (_name, schema) => {
        expect(schema.safeParse(input()).success).toBe(true);
        for (const handoverPlace of [undefined, "", "   "]) {
            expect(paths(schema.safeParse(input({ handoverPlace })))).toEqual([
                "handoverPlace",
            ]);
        }
        expect(
            paths(schema.safeParse(input({ handoverPlace: "가".repeat(301) }))),
        ).toEqual(["handoverPlace"]);
    });

    it("독립 귀가는 요구하지 않는다", () => {
        expect(
            step2Form.safeParse(
                input({ endMethod: "INDEPENDENT", handoverPlace: "" }),
            ).success,
        ).toBe(true);
    });
});

describe("createReservation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockSingle.mockResolvedValue({
            data: { id: "res-1", code: "RES-001" },
            error: null,
        });
    });

    const inserted = () =>
        mockInsert.mock.calls[0][0] as Record<string, unknown>;

    it("성인 인계는 다듬은 값을 저장한다", async () => {
        expect((await createReservation(input())).ok).toBe(true);
        expect(inserted().handover_place).toBe("자택 현관");
    });

    it("독립 귀가는 남아 있던 값이 있어도 null 로 저장한다", async () => {
        await createReservation(input({ endMethod: "INDEPENDENT" }));
        expect(inserted().handover_place).toBeNull();
    });

    it("성인 인계에 장소가 없으면 저장하지 않고 이유를 알린다", async () => {
        expect(await createReservation(input({ handoverPlace: "" }))).toEqual({
            ok: false,
            reason: "validation",
            message: MESSAGE,
        });
        expect(mockInsert).not.toHaveBeenCalled();
    });
});
