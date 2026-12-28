import { beforeEach, describe, expect, it, vi } from "vitest";

// 예약 생성 시 최초 유입 경로(UTM) 기록 (#336) — 개인정보처리방침 제2조·제8조 ②

const { mockInsert, mockSingle, mockRpc, mockGetUser, adminInsert } =
    vi.hoisted(() => {
        const mockSingle = vi.fn();
        const mockSelect = vi.fn(() => ({ single: mockSingle }));
        const mockInsert = vi.fn(() => ({ select: mockSelect }));
        const adminInsert = vi.fn(async () => ({ error: null }));
        return {
            mockInsert,
            mockSingle,
            mockRpc: vi.fn(),
            mockGetUser: vi.fn(),
            adminInsert,
        };
    });

vi.mock("next/server", () => ({ after: vi.fn() }));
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
            insert: adminInsert,
            // 지역 코드 기록(recordRegionCodes)이 쓴다
            update: vi.fn(() => ({
                eq: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
            })),
            delete: vi.fn(),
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
    notifyPartnersOfNewRequest: vi.fn(async () => {}),
}));
vi.mock("@/lib/direct-assignment", () => ({
    newReservationMatchingMode: vi.fn(() => "legacy_auto"),
}));

import { kstToday } from "@/lib/format";
import { addCalendarDays } from "@/lib/reservation-window";
import { createReservation } from "../../_actions/reservation";

// 90일 범위 검사를 받으므로 실행 시점 기준으로 만든다
const SEEN_AT = new Date(Date.now() - 60_000).toISOString();

function reservationInput() {
    const useDate = addCalendarDays(kstToday(), 3) ?? "2099-01-01";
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
    };
}

function firstTouchInserts() {
    return (adminInsert.mock.calls as unknown[][])
        .map((c) => c[0] as Record<string, unknown>)
        .filter((p) => "first_touch_utm_source" in p);
}

describe("createReservation — 최초 유입 경로 기록 (#336)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
        mockSingle.mockResolvedValue({
            data: { id: "res-1", code: "RES-001" },
            error: null,
        });
        mockRpc.mockResolvedValue({ data: false, error: null });
    });

    it("동의한 방문자가 보낸 값은 서비스 권한으로 예약에 기록한다", async () => {
        const res = await createReservation(reservationInput(), {
            utm_source: "meta",
            utm_medium: "cpc",
            utm_campaign: "winter",
            utm_content: null,
            utm_term: null,
            fbclid: "IwAR_abc",
            gclid: null,
            landing_path: "/service",
            first_seen_at: SEEN_AT,
        });
        expect(res.ok).toBe(true);
        expect(firstTouchInserts()).toEqual([
            {
                reservation_id: "res-1",
                first_touch_utm_source: "meta",
                first_touch_utm_medium: "cpc",
                first_touch_utm_campaign: "winter",
                first_touch_utm_content: null,
                first_touch_utm_term: null,
                first_touch_fbclid: "IwAR_abc",
                first_touch_gclid: null,
                first_touch_landing_path: "/service",
                first_touch_seen_at: SEEN_AT,
            },
        ]);
        // 예약 행에는 싣지 않는다 — 별도 테이블(reservation_attributions)에만 서비스 권한으로 기록한다
        const row = (mockInsert.mock.calls as unknown[][])[0][0] as Record<
            string,
            unknown
        >;
        expect(Object.keys(row).some((k) => k.startsWith("first_touch_"))).toBe(
            false,
        );
    });

    it.each([[undefined], [null], [{}], ["garbage"]])(
        "동의하지 않아 값이 없거나(%j) 신호가 없으면 아무것도 기록하지 않고 예약은 성공한다",
        async (touch) => {
            const res = await createReservation(reservationInput(), touch);
            expect(res.ok).toBe(true);
            expect(firstTouchInserts()).toHaveLength(0);
        },
    );

    it("형식이 어긋난 값은 걸러서 기록한다", async () => {
        await createReservation(reservationInput(), {
            utm_source: "x".repeat(300),
            fbclid: "bad value<script>",
            gclid: "ok-1",
            landing_path: "https://evil.example",
        });
        const [inserted] = firstTouchInserts();
        expect(String(inserted.first_touch_utm_source)).toHaveLength(100);
        expect(inserted.first_touch_fbclid).toBeNull();
        expect(inserted.first_touch_gclid).toBe("ok-1");
        expect(inserted.first_touch_landing_path).toBeNull();
    });
});
