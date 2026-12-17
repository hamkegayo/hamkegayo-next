import { beforeEach, describe, expect, it, vi } from "vitest";

// 대리 예약 보호자 동의 체크 (개인정보처리방침 제10조 ②·④, #326)

const { mockInsert, mockSingle, mockRpc, mockGetUser, mockAfter, mockNotify } =
    vi.hoisted(() => {
        const mockSingle = vi.fn();
        const mockSelect = vi.fn(() => ({ single: mockSingle }));
        const mockInsert = vi.fn(() => ({ select: mockSelect }));
        return {
            mockInsert,
            mockSingle,
            mockRpc: vi.fn(),
            mockGetUser: vi.fn(),
            mockAfter: vi.fn(),
            mockNotify: vi.fn(async () => {}),
        };
    });

const adminDelete = vi.hoisted(() => vi.fn());

vi.mock("next/server", () => ({ after: mockAfter }));
vi.mock("next/headers", () => ({
    headers: vi.fn(async () => new Headers({ host: "localhost:3000" })),
}));
vi.mock("@/utils/supabase/server", () => ({
    createClient: vi.fn(async () => ({
        auth: { getUser: mockGetUser },
        rpc: mockRpc,
        from: vi.fn(() => ({ insert: mockInsert })),
    })),
}));
vi.mock("@/utils/supabase/admin", () => ({
    createAdminClient: vi.fn(() => ({
        from: vi.fn(() => ({
            update: vi.fn(() => ({
                eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
            })),
            delete: adminDelete,
        })),
    })),
}));
vi.mock("@/lib/address-token.server", () => ({
    verifiedRegionCode: vi.fn(() => "1168010100"),
}));
vi.mock("../quote.server", () => ({
    quoteReservation: vi.fn(async () => ({
        durationMinutes: 120,
        hourlyRate: 30000,
        feeRate: 0.2,
        surchargeRate: 0,
        amount: 60000,
    })),
}));
vi.mock("@/lib/partner-new-request.server", () => ({
    notifyPartnersOfNewRequest: mockNotify,
}));
vi.mock("@/lib/direct-assignment", () => ({
    newReservationMatchingMode: vi.fn(() => "legacy_auto"),
}));

import { kstToday } from "@/lib/format";
import { addCalendarDays } from "@/lib/reservation-window";
import { createReservation } from "../../_actions/reservation";
import { reservationServerSchema, step1Form } from "../schema";

function step1(over: Record<string, unknown> = {}) {
    return {
        userName: "홍길동",
        userBirth: "1950-01-01",
        userGender: "male" as const,
        userPhone: "010-1234-5678",
        guardianName: "홍보호",
        guardianPhone: "010-9876-5432",
        relation: "자녀",
        treatment: "정형외과",
        purpose: "외래 진료",
        mobilityStatus: "부축 필요",
        cognitiveStatus: "의사소통 원활",
        notifyTarget: "BOTH" as const,
        shareMedicalInfo: false,
        agreePreMatchingHealth: true,
        ...over,
    };
}

function reservationInput(over: Record<string, unknown> = {}) {
    const useDate = addCalendarDays(kstToday(), 3) ?? "2099-01-01";
    return {
        ...step1(),
        plan: "basic" as const,
        useDate,
        arriveTime: "09:00",
        reserveTime: "10:00",
        duration: "2시간",
        departAddress: "서울특별시 강남구 역삼동 123-45",
        hospitalName: "테스트정형외과",
        hospitalAddress: "서울특별시 서초구 반포대로 58",
        transportTo: "TAXI" as const,
        transportHome: "TAXI" as const,
        endMethod: "INDEPENDENT" as const,
        ...over,
    };
}

function paths(parsed: ReturnType<typeof step1Form.safeParse>): string[] {
    return parsed.success
        ? []
        : parsed.error.issues.map((i) => String(i.path[0]));
}

