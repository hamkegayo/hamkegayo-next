import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PageViewTracker } from "@/components/analytics/page-view-tracker";
import { initGa, metaPixelSnippet, trackPageView } from "@/lib/analytics";
import { CONSENT_STORAGE_KEY } from "@/lib/consent";

// 페이지뷰 전송 — 내부 식별자 제거와 중복 방지 (#349)

const nav = vi.hoisted(() => ({ pathname: "/", search: "" }));
const ref = vi.hoisted(() => ({ current: true }));

// DOM 없이 컴포넌트의 effect 를 바로 실행한다
vi.mock("react", () => ({
    useEffect: (effect: () => void) => effect(),
    useRef: () => ref,
}));
vi.mock("next/navigation", () => ({
    usePathname: () => nav.pathname,
    useSearchParams: () => new URLSearchParams(nav.search),
}));

const ORIGIN = "https://hamkegayo.kr";

type Win = {
    location: { origin: string; pathname: string; search: string };
    gtag?: (...args: unknown[]) => void;
    fbq?: ReturnType<typeof vi.fn>;
    dataLayer?: ArrayLike<unknown>[];
};

let win: Win;

function visit(pathname: string, search = "") {
    Object.assign(nav, { pathname, search });
    Object.assign(win.location, { pathname, search });
}

/** dataLayer 에 쌓인 명령 */
const commands = () => (win.dataLayer ?? []).map((a) => Array.from(a));
const pageViews = () => commands().filter((c) => c[1] === "page_view");
const pixelViews = () => win.fbq!.mock.calls.filter((c) => c[1] === "PageView");

beforeEach(() => {
    win = {
        location: { origin: ORIGIN, pathname: "/", search: "" },
        fbq: vi.fn(),
    };
    ref.current = true;
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { title: "함께가요", referrer: "" });
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === CONSENT_STORAGE_KEY ? "granted" : null),
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("최초 로드 (initGa)", () => {
    it("자동 page_view 를 끄고 정제한 URL 로 1회만 보낸다", () => {
        visit("/reservation", "?pay=done&rid=test-uuid");
        initGa("G-TEST");
        initGa("G-TEST");

        expect(commands()).toContainEqual([
            "config",
            "G-TEST",
            { send_page_view: false },
        ]);
        expect(pageViews()).toEqual([
            [
                "event",
                "page_view",
                {
                    page_path: "/reservation?pay=done",
                    page_location: `${ORIGIN}/reservation?pay=done`,
                    page_title: "함께가요",
                },
            ],
        ]);
        expect(JSON.stringify(commands())).not.toContain("test-uuid");
    });
});

describe("PageViewTracker", () => {
    it("첫 렌더는 건너뛰고, 내부 식별자 없이 보낸다", () => {
        visit("/service");
        initGa("G-TEST");
        PageViewTracker();
        expect(pageViews()).toHaveLength(1);
        expect(pixelViews()).toHaveLength(0);

        visit("/reservation", "?utm_source=meta&rid=test-uuid");
        PageViewTracker();
        expect(pageViews()).toHaveLength(2);
        expect(pageViews()[1][2]).toMatchObject({
            page_path: "/reservation?utm_source=meta",
            page_location: `${ORIGIN}/reservation?utm_source=meta`,
        });
        expect(JSON.stringify(commands())).not.toContain("test-uuid");
        // Pixel 은 주소를 덮어쓸 수 없어 이 주소에서는 보내지 않는다
        expect(pixelViews()).toHaveLength(0);

        visit("/reservation");
        PageViewTracker();
        expect(pixelViews()).toHaveLength(1);
    });

    it("경로의 결제 토큰은 가려 보내고 Pixel 은 보내지 않는다", () => {
        visit("/pay/secret-token");
        initGa("G-TEST");
        trackPageView("/pay/secret-token");

        expect(pageViews()).toHaveLength(2);
        expect(JSON.stringify(commands())).not.toContain("secret-token");
        expect(pageViews()[0][2]).toMatchObject({ page_path: "/pay/[token]" });
        expect(pixelViews()).toHaveLength(0);
    });

    it("결제 실패 사유 코드가 있어도 Pixel 은 전송한다", () => {
        visit("/reservation", "?pay=fail&code=BAD_REQUEST");
        trackPageView("/reservation?pay=fail&code=BAD_REQUEST");
        expect(pixelViews()).toHaveLength(1);
    });

    it("trackPageView 는 GA4 · Pixel 을 1회씩 보낸다", () => {
        visit("/faq");
        win.gtag = vi.fn();
        trackPageView("/faq");
        expect(win.gtag).toHaveBeenCalledWith(
            "event",
            "page_view",
            expect.objectContaining({ page_location: `${ORIGIN}/faq` }),
        );
        expect(pixelViews()).toHaveLength(1);
    });
});

describe("Pixel 스니펫", () => {
    it("init 전에 자동 수집(autoConfig)을 끈다", () => {
        const snippet = metaPixelSnippet("1", true);
        const off = snippet.indexOf("fbq('set','autoConfig',false,'1')");
        expect(off).toBeGreaterThan(-1);
        expect(off).toBeLessThan(snippet.indexOf("fbq('init','1')"));
    });

    it("자동 history 전송을 끄고, 미뤄진 로드면 PageView 를 넣지 않는다", () => {
        expect(metaPixelSnippet("1", true)).toContain("disablePushState=true");
        // 없으면 두 번째부터의 수동 PageView 가 버려진다
        expect(metaPixelSnippet("1", true)).toContain(
            "allowDuplicatePageViews=true",
        );
        expect(metaPixelSnippet("1", true)).toContain("'PageView'");
        expect(metaPixelSnippet("1", false)).not.toContain("'PageView'");
    });
});
