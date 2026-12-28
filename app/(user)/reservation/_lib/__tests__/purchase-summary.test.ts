import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getPurchaseSummary } from "../../_actions/payment";

// 결제 완료 전환에 쓰는 결제 요약 조회 (#336)

const PAY_1_HASH = createHash("sha256")
    .update("hamkegayo:purchase:pay-1")
    .digest("hex");

const { mockGetUser, mockEq, mockMaybeSingle, mockFrom, mockAdmin } =
    vi.hoisted(() => ({
        mockGetUser: vi.fn(),
        mockEq: vi.fn(),
        mockMaybeSingle: vi.fn(),
        mockFrom: vi.fn(),
        mockAdmin: vi.fn(),
    }));

vi.mock("@/utils/supabase/server", () => ({
    createClient: vi.fn(async () => ({
        auth: { getUser: mockGetUser },
        from: mockFrom,
    })),
}));
vi.mock("@/utils/supabase/admin", () => ({ createAdminClient: mockAdmin }));

const query = {
    select: () => query,
    eq: (column: string, value: string) => {
        mockEq(column, value);
        return query;
    },
    order: () => query,
    limit: () => query,
    maybeSingle: mockMaybeSingle,
};

function paid(gross: number, discount: number, plan: string | null = "plus") {
    mockMaybeSingle.mockResolvedValue({
        data: {
            id: "pay-1",
            gross_amount: gross,
            discount_amount: discount,
            reservations: { plan, customer_id: "user-1" },
        },
        error: null,
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    mockFrom.mockReturnValue(query);
});

describe("getPurchaseSummary", () => {
    it("본인 예약의 PAID 선결제만 고객 세션으로 조회한다", async () => {
        paid(50000, 25000);
        expect(await getPurchaseSummary("res-1")).toEqual({
            transactionId: PAY_1_HASH,
            amount: 25000,
            plan: "plus",
        });
        expect(mockFrom).toHaveBeenCalledWith("payments");
        expect(mockEq.mock.calls).toEqual([
            ["reservation_id", "res-1"],
            ["reservations.customer_id", "user-1"],
            ["type", "BASE"],
            ["status", "PAID"],
        ]);
        expect(mockAdmin).not.toHaveBeenCalled();
    });

    it("원본 결제 건 ID 대신 같은 결제에 늘 같은 SHA-256 해시를 준다", async () => {
        paid(50000, 0);
        const first = await getPurchaseSummary("res-1");
        const second = await getPurchaseSummary("res-1");
        expect(first?.transactionId).toMatch(/^[0-9a-f]{64}$/);
        expect(second?.transactionId).toBe(first?.transactionId);
        expect(JSON.stringify(first)).not.toContain("pay-1");
    });

    it("할인이 결제액보다 커도 금액은 음수가 되지 않는다", async () => {
        paid(20000, 25000);
        expect((await getPurchaseSummary("res-1"))?.amount).toBe(0);
    });

    it("해당 결제가 없거나 조회에 실패하면 null", async () => {
        mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });
        expect(await getPurchaseSummary("res-1")).toBeNull();
        vi.spyOn(console, "error").mockImplementation(() => {});
        mockMaybeSingle.mockResolvedValueOnce({
            data: null,
            error: { message: "boom" },
        });
        expect(await getPurchaseSummary("res-1")).toBeNull();
    });

    it("비로그인은 조회하지 않는다", async () => {
        mockGetUser.mockResolvedValue({ data: { user: null } });
        expect(await getPurchaseSummary("res-1")).toBeNull();
        expect(mockFrom).not.toHaveBeenCalled();
    });
});
