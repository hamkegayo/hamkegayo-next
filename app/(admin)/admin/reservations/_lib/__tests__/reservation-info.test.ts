import { describe, expect, it } from "vitest";

import {
    buildReservationInfoSections,
    consentStatusLabel,
    planLabel,
    proxyLabel,
} from "../reservation-info";
import { RESERVATION_FIXTURE } from "./reservation-fixture";

function rows(r: Record<string, unknown>) {
    const map = new Map<string, Map<string, string>>();
    for (const s of buildReservationInfoSections(r)) {
        map.set(s.title, new Map(s.rows.map((x) => [x.label, x.value])));
    }
    return map;
}

describe("buildReservationInfoSections (#335)", () => {
    it("이슈가 요구한 일곱 섹션을 순서대로 만든다", () => {
        expect(
            buildReservationInfoSections(RESERVATION_FIXTURE).map(
                (s) => s.title,
            ),
        ).toEqual([
            "이용자",
            "예약자(보호자)",
            "일정·장소",
            "이동·종료",
            "인계",
            "요청·주의",
            "동의 상태",
        ]);
    });

    it("이용자·예약자 이름·성별·생년월일·연락처를 보여준다", () => {
        const m = rows(RESERVATION_FIXTURE);
        const user = m.get("이용자")!;
        expect(user.get("이름")).toBe("김이용");
        expect(user.get("성별")).toBe("여성");
        expect(user.get("생년월일")).toBe("1948-03-02");
        expect(user.get("연락처")).toBe("010-1111-2222");
        expect(user.get("거동 상태")).toBe("보행 보조 필요");
        const guardian = m.get("예약자(보호자)")!;
        expect(guardian.get("이름")).toBe("박보호");
        expect(guardian.get("연락처")).toBe("010-3333-4444");
        expect(guardian.get("이용자와의 관계")).toBe("자녀");
    });

    it("연락처 행은 숫자만 남긴 phone 과 누구의 번호인지(who)를 가진다", () => {
        const phones = buildReservationInfoSections(RESERVATION_FIXTURE)
            .flatMap((s) => s.rows)
            .filter((r) => r.phone);
        expect(phones.map((p) => [p.who, p.phone])).toEqual([
            ["이용자 연락처", "01011112222"],
            ["예약자 연락처", "01033334444"],
            ["인계자 연락처", "01055556666"],
            ["예비 인계자 연락처", "0212345678"],
        ]);
    });

    it("서비스 유형은 basic/plus 코드가 아니라 라벨이다", () => {
        const m = rows(RESERVATION_FIXTURE);
        const v = m.get("일정·장소")!.get("서비스 유형")!;
        expect(v).toBe(planLabel("plus"));
        expect(v).not.toBe("plus");
        expect(v).toContain("플러스");
        expect(planLabel("basic")).toContain("베이직");
    });

    it("일정·장소 — 출발지·병원 주소·이용시간·요청 서류", () => {
        const s = rows(RESERVATION_FIXTURE).get("일정·장소")!;
        expect(s.get("출발지 주소")).toBe("서울 강남구 테헤란로 1 101동 202호");
        expect(s.get("병원 주소")).toBe("서울 종로구 대학로 101");
        expect(s.get("이용시간")).toBe("3시간");
        expect(s.get("요청 서류")).toBe("처방전, 증명서");
        expect(s.get("이용일시")).toContain("09:00");
    });

    it("이동·종료·인계 — 코드는 매뉴얼 라벨로 바뀐다", () => {
        const m = rows(RESERVATION_FIXTURE);
        const t = m.get("이동·종료")!;
        expect(t.get("병원까지 이동수단")).toBe("택시");
        expect(t.get("귀가 수단")).toBe("대중교통 (버스·지하철)");
        expect(t.get("종료 방식")).toBe("성인 인계");
        expect(t.get("통보 대상")).toBe("이용자·보호자");
        expect(t.get("진료정보 보호자 전달")).toBe("전달 동의");
        const h = m.get("인계")!;
        expect(h.get("인계자")).toBe("최인계 (배우자)");
        expect(h.get("인계자 연락처")).toBe("010-5555-6666");
        expect(h.get("예비 인계자")).toBe("정예비 (친척)");
        // 지역번호는 그대로 둔다
        expect(h.get("예비 인계자 연락처")).toBe("0212345678");
    });

    it("대리 예약 여부와 본인 동의 상태를 보여준다", () => {
        const c = rows(RESERVATION_FIXTURE).get("동의 상태")!;
        expect(c.get("예약 방식")).toBe("대리 예약 (보호자 동의 체크)");
        expect(c.get("본인 동의 상태")).toContain("보호자 체크 완료");
        expect(c.get("매칭 전 건강정보 제공 동의")).toContain("동의");
        expect(proxyLabel("SELF")).toBe("본인 예약");
        expect(consentStatusLabel("SELF", "NOT_REQUIRED")).toContain(
            "해당 없음",
        );
    });

    it("값이 없으면 빈 문자열이고 연락처 행은 phone 이 없다", () => {
        const sections = buildReservationInfoSections({
            plan: "basic",
            patient_phone: null,
            guardian_phone: "  ",
            share_medical_info: false,
        });
        const all = sections.flatMap((s) => s.rows);
        expect(all.some((r) => r.phone)).toBe(false);
        const user = new Map(sections[0].rows.map((r) => [r.label, r.value]));
        expect(user.get("이름")).toBe("");
        expect(user.get("연락처")).toBe("");
        expect(
            new Map(sections[3].rows.map((r) => [r.label, r.value])).get(
                "진료정보 보호자 전달",
            ),
        ).toBe("전달 안 함");
    });
});

describe("인계 장소 및 상세 정보 (#340)", () => {
    const place = (row: Record<string, unknown>) =>
        buildReservationInfoSections(row)
            .find((s) => s.title === "인계")!
            .rows.find((r) => r.label === "인계 장소 및 상세 정보")?.value;

    it("인계 섹션에 출발지와 별개로 표시한다", () => {
        expect(place(RESERVATION_FIXTURE)).toBe("자택 101동 1층 현관");
    });

    it("기존 예약(null)은 빈 값", () => {
        expect(place({ ...RESERVATION_FIXTURE, handover_place: null })).toBe(
            "",
        );
    });
});
