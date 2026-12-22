import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    trackCheckoutStart,
    trackContact,
    trackReservationCta,
} from "@/lib/analytics";
import { CONSENT_STORAGE_KEY } from "@/lib/consent";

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
