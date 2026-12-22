import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    trackCheckoutStart,
    trackContact,
    trackPurchaseOnce,
    trackReservationCta,
} from "@/lib/analytics";
import { CONSENT_STORAGE_KEY } from "@/lib/consent";

// GA4·Meta Pixel 이벤트 기준 정렬 (#336) — 시점 통일·채널/위치 파라미터·동의 게이트·Purchase 중복 방지

type Store = Map<string, string>;

function setup(options: {
    consent?: "granted" | "denied" | null;
    tools?: boolean;
}) {
    const store: Store = new Map();
    if (options.consent) store.set(CONSENT_STORAGE_KEY, options.consent);
    const gtag = vi.fn();
    const fbq = vi.fn();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal("window", options.tools === false ? {} : { gtag, fbq });
    return { store, gtag, fbq };
}

beforeEach(() => {
    // pixel() 은 개발 환경에서 콘솔 로그를 남긴다
    vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("예약 시작 시점 통일 (Task 1)", () => {
    it("begin_checkout 과 InitiateCheckout 이 같은 호출에서 1회씩 나간다", () => {
        const { gtag, fbq } = setup({ consent: "granted" });
        trackCheckoutStart();
        expect(gtag).toHaveBeenCalledTimes(1);
        expect(gtag).toHaveBeenCalledWith("event", "begin_checkout", {});
        expect(fbq).toHaveBeenCalledTimes(1);
        expect(fbq).toHaveBeenCalledWith(
            "track",
            "InitiateCheckout",
            { num_items: 1 },
            expect.objectContaining({ eventID: expect.any(String) }),
        );
    });
});

describe("문의 채널·위치 구분 (Task 2)", () => {
    it.each([
        ["phone", "home_hero"],
        ["kakao", "phone_modal"],
        ["email", "footer"],
    ] as const)(
        "%s · %s 를 GA4 와 Pixel 에 같은 값으로 보낸다",
        (method, location) => {
            const { gtag, fbq } = setup({ consent: "granted" });
            trackContact(method, location);
            // 이벤트 이름(contact · Contact)은 유지한다
            expect(gtag).toHaveBeenCalledWith("event", "contact", {
                method,
                location,
            });
            expect(fbq).toHaveBeenCalledWith(
                "track",
                "Contact",
                { method, location },
                expect.anything(),
            );
        },
    );
});

describe("예약하기 CTA (Task 4)", () => {
    it("reservation_cta_click 에 location 만 실어 보낸다", () => {
        const { gtag } = setup({ consent: "granted" });
        trackReservationCta("header");
        expect(gtag).toHaveBeenCalledWith("event", "reservation_cta_click", {
            location: "header",
        });
    });
});

describe("동의 게이트", () => {
    it.each([["denied" as const], [null]])(
        "동의가 %s 이면 어떤 이벤트도 보내지 않는다",
        async (consent) => {
            const { gtag, fbq } = setup({ consent });
            trackCheckoutStart();
            trackContact("phone", "home_hero");
            trackReservationCta("header");
            const sent = await trackPurchaseOnce({
                paymentId: "pay-1",
                amount: 50000,
                plan: "basic",
            });
            expect(sent).toBe(false);
            expect(gtag).not.toHaveBeenCalled();
            expect(fbq).not.toHaveBeenCalled();
        },
    );
});

describe("결제 승인 후 Purchase (Task 6)", () => {
    it("실제 결제 금액으로 GA4 purchase · Pixel Purchase 를 1회 보낸다", async () => {
        const { gtag, fbq } = setup({ consent: "granted" });
        const sent = await trackPurchaseOnce({
            paymentId: "pay-1",
            amount: 45000,
            plan: "plus",
        });
        expect(sent).toBe(true);
        expect(gtag).toHaveBeenCalledTimes(1);
        const [, name, params] = gtag.mock.calls[0];
        expect(name).toBe("purchase");
        expect(params).toMatchObject({
            transaction_id: "pay-1",
            value: 45000,
            currency: "KRW",
        });
        expect(fbq).toHaveBeenCalledTimes(1);
        expect(fbq).toHaveBeenCalledWith(
            "track",
            "Purchase",
            expect.objectContaining({ value: 45000, currency: "KRW" }),
            expect.anything(),
        );
    });

    it("같은 결제 건은 새로고침·재방문으로 다시 불려도 보내지 않는다", async () => {
        const { gtag, fbq } = setup({ consent: "granted" });
        const input = { paymentId: "pay-1", amount: 45000 };
        expect(await trackPurchaseOnce(input)).toBe(true);
        expect(await trackPurchaseOnce(input)).toBe(false);
        expect(gtag).toHaveBeenCalledTimes(1);
        expect(fbq).toHaveBeenCalledTimes(1);
        // 다른 결제 건은 별개다
        expect(
            await trackPurchaseOnce({ paymentId: "pay-2", amount: 1000 }),
        ).toBe(true);
    });

    it("동시에 두 번 불려도(StrictMode 등) 1회만 보낸다", async () => {
        const { gtag } = setup({ consent: "granted" });
        const input = { paymentId: "pay-1", amount: 45000 };
        const results = await Promise.all([
            trackPurchaseOnce(input),
            trackPurchaseOnce(input),
        ]);
        expect(results.filter(Boolean)).toHaveLength(1);
        expect(gtag).toHaveBeenCalledTimes(1);
    });

    it("스크립트가 없는 환경(운영 호스트 밖)에서는 보내지 않고 전송 기록도 남기지 않는다", async () => {
        vi.useFakeTimers();
        const { store } = setup({ consent: "granted", tools: false });
        const pending = trackPurchaseOnce({ paymentId: "pay-1", amount: 1000 });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(await pending).toBe(false);
        expect(
            [...store.keys()].some((k) => k.includes("purchase-tracked")),
        ).toBe(false);
    });

    it("늦게 로드된 gtag·fbq 를 기다렸다가 보낸다", async () => {
        vi.useFakeTimers();
        const gtag = vi.fn();
        const { store } = setup({ consent: "granted", tools: false });
        void store;
        const pending = trackPurchaseOnce({ paymentId: "pay-1", amount: 1000 });
        await vi.advanceTimersByTimeAsync(500);
        (globalThis as unknown as { window: { gtag?: unknown } }).window.gtag =
            gtag;
        await vi.advanceTimersByTimeAsync(500);
        expect(await pending).toBe(true);
        expect(gtag).toHaveBeenCalledTimes(1);
    });

    it("유효하지 않은 금액·결제 건은 보내지 않는다", async () => {
        const { gtag } = setup({ consent: "granted" });
        expect(await trackPurchaseOnce({ paymentId: "", amount: 1000 })).toBe(
            false,
        );
        expect(
            await trackPurchaseOnce({ paymentId: "pay-1", amount: Number.NaN }),
        ).toBe(false);
        expect(gtag).not.toHaveBeenCalled();
    });
});