describe("대리 예약 보호자 동의 체크 스키마 (제10조 ②·④)", () => {
    it("본인 관계는 기존처럼 거동·인지 상태 동의가 필요하다", () => {
        expect(
            step1Form.safeParse(
                step1({ relation: "본인", agreePreMatchingHealth: true }),
            ).success,
        ).toBe(true);
        expect(
            paths(
                step1Form.safeParse(
                    step1({ relation: "본인", agreePreMatchingHealth: false }),
                ),
            ),
        ).toEqual(["agreePreMatchingHealth"]);
    });

    it("대리 관계는 보호자가 거동·인지 상태 제공에 체크해야 한다", () => {
        expect(step1Form.safeParse(step1()).success).toBe(true);
        expect(
            paths(
                step1Form.safeParse(step1({ agreePreMatchingHealth: false })),
            ),
        ).toEqual(["agreePreMatchingHealth"]);
    });

    it("진료 내용 보호자 전달은 선택이라 true·false 모두 허용한다", () => {
        for (const shareMedicalInfo of [true, false]) {
            expect(
                step1Form.safeParse(step1({ shareMedicalInfo })).success,
            ).toBe(true);
        }
    });

    it("동의 방식·사유·권한 서약 입력은 더 이상 요구하지 않는다", () => {
        // 이전 필드를 보내지 않아도 통과하고, 스키마에도 남아 있지 않다.
        expect(step1Form.safeParse(step1()).success).toBe(true);
        const keys = Object.keys(reservationServerSchema.shape);
        for (const removed of [
            "consentMode",
            "proxyReasonCode",
            "proxyReasonDetail",
            "proxyAuthorityPledge",
            "proxyAuthorityAgreed",
        ]) {
            expect(keys).not.toContain(removed);
        }
    });

    it("서버 스키마도 같은 규칙을 적용한다 (화면 우회 방지)", () => {
        expect(
            reservationServerSchema.safeParse(reservationInput()).success,
        ).toBe(true);
        expect(
            reservationServerSchema.safeParse(
                reservationInput({ agreePreMatchingHealth: false }),
            ).success,
        ).toBe(false);
    });
});

describe("createReservation — 대리 예약 (제10조)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
        mockSingle.mockResolvedValue({
            data: { id: "res-1", code: "RES-001" },
            error: null,
        });
        mockRpc.mockResolvedValue({ data: false, error: null });
    });

    function inserted() {
        const calls = mockInsert.mock.calls as unknown[][];
        return calls[0]?.[0] as Record<string, unknown>;
    }

    it("보호자 체크만으로 링크·인증 없이 등록되고 바로 다음 단계로 간다", async () => {
        const res = await createReservation(reservationInput());

        expect(res).toMatchObject({ ok: true, matchingMode: "legacy_auto" });
        expect(res).not.toHaveProperty("consent");
        expect(
            mockRpc.mock.calls.some((c) => c[0] === "issue_user_consent_token"),
        ).toBe(false);
        expect(inserted().user_consent_status).not.toBe("PENDING_USER");
        expect(mockAfter).toHaveBeenCalledTimes(1);
    });

    it("보호자가 진료 내용 전달에 체크하면 true, 아니면 false 로 저장한다", async () => {
        await createReservation(reservationInput({ shareMedicalInfo: true }));
        expect(inserted().share_medical_info).toBe(true);

        vi.clearAllMocks();
        mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
        mockSingle.mockResolvedValue({
            data: { id: "res-2", code: "RES-002" },
            error: null,
        });
        mockRpc.mockResolvedValue({ data: false, error: null });

        await createReservation(reservationInput({ shareMedicalInfo: false }));
        expect(inserted().share_medical_info).toBe(false);
    });

    it("거동·인지 상태 제공 동의가 없으면 DB 를 호출하지 않고 거절한다", async () => {
        const res = await createReservation(
            reservationInput({ agreePreMatchingHealth: false }),
        );
        expect(res).toMatchObject({ ok: false, reason: "validation" });
        expect(mockInsert).not.toHaveBeenCalled();
    });

    it("본인 예약은 기존 흐름 그대로 등록한다", async () => {
        const res = await createReservation(
            reservationInput({ relation: "본인", shareMedicalInfo: true }),
        );
        expect(res).toMatchObject({ ok: true });
        expect(inserted().share_medical_info).toBe(true);
        expect(mockAfter).toHaveBeenCalledTimes(1);
    });
});
