import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 서버 액션·라우터는 렌더 검증과 무관하다
vi.mock("../../_actions/direct", () => ({
    acknowledgeIntakeAction: vi.fn(),
    assignPartnerAction: vi.fn(),
    failMatchingAction: vi.fn(),
    markRefundPgCancelledAction: vi.fn(),
    recordFailureNoticeAction: vi.fn(),
    resendIntakeEmailAction: vi.fn(),
    retryRefundAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { COMPANY } from "@/lib/legal/company";
import type { DirectDetail } from "../../_lib/direct-reservations.server";
import { RESERVATION_FIXTURE } from "../../_lib/__tests__/reservation-fixture";
import { DirectDetailView } from "../direct-detail-view";

const detail = {
    reservation: {
        ...RESERVATION_FIXTURE,
        paid_at: "2026-12-21T00:00:00Z",
        confirmed_partner_id: null,
        match_failed_at: null,
        failure_notice_at: null,
        failure_notice_method: null,
        failure_notice_memo: null,
        partner_accepted_at: null,
        partner_accepted_channel: null,
        partner_accepted_memo: null,
        customer_notice_at: null,
        customer_notice_memo: null,
        status: "MATCHING",
    },
    intake: null,
    refund: null,
    payment: null,
    service: null,
    events: [],
    elapsedMinutes: 10,
} as unknown as DirectDetail;

const markup = renderToStaticMarkup(
    createElement(DirectDetailView, { detail, partners: [] }),
);

describe("관리자 예약 상세 — 고객 입력 정보 (#335)", () => {
    it("예약 내용이 이용자 / 예약자 / 일정·장소 / 이동·종료 / 인계 / 요청·주의 / 동의 상태로 나뉜다", () => {
        for (const t of [
            "예약 내용 · 이용자",
            "예약 내용 · 예약자(보호자)",
            "예약 내용 · 일정·장소",
            "예약 내용 · 이동·종료",
            "예약 내용 · 인계",
            "예약 내용 · 요청·주의",
            "예약 내용 · 동의 상태",
        ]) {
            expect(markup).toContain(t);
        }
    });

    it("이용자·예약자 이름과 생년월일, 출발지·병원 주소가 보인다", () => {
        for (const v of [
            "김이용",
            "박보호",
            "1948-03-02",
            "서울 강남구 테헤란로 1 101동 202호",
            "서울 종로구 대학로 101",
            "최인계 (배우자)",
            "휠체어 대여 부탁",
        ]) {
            expect(markup).toContain(v);
        }
    });

    it("서비스 유형은 코드가 아니라 라벨이다", () => {
        expect(markup).toContain("플러스 서비스");
        expect(markup).not.toContain(">plus<");
    });

    it("이용자·예약자·인계자 연락처는 해당 번호의 tel: 링크다", () => {
        for (const n of [
            "01011112222",
            "01033334444",
            "01055556666",
            "0212345678",
        ]) {
            expect(markup).toContain(`href="tel:${n}"`);
        }
        expect(markup).toContain("010-1111-2222");
        expect(markup).toContain("010-3333-4444");
    });

    it("고객 전화번호 링크가 고객센터 번호로 연결되지 않는다", () => {
        expect(markup).not.toContain(COMPANY.tel);
    });
});
