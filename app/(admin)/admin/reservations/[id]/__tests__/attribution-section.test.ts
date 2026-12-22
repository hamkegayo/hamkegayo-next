import { describe, expect, it } from "vitest";

import { attributionRows } from "../attribution-section";

describe("관리자 예약 상세 — 최초 유입 경로 행 (#336)", () => {
    it("유입 정보가 없으면 null (기록 없음 안내)", () => {
        expect(attributionRows({})).toBeNull();
        expect(
            attributionRows({ first_touch_utm_source: null, other: "x" }),
        ).toBeNull();
    });

    it("있는 값만 채우고 나머지는 null 로 둔다", () => {
        const rows = attributionRows({
            first_touch_utm_source: "meta",
            first_touch_utm_campaign: "winter",
            first_touch_landing_path: "/service",
            first_touch_seen_at: "2026-12-20T01:02:03.000Z",
        });
        const byLabel = Object.fromEntries(rows ?? []);
        expect(byLabel.utm_source).toBe("meta");
        expect(byLabel.utm_campaign).toBe("winter");
        expect(byLabel.utm_medium).toBeNull();
        expect(byLabel["최초 랜딩 경로"]).toBe("/service");
        expect(byLabel["최초 방문 시각"]).toBeTruthy();
    });
});
