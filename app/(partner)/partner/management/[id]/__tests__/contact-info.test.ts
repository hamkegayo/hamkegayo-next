import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 파트너 상세 연락 정보 (#335) — 처리방침 제5조 ② [단계 2]·③, 제9조 ② ④.
 *  확정 후 상세에서만 이용자 연락처·예약자 이름/연락처·출발지 상세주소를 보여준다.
 *  매칭 전(단계 1) 경로에는 이 컬럼이 없다.
 */

const selectSpy = vi.fn();
const rows: unknown[] = [];

function chain(result: () => unknown) {
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "in", "order", "returns"]) q[m] = () => q;
    q.maybeSingle = () => Promise.resolve({ data: result(), error: null });
    q.then = (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(res);
    return q;
}

vi.mock("@/utils/supabase/server", () => ({
    createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "P1" } } }) },
        from: () => ({
            select: (cols: string) => {
                selectSpy(cols);
                return chain(() => rows[0]);
            },
        }),
    }),
}));

import {
    getPartnerService,
    getPartnerServices,
} from "../../../../_lib/services.server";
import { RequestInfoModal } from "../request-info-modal";

const serviceRow = {
    id: "S1",
    status: "SCHEDULED",
    settlements: [],
    termination_kind: "NORMAL",
    reservations: {
        code: "R-1",
        plan: "basic",
        hospital_address: "서울 종로구 대학로 101",
        treatment: "정형외과",
        patient_name: "김이용",
        patient_birth: "1948-03-02",
        use_date: "2026-12-30",
        arrive_time: "09:00",
        reserve_time: "10:00",
        duration: "2시간",
        patient_phone: " 01011112222 ",
        guardian_name: "박보호",
        guardian_phone: "01033334444",
        depart_address: "서울 강남구 테헤란로 1 101동 202호",
    },
};

beforeEach(() => {
    selectSpy.mockClear();
    rows.length = 0;
    rows.push(serviceRow);
});

describe("services.server SELECT", () => {
    it("확정 후 상세 조회에 연락처 네 컬럼을 포함하고 결제 테이블·카드·PG 거래는 조회하지 않는다", async () => {
        await getPartnerService("S1");
        const cols = selectSpy.mock.calls[0][0] as string;
        for (const c of [
            "patient_phone",
            "guardian_name",
            "guardian_phone",
            "depart_address",
        ]) {
            expect(cols).toContain(c);
        }
        // 제5조 ⑤ — 결제정보(결제수단·카드·PG 거래)는 파트너에게 제공하지 않는다
        expect(cols).not.toMatch(/payments|card|order_id|transaction/i);
    });

    it("상세는 연락 정보를 채우고 목록은 비워 둔다", async () => {
        const detail = await getPartnerService("S1");
        expect(detail?.contact).toEqual({
            patientPhone: "01011112222",
            guardianName: "박보호",
            guardianPhone: "01033334444",
            departAddress: "서울 강남구 테헤란로 1 101동 202호",
        });
        const list = await getPartnerServices();
        expect(list[0].contact).toEqual({
            patientPhone: null,
            guardianName: null,
            guardianPhone: null,
            departAddress: null,
        });
    });
});

describe("단계 1(매칭 전) 경로에는 연락 정보가 없다", () => {
    const src = readFileSync(
        resolve(process.cwd(), "app/(partner)/_lib/requests.server.ts"),
        "utf8",
    );
    it("매칭 전 요청 조회는 RPC 만 쓰고 연락처 컬럼을 참조하지 않는다", () => {
        expect(src).toContain("partner_list_open_reservations");
        for (const c of [
            "patient_phone",
            "guardian_phone",
            "guardian_name",
            "depart_address",
        ]) {
            expect(src).not.toContain(c);
        }
    });
});

describe("RequestInfoModal 연락처 표시", () => {
    it("이용자·예약자 번호는 해당 번호의 tel: 링크이고 출발지 상세를 보여준다", async () => {
        const service = await getPartnerService("S1");
        const markup = renderToStaticMarkup(
            createElement(RequestInfoModal, {
                open: true,
                onClose: () => {},
                service: service!,
            }),
        );
        expect(markup).toContain('href="tel:01011112222"');
        expect(markup).toContain('href="tel:01033334444"');
        expect(markup).toContain("010-1111-2222");
        expect(markup).toContain("박보호");
        expect(markup).toContain("서울 강남구 테헤란로 1 101동 202호");
    });

    it("값이 없으면 링크 없이 '정보 없음'", async () => {
        rows[0] = {
            ...serviceRow,
            reservations: {
                ...serviceRow.reservations,
                patient_phone: null,
                guardian_phone: "",
                guardian_name: null,
                depart_address: null,
            },
        };
        const service = await getPartnerService("S1");
        const markup = renderToStaticMarkup(
            createElement(RequestInfoModal, {
                open: true,
                onClose: () => {},
                service: service!,
            }),
        );
        expect(markup).not.toContain('href="tel:');
        expect(markup).toContain("정보 없음");
    });
});
