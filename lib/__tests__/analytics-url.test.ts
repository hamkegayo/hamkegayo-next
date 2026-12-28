import { describe, expect, it } from "vitest";

import {
    hasInternalUrl,
    sanitizePageUrl,
    sanitizePath,
    sanitizeUrl,
} from "@/lib/analytics-url";

// 분석 도구로 나가는 URL 에서 내부 식별자 제거 (#349)

const ORIGIN = "https://hamkegayo.kr";

describe("sanitizePageUrl", () => {
    it("결제 복귀 경로에서 rid 를 뺀다", () => {
        expect(
            sanitizePageUrl(ORIGIN, "/reservation?pay=done&rid=test-uuid"),
        ).toEqual({
            page_path: "/reservation?pay=done",
            page_location: `${ORIGIN}/reservation?pay=done`,
        });
    });

    it("utm_* · fbclid · gclid 는 남기고 rid 만 뺀다", () => {
        expect(
            sanitizePath(
                "/service?utm_source=meta&utm_medium=cpc&utm_campaign=a&utm_content=b&utm_term=c&fbclid=abc&gclid=def&rid=test-uuid",
            ),
        ).toBe(
            "/service?utm_source=meta&utm_medium=cpc&utm_campaign=a&utm_content=b&utm_term=c&fbclid=abc&gclid=def",
        );
    });

    it("남는 쿼리가 없으면 ? 도 없앤다", () => {
        expect(sanitizePath("/pay/result?code=R-1#x")).toBe("/pay/result");
    });

    it("지울 것이 없으면 원문 인코딩을 유지한다", () => {
        const path = "/faq?a=%20b&next=%2Freservation";
        expect(sanitizePath(path)).toBe(path);
        expect(hasInternalUrl("/faq", path.slice(path.indexOf("?")))).toBe(
            false,
        );
    });

    it("next 안의 내부 식별자도 뺀다", () => {
        const search = `?next=${encodeURIComponent("/reservation?pay=resume&rid=test-uuid")}&utm_source=meta`;
        expect(hasInternalUrl("/login", search)).toBe(true);
        expect(sanitizePath(`/login${search}`)).not.toContain("test-uuid");
        expect(sanitizePath(`/login${search}`)).toContain("utm_source=meta");
    });

    it("우리 서비스 referrer 는 같은 기준으로 거른다", () => {
        const host = "hamkegayo.kr";
        expect(sanitizeUrl(`${ORIGIN}/reservation?rid=x&pay=done`, host)).toBe(
            `${ORIGIN}/reservation?pay=done`,
        );
        expect(sanitizeUrl(`${ORIGIN}/pay/secret-token`, host)).toBe(
            `${ORIGIN}/pay/[token]`,
        );
        expect(sanitizeUrl("", host)).toBe("");
    });

    it.each([
        "https://x.com/review/abc?q=1",
        "https://example.com/pay/abc?token=1",
        "android-app://com.google.android.gm/",
    ])("외부 referrer 는 그대로 둔다: %s", (url) => {
        expect(sanitizeUrl(url, "hamkegayo.kr")).toBe(url);
    });

    it.each([
        ["/pay/secret-token", "/pay/[token]"],
        ["/mypage/reservations/uuid-1", "/mypage/reservations/[id]"],
        ["/partner/management/uuid-1", "/partner/management/[id]"],
        ["/partner/reports/uuid-1", "/partner/reports/[id]"],
        ["/partner/requests/uuid-1", "/partner/requests/[id]"],
        ["/admin/reservations/uuid-1", "/admin/reservations/[id]"],
    ])("경로의 식별자를 가린다: %s", (path, masked) => {
        expect(sanitizePath(`${path}?utm_source=meta`)).toBe(
            `${masked}?utm_source=meta`,
        );
        expect(hasInternalUrl(path, "")).toBe(true);
    });

    it.each([
        "/pay/result",
        "/review",
        "/review/uuid-1",
        "/review/write",
        "/review/publication-consent",
        "/mypage/reservations",
        "/admin/reservations",
    ])("정적 경로는 그대로 둔다: %s", (path) => {
        expect(sanitizePath(path)).toBe(path);
        expect(hasInternalUrl(path, "")).toBe(false);
    });

    it("code 는 /pay/result · /auth/callback 에서만 지운다", () => {
        expect(sanitizePath("/pay/result?status=done&code=R-1")).toBe(
            "/pay/result?status=done",
        );
        expect(sanitizePath("/auth/callback?code=oauth")).toBe(
            "/auth/callback",
        );
        const failed = "/reservation?pay=fail&code=BAD_REQUEST";
        expect(sanitizePath(failed)).toBe(failed);
        expect(hasInternalUrl("/reservation", "?pay=fail&code=X")).toBe(false);
    });
});
