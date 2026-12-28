import { describe, expect, it } from "vitest";

import {
    hasInternalQuery,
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
        expect(hasInternalQuery(path.slice(path.indexOf("?")))).toBe(false);
    });

    it("next 안의 내부 식별자도 뺀다", () => {
        const search = `?next=${encodeURIComponent("/reservation?pay=resume&rid=test-uuid")}&utm_source=meta`;
        expect(hasInternalQuery(search)).toBe(true);
        expect(sanitizePath(`/login${search}`)).not.toContain("test-uuid");
        expect(sanitizePath(`/login${search}`)).toContain("utm_source=meta");
    });

    it("referrer 도 같은 기준으로 거른다", () => {
        expect(sanitizeUrl(`${ORIGIN}/reservation?rid=x&pay=done`)).toBe(
            `${ORIGIN}/reservation?pay=done`,
        );
        expect(sanitizeUrl("")).toBe("");
    });
});
