import {
    createElement,
    type ComponentProps,
    type FunctionComponent,
    type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import QRCode from "qrcode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackContact: vi.fn() }));

import { trackContact } from "@/lib/analytics";
import { COMPANY } from "@/lib/legal/company";
import { ContactLink } from "../contact-link";
import { PhoneContactLink } from "../phone-contact-link";
import { PhoneQrCode, qrPathData } from "../phone-qr-code";
import {
    closePhoneContactModal,
    getPhoneContactModal,
} from "../phone-contact-store";

/** children 을 createElement 세 번째 인자로 넘기기 위한 타입 별칭 (react/no-children-prop) */
const Contact = ContactLink as unknown as FunctionComponent<
    Omit<ComponentProps<typeof ContactLink>, "children">
>;

type AnchorProps = {
    href: string;
    onClick: (e: FakeClick) => void;
    children?: unknown;
};

type FakeClick = {
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    defaultPrevented: boolean;
    preventDefault: () => void;
};

function click(overrides: Partial<FakeClick> = {}): FakeClick {
    const e: FakeClick = {
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: false,
        preventDefault: vi.fn(() => {
            e.defaultPrevented = true;
        }),
        ...overrides,
    };
    return e;
}

/** 훅이 없는 함수 컴포넌트를 끝까지 풀어 실제 `<a>` 요소를 얻는다 */
function resolveAnchor(el: ReactElement): ReactElement<AnchorProps> {
    let cur = el as ReactElement<AnchorProps>;
    while (typeof cur.type === "function") {
        cur = (cur.type as (p: unknown) => ReactElement<AnchorProps>)(
            cur.props,
        );
    }
    expect(cur.type).toBe("a");
    return cur;
}

function stubPointer(coarse: boolean) {
    vi.stubGlobal("window", {
        matchMedia: (q: string) => ({
            matches: q === "(pointer: coarse)" ? coarse : !coarse,
        }),
    });
}

beforeEach(() => {
    closePhoneContactModal();
    vi.mocked(trackContact).mockClear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe("PhoneQrCode — 로컬 SVG QR", () => {
    const markup = renderToStaticMarkup(createElement(PhoneQrCode));

    it("svg 하나와 path 하나로 그린다", () => {
        expect(markup.startsWith("<svg")).toBe(true);
        expect(markup.match(/<path /g)).toHaveLength(1);
        expect(markup).toContain('role="img"');
        expect(markup).toContain(
            `aria-label="고객센터 전화번호 ${COMPANY.tel} QR 코드"`,
        );
        expect(markup).toContain('shape-rendering="crispEdges"');
    });
    it("외부 URL·이미지를 참조하지 않는다", () => {
        expect(markup).not.toMatch(/https?:\/\//);
        expect(markup).not.toContain("<image");
        expect(markup).not.toContain("href");
    });
    it("tel: 번호를 인코딩하고 사방 4모듈 여백을 둔다", () => {
        const n = QRCode.create(`tel:${COMPANY.tel}`, {
            errorCorrectionLevel: "M",
        }).modules.size;
        const { size, d } = qrPathData(`tel:${COMPANY.tel}`);
        expect(size).toBe(n + 8);
        expect(markup).toContain(`viewBox="0 0 ${size} ${size}"`);
        // 좌상단 파인더 패턴의 첫 모듈은 (4,4) 에서 시작한다
        expect(d.startsWith("M4 4h1v1h-1z")).toBe(true);
    });
});

describe("PhoneContactLink — 기기별 클릭 동작", () => {
    const anchor = () =>
        resolveAnchor(createElement(PhoneContactLink, {}, "고객센터 전화하기"));

    it("기본 href 는 tel:COMPANY.tel 이고 번호 텍스트를 그리지 않는다", () => {
        const m = renderToStaticMarkup(
            createElement(PhoneContactLink, {}, "고객센터 전화하기"),
        );
        expect(m).toBe(`<a href="tel:${COMPANY.tel}">고객센터 전화하기</a>`);
    });
    it("PC(pointer: fine): 기본 동작을 막고 모달을 연다", () => {
        stubPointer(false);
        const e = click();
        anchor().props.onClick(e);
        expect(e.preventDefault).toHaveBeenCalledTimes(1);
        expect(getPhoneContactModal().open).toBe(true);
        expect(getPhoneContactModal().openedAt).not.toBeNull();
    });
    it("모바일(pointer: coarse): tel: 기본 동작을 두고 모달을 열지 않는다", () => {
        stubPointer(true);
        const e = click();
        anchor().props.onClick(e);
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(getPhoneContactModal().open).toBe(false);
    });
    it.each([
        ["가운데 버튼", { button: 1 }],
        ["Ctrl", { ctrlKey: true }],
        ["Meta", { metaKey: true }],
        ["Shift", { shiftKey: true }],
        ["Alt", { altKey: true }],
    ])("PC 에서도 %s 클릭은 가로채지 않는다", (_label, o) => {
        stubPointer(false);
        const e = click(o);
        anchor().props.onClick(e);
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(getPhoneContactModal().open).toBe(false);
    });
});

describe("ContactLink — 집계는 PC·모바일 모두 1회", () => {
    const tel = () =>
        resolveAnchor(
            createElement(
                Contact,
                {
                    href: `tel:${COMPANY.tel}`,
                    location: "home_hero",
                },
                "전화 상담",
            ),
        );

    it("PC: trackContact('phone', location) 1회 + preventDefault + 모달 오픈", () => {
        stubPointer(false);
        const e = click();
        tel().props.onClick(e);
        expect(trackContact).toHaveBeenCalledTimes(1);
        expect(trackContact).toHaveBeenCalledWith("phone", "home_hero");
        expect(e.preventDefault).toHaveBeenCalledTimes(1);
        expect(getPhoneContactModal().open).toBe(true);
    });
    it("모바일: trackContact('phone', location) 1회, 모달 미오픈", () => {
        stubPointer(true);
        const e = click();
        tel().props.onClick(e);
        expect(trackContact).toHaveBeenCalledTimes(1);
        expect(trackContact).toHaveBeenCalledWith("phone", "home_hero");
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(getPhoneContactModal().open).toBe(false);
    });
    it("tel: 가 아닌 링크(카카오톡)는 기존 동작 그대로", () => {
        stubPointer(false);
        const a = resolveAnchor(
            createElement(
                Contact,
                {
                    href: COMPANY.kakaoUrl,
                    location: "faq_cta",
                },
                "카카오톡",
            ),
        );
        expect(a.props).toMatchObject({
            href: COMPANY.kakaoUrl,
            target: "_blank",
            rel: "noreferrer noopener",
        });
        const e = click();
        a.props.onClick(e);
        expect(trackContact).toHaveBeenCalledWith("kakao", "faq_cta");
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(getPhoneContactModal().open).toBe(false);
    });
    it("mailto: 링크는 email 채널로 보내고 새 탭으로 열지 않는다", () => {
        stubPointer(false);
        const a = resolveAnchor(
            createElement(
                Contact,
                { href: `mailto:${COMPANY.email}`, location: "footer" },
                "이메일",
            ),
        );
        expect(a.props).not.toHaveProperty("target");
        a.props.onClick(click());
        expect(trackContact).toHaveBeenCalledWith("email", "footer");
    });
    it("버튼 마크업에 전화번호 텍스트가 섞이지 않는다", () => {
        const m = renderToStaticMarkup(
            createElement(
                Contact,
                {
                    href: `tel:${COMPANY.tel}`,
                    location: "home_hero",
                },
                "전화 상담",
            ),
        );
        expect(m.replaceAll(`tel:${COMPANY.tel}`, "")).not.toContain(
            COMPANY.tel,
        );
    });
});

describe("PhoneContactLink — 고객 연락처 모드 (#335)", () => {
    const person = () =>
        resolveAnchor(
            createElement(
                PhoneContactLink,
                { href: "tel:01011112222", contactLabel: "이용자 연락처" },
                "010-1111-2222",
            ),
        );

    it("contactLabel 은 DOM 속성으로 새지 않는다", () => {
        const m = renderToStaticMarkup(
            createElement(
                PhoneContactLink,
                { href: "tel:01011112222", contactLabel: "이용자 연락처" },
                "010-1111-2222",
            ),
        );
        expect(m).toBe('<a href="tel:01011112222">010-1111-2222</a>');
    });
    it("PC: 모달을 고객센터가 아니라 그 번호로 연다", () => {
        stubPointer(false);
        const e = click();
        person().props.onClick(e);
        expect(e.preventDefault).toHaveBeenCalledTimes(1);
        const s = getPhoneContactModal();
        expect(s.open).toBe(true);
        expect(s.target).toEqual({
            tel: "01011112222",
            display: "010-1111-2222",
            label: "이용자 연락처",
        });
        expect(s.target?.tel).not.toBe(COMPANY.tel);
    });
    it("PC 에서 고객센터 링크는 target 이 없다", () => {
        stubPointer(false);
        resolveAnchor(
            createElement(PhoneContactLink, {}, "고객센터"),
        ).props.onClick(click());
        expect(getPhoneContactModal().target).toBeNull();
    });
    it("모바일: tel: 기본 동작을 두고 모달을 열지 않는다", () => {
        stubPointer(true);
        const e = click();
        person().props.onClick(e);
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(getPhoneContactModal().open).toBe(false);
    });
    it("고객센터 문의 집계(trackContact)를 호출하지 않는다", () => {
        stubPointer(false);
        person().props.onClick(click());
        expect(trackContact).not.toHaveBeenCalled();
    });
});

describe("PhoneQrCode — 고객 번호 (#335)", () => {
    it("넘긴 번호의 tel: 을 인코딩하고 라벨을 쓴다", () => {
        const m = renderToStaticMarkup(
            createElement(PhoneQrCode, {
                tel: "01011112222",
                label: "이용자 연락처",
            }),
        );
        expect(m).toContain('aria-label="이용자 연락처 01011112222 QR 코드"');
        expect(m).not.toContain(COMPANY.tel);
        expect(m).toContain(`d="${qrPathData("tel:01011112222").d}"`);
        expect(m).not.toContain(`d="${qrPathData(`tel:${COMPANY.tel}`).d}"`);
    });
});
