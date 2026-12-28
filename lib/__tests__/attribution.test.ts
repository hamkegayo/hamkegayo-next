import { afterEach, describe, expect, it, vi } from "vitest";

import {
    ATTRIBUTION_WINDOW_MS,
    CLOCK_SKEW_TOLERANCE_MS,
    captureFirstTouch,
    clearFirstTouch,
    parseFirstTouch,
    readFirstTouchForReservation,
    sanitizeFirstTouch,
} from "@/lib/attribution";
import {
    ATTRIBUTION_STORAGE_KEY,
    CONSENT_STORAGE_KEY,
    writeConsent,
} from "@/lib/consent";

// 최초 유입 경로 first-touch (#336) — 개인정보처리방침 제2조·제8조 ②: 동의한 방문자만 저장·전송

function setup(consent: "granted" | "denied" | null) {
    const store = new Map<string, string>();
    if (consent) store.set(CONSENT_STORAGE_KEY, consent);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal("window", {});
    return store;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

const NOW = new Date("2026-12-22T00:00:00.000Z");
const SEARCH =
    "utm_source=meta&utm_medium=cpc&utm_campaign=winter&utm_content=a1&utm_term=%EB%B3%91%EC%9B%90%EB%8F%99%ED%96%89&fbclid=IwAR_abc-123&gclid=Cj0KCQ.x_y-z";

describe("parseFirstTouch", () => {
    it("UTM·fbclid·gclid·랜딩 경로·시각을 읽는다", () => {
        expect(parseFirstTouch("/service", SEARCH, NOW)).toEqual({
            utm_source: "meta",
            utm_medium: "cpc",
            utm_campaign: "winter",
            utm_content: "a1",
            utm_term: "병원동행",
            fbclid: "IwAR_abc-123",
            gclid: "Cj0KCQ.x_y-z",
            landing_path: "/service",
            first_seen_at: NOW.toISOString(),
        });
    });

    it("캠페인 신호가 없으면 저장 대상이 아니다", () => {
        expect(parseFirstTouch("/service", "", NOW)).toBeNull();
        expect(parseFirstTouch("/service", "page=2&q=a", NOW)).toBeNull();
    });

    it("토큰·계정·운영 경로는 랜딩으로 저장하지 않는다", () => {
        for (const path of [
            "/pay/abc",
            "/auth/callback",
            "/mypage",
            "/admin/x",
            "/api/x",
        ]) {
            expect(parseFirstTouch(path, "utm_source=x", NOW)).toBeNull();
        }
    });

    it("긴 값은 자르고, 형식에 맞지 않는 클릭 ID 는 버린다", () => {
        const t = parseFirstTouch(
            "/",
            `utm_source=${"a".repeat(500)}&fbclid=${encodeURIComponent("bad value<script>")}&gclid=ok-1`,
            NOW,
        );
        expect(t?.utm_source).toHaveLength(100);
        expect(t?.fbclid).toBeNull();
        expect(t?.gclid).toBe("ok-1");
    });
});

describe("sanitizeFirstTouch — 서버·저장소에서 오는 값을 믿지 않는다", () => {
    it("객체가 아니거나 신호가 없으면 null", () => {
        expect(sanitizeFirstTouch(null)).toBeNull();
        expect(sanitizeFirstTouch("x")).toBeNull();
        expect(sanitizeFirstTouch({ landing_path: "/" })).toBeNull();
    });
    it("제어 문자를 지우고, 잘못된 경로·시각은 null 로 만든다", () => {
        const t = sanitizeFirstTouch({
            utm_source: "me\u0000ta\n",
            landing_path: "https://evil.example/x",
            first_seen_at: "not-a-date",
        });
        expect(t).toMatchObject({
            utm_source: "meta",
            landing_path: null,
            first_seen_at: null,
        });
    });
    it("C1 제어 문자도 지운다 (DB [[:cntrl:]] 제약과 같은 기준)", () => {
        const t = sanitizeFirstTouch({ utm_source: "me\u0085t\u009fa\u007f" });
        expect(t?.utm_source).toBe("meta");
    });
    it("코드 포인트 단위로 자른다 - 100번째 위치의 서로게이트 쌍을 끊지 않는다", () => {
        const emoji = "\u{1F600}"; // UTF-16 2단위
        const edge = sanitizeFirstTouch({
            utm_source: `${"a".repeat(99)}${emoji}${"b".repeat(5)}`,
        })?.utm_source as string;
        expect(Array.from(edge)).toHaveLength(100);
        expect(edge.endsWith(emoji)).toBe(true);
        // 짝 없는 서로게이트가 남지 않는다 (DB char_length 와 길이가 같다)
        expect(edge).toBe(edge.toWellFormed());

        const over = sanitizeFirstTouch({
            utm_source: `${"a".repeat(100)}${emoji}`,
        })?.utm_source as string;
        expect(over).toBe("a".repeat(100));
    });
    it("최초 방문 시각이 범위 밖이면 통째로 버린다", () => {
        const at = (offset: number) =>
            sanitizeFirstTouch(
                {
                    utm_source: "meta",
                    first_seen_at: new Date(
                        NOW.getTime() + offset,
                    ).toISOString(),
                },
                NOW,
            );
        expect(at(CLOCK_SKEW_TOLERANCE_MS)).not.toBeNull();
        expect(at(CLOCK_SKEW_TOLERANCE_MS + 1)).toBeNull();
        expect(at(-ATTRIBUTION_WINDOW_MS + 1)).not.toBeNull();
        expect(at(-ATTRIBUTION_WINDOW_MS)).toBeNull();
    });
    it("문자열이 아닌 값은 버린다", () => {
        expect(
            sanitizeFirstTouch({ utm_source: 1, utm_medium: {}, gclid: "ok" }),
        ).toMatchObject({ utm_source: null, utm_medium: null, gclid: "ok" });
    });
});

describe("captureFirstTouch — 동의 게이트·first-touch", () => {
    it("동의한 방문자만 저장한다", () => {
        const store = setup("granted");
        expect(captureFirstTouch("/service", SEARCH, NOW)).toBe(true);
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(true);
    });

    it.each([["denied" as const], [null]])(
        "동의가 %s 이면 저장하지 않는다",
        (consent) => {
            const store = setup(consent);
            expect(captureFirstTouch("/service", SEARCH, NOW)).toBe(false);
            expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
        },
    );

    it("다른 페이지를 거쳐도 최초 유입이 유지된다 (뒤의 캠페인 방문이 덮어쓰지 않는다)", () => {
        setup("granted");
        captureFirstTouch("/service", "utm_source=meta", NOW);
        const later = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
        expect(captureFirstTouch("/faq", "utm_source=google", later)).toBe(
            false,
        );
        // 신호 없는 방문도 저장하지 않는다
        expect(captureFirstTouch("/reservation", "", later)).toBe(false);
        expect(readFirstTouchForReservation(later)).toMatchObject({
            utm_source: "meta",
            landing_path: "/service",
        });
    });

    it("90일이 지나면 새 캠페인 방문이 다시 최초 유입이 되고, 지난 값은 보내지 않는다", () => {
        setup("granted");
        captureFirstTouch("/service", "utm_source=meta", NOW);
        const later = new Date(NOW.getTime() + ATTRIBUTION_WINDOW_MS + 1000);
        expect(readFirstTouchForReservation(later)).toBeNull();
        expect(captureFirstTouch("/faq", "utm_source=google", later)).toBe(
            true,
        );
        expect(readFirstTouchForReservation(later)).toMatchObject({
            utm_source: "google",
        });
    });
});

describe("90일 보관 한도", () => {
    it("지난 저장분은 캠페인 신호가 없는 방문에서도 지운다", () => {
        const store = setup("granted");
        captureFirstTouch("/service", "utm_source=meta", NOW);
        const later = new Date(NOW.getTime() + ATTRIBUTION_WINDOW_MS);
        expect(captureFirstTouch("/faq", "", later)).toBe(false);
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
    });
});

describe("readFirstTouchForReservation — 예약 생성에 실을 값", () => {
    it("동의를 철회하면 저장분이 지워지고 아무것도 보내지 않는다", () => {
        const store = setup("granted");
        captureFirstTouch("/service", SEARCH, NOW);
        expect(readFirstTouchForReservation(NOW)).not.toBeNull();

        writeConsent("denied");
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
        expect(readFirstTouchForReservation(NOW)).toBeNull();
    });

    it("동의 값이 없어지면(저장분이 남아 있어도) 보내지 않는다", () => {
        const store = setup("granted");
        captureFirstTouch("/service", SEARCH, NOW);
        store.set(CONSENT_STORAGE_KEY, "denied");
        expect(readFirstTouchForReservation(NOW)).toBeNull();
    });

    it("손상된 저장값은 버린다", () => {
        const store = setup("granted");
        store.set(ATTRIBUTION_STORAGE_KEY, "{not json");
        expect(readFirstTouchForReservation(NOW)).toBeNull();
        store.set(
            ATTRIBUTION_STORAGE_KEY,
            JSON.stringify({ landing_path: "/" }),
        );
        expect(readFirstTouchForReservation(NOW)).toBeNull();
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
    });

    it("clearFirstTouch 가 저장분을 지운다", () => {
        const store = setup("granted");
        captureFirstTouch("/service", SEARCH, NOW);
        clearFirstTouch();
        expect(store.has(ATTRIBUTION_STORAGE_KEY)).toBe(false);
    });
});
