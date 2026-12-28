import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reportPurchase } from "../report-purchase";

// 결제 완료 전환 보고 — 동의가 없으면 서버를 부르지 않는다 (#336)

const { mockSummary, mockTrack, mockConsent } = vi.hoisted(() => ({
    mockSummary: vi.fn(),
    mockTrack: vi.fn(),
    mockConsent: vi.fn(),
}));

vi.mock("../../_actions/payment", () => ({ getPurchaseSummary: mockSummary }));
vi.mock("@/lib/analytics", () => ({ trackPurchaseOnce: mockTrack }));
vi.mock("@/lib/consent", () => ({ isConsentGranted: mockConsent }));

beforeEach(() => {
    vi.clearAllMocks();
    mockConsent.mockReturnValue(true);
    mockSummary.mockResolvedValue({
        transactionId: "hash-1",
        amount: 30000,
        plan: "plus",
    });
});
afterEach(() => vi.restoreAllMocks());

describe("reportPurchase", () => {
    it("동의가 없으면 결제 요약을 조회하지 않는다", async () => {
        mockConsent.mockReturnValue(false);
        await reportPurchase("res-1");
        expect(mockSummary).not.toHaveBeenCalled();
        expect(mockTrack).not.toHaveBeenCalled();
    });

    it("동의가 있으면 조회한 결제를 전송한다", async () => {
        await reportPurchase("res-1");
        expect(mockSummary).toHaveBeenCalledWith("res-1");
        expect(mockTrack).toHaveBeenCalledWith({
            transactionId: "hash-1",
            amount: 30000,
            plan: "plus",
        });
    });

    it("조회가 실패해도 예외를 밖으로 던지지 않는다", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        mockSummary.mockRejectedValue(new Error("network"));
        await expect(reportPurchase("res-1")).resolves.toBeUndefined();
    });
});
