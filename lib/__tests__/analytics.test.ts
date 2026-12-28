import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    trackCheckoutStart,
    trackContact,
    trackPurchaseOnce,
    trackReservationCta,
} from "@/lib/analytics";
import { CONSENT_STORAGE_KEY } from "@/lib/consent";
import { PLAN_INFO } from "@/lib/reservation";

// GA4·Meta Pixel 이벤트 기준 정렬 (#336) — 시점 통일·채널/위치 파라미터·동의 게이트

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
        (consent) => {
            const { gtag, fbq } = setup({ consent });
            trackCheckoutStart();
            trackContact("phone", "home_hero");
            trackReservationCta("header");
            expect(gtag).not.toHaveBeenCalled();
            expect(fbq).not.toHaveBeenCalled();
        },
    );
});

describe("결제 완료 purchase / Purchase (Task 6)", () => {
    const input = {
        transactionId: "hash-1",
        amount: 30000,
        plan: "basic" as const,
    };

    afterEach(() => vi.useRealTimers());

    it("실결제액·KRW·결제 건 ID·상품 코드만 1회씩 보낸다", async () => {
        const { gtag, fbq } = setup({ consent: "granted" });
        await trackPurchaseOnce(input);
        expect(gtag.mock.calls).toEqual([
            [
                "event",
                "purchase",
                {
                    transaction_id: "hash-1",
                    value: 30000,
                    currency: "KRW",
                    items: [
                        {
                            item_id: "basic",
                            item_name: PLAN_INFO.basic.label,
                            price: 30000,
                            quantity: 1,
                        },
                    ],
                },
            ],
        ]);
        expect(fbq.mock.calls).toEqual([
            [
                "track",
                "Purchase",
                {
                    value: 30000,
                    currency: "KRW",
                    content_name: PLAN_INFO.basic.label,
                    content_ids: ["basic"],
                    content_type: "product",
                },
                { eventID: "hash-1" },
            ],
        ]);
    });

    it("같은 결제 건은 다시 보내지 않고, 동시 호출도 1회다", async () => {
        const { gtag, fbq } = setup({ consent: "granted" });
        await Promise.all([trackPurchaseOnce(input), trackPurchaseOnce(input)]);
        await trackPurchaseOnce(input);
        expect(gtag).toHaveBeenCalledTimes(1);
        expect(fbq).toHaveBeenCalledTimes(1);
    });

    it.each([["denied" as const], [null]])(
        "동의가 %s 이면 보내지도 기록하지도 않는다",
        async (consent) => {
            const { store, gtag, fbq } = setup({ consent });
            const before = store.size;
            await trackPurchaseOnce(input);
            expect(gtag).not.toHaveBeenCalled();
            expect(fbq).not.toHaveBeenCalled();
            expect(store.size).toBe(before);
        },
    );

    it("스크립트가 늦게 올라오면 올라온 도구부터 보낸다", async () => {
        vi.useFakeTimers();
        setup({ consent: "granted", tools: false });
        const gtag = vi.fn();
        const fbq = vi.fn();
        const pending = trackPurchaseOnce(input);

        await vi.advanceTimersByTimeAsync(1000);
        window.gtag = gtag;
        await vi.advanceTimersByTimeAsync(1000);
        expect(gtag).toHaveBeenCalledTimes(1);
        expect(fbq).not.toHaveBeenCalled();

        window.fbq = fbq;
        await vi.advanceTimersByTimeAsync(1000);
        await pending;
        expect(gtag).toHaveBeenCalledTimes(1);
        expect(fbq).toHaveBeenCalledTimes(1);
    });

    it("시간 안에 로드되지 않으면 보내지도 기록하지도 않는다", async () => {
        vi.useFakeTimers();
        const { store } = setup({ consent: "granted", tools: false });
        const pending = trackPurchaseOnce(input);
        await vi.advanceTimersByTimeAsync(10_000);
        await pending;
        expect([...store.keys()]).toEqual([CONSENT_STORAGE_KEY]);

        // 타임아웃 뒤에 올라온 스크립트로는 보내지 않는다
        const gtag = vi.fn();
        window.gtag = gtag;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(gtag).not.toHaveBeenCalled();
    });

    it("기다리는 사이 동의가 철회되면 보내지 않는다", async () => {
        vi.useFakeTimers();
        const { store } = setup({ consent: "granted", tools: false });
        const gtag = vi.fn();
        const pending = trackPurchaseOnce(input);
        store.set(CONSENT_STORAGE_KEY, "denied");
        window.gtag = gtag;
        await vi.advanceTimersByTimeAsync(1000);
        await pending;
        expect(gtag).not.toHaveBeenCalled();
    });
});
