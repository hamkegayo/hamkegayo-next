import { expect, test, type Browser, type Page } from "@playwright/test";

import {
    E2E_HOSPITAL_PREFIX,
    loginAsPartner,
    loginAsUser,
} from "./support/accounts";
import { localSupabaseAdmin } from "./support/local-supabase";

// 대리 예약 보호자 동의 체크 (개인정보처리방침 제10조 ②·④, #326)
// 본인 예약 흐름은 reservation-flow.spec.ts(관계 "본인")가 그대로 검증한다.

/** KST 기준 n일 뒤 "YYYY-MM-DD" */
function kstDatePlus(days: number) {
    return new Date(Date.now() + 9 * 3_600_000 + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
}

async function newUserPage(browser: Browser) {
    const context = await browser.newContext();
    await context.addInitScript(() => {
        localStorage.setItem(
            "hamkegayo-opening-event-dismissed",
            new Intl.DateTimeFormat("sv-SE", {
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
            }).format(new Date()),
        );
    });
    const page = await context.newPage();
    await loginAsUser(page);
    return { context, page };
}

/** 1단계 공통 입력 — 관계는 호출부가 고른다. 이용자 연락처 끝 4자리는 3333, 생년월일은 1950-03-15. */
async function fillStep1Common(page: Page, relation: string) {
    await page.goto("/reservation");
    await page.getByText("위 내용을 확인했습니다.").click();
    await page.getByRole("button", { name: "예약 시작하기" }).click();

    await page.locator("#userName").fill("김동행");
    await page.locator("#userBirth").fill("1950-03-15");
    await page.getByRole("button", { name: "여성" }).click();
    await page.locator("#userPhone").fill("010-2222-3333");
    await page.locator("#guardianName").fill("김보호");
    await page.locator("#guardianPhone").fill("010-4444-5555");
    await page.locator("#relation").selectOption(relation);
    await page.locator("#treatment").fill("정기 진료");
    await page.locator("#purpose").fill("정기 검진");
    await page.locator("#mobilityStatus").selectOption({ index: 1 });
    await page.locator("#cognitiveStatus").selectOption({ index: 1 });
}

/** 2-4단계 입력 후 "매칭 신청하기" 까지 누른다. */
async function fillStep2To4AndSubmit(
    page: Page,
    opts: { hospital: string; date: string },
) {
    await page.getByRole("button", { name: "다음" }).click();
    await expect(page.locator("#reservation-step-title")).toBeFocused();

    await page.locator("#useDate").fill(opts.date);
    await page.locator("#arriveTime").selectOption({ label: "10시 00분" });
    await page.locator("#reserveTime").selectOption({ label: "10시 30분" });
    await page.locator("#duration").selectOption({ label: "2시간" });
    await page
        .getByRole("button", { name: "주소 검색", exact: true })
        .first()
        .click();
    await page
        .getByPlaceholder("도로명, 건물명, 지번 (예: 올림픽로43길 88)")
        .fill("세종대로 175");
    await page.getByRole("button", { name: "검색", exact: true }).click();
    await page
        .getByRole("button", { name: /서울특별시 종로구 세종대로 175/ })
        .click();
    await page.locator("#departAddressDetail").fill("1층 안내데스크");
    await page.locator("#hospitalName").fill(opts.hospital);
    await page
        .getByRole("button", { name: "주소 검색", exact: true })
        .last()
        .click();
    await page
        .getByPlaceholder("도로명, 건물명, 지번 (예: 올림픽로43길 88)")
        .fill("연세로 50");
    await page.getByRole("button", { name: "검색", exact: true }).click();
    await page
        .getByRole("button", { name: /서울특별시 서대문구 연세로 50/ })
        .click();
    await page.locator("#transportTo").selectOption({ label: "택시" });
    await page.locator("#transportHome").selectOption({ label: "택시" });
    await page
        .locator("#endMethod")
        .selectOption({ label: "독립 귀가 — 이용자 혼자 귀가" });
    await page.getByRole("button", { name: "다음" }).click();

    await page.getByRole("button", { name: "선택" }).first().click();
    await page.getByRole("button", { name: "다음" }).click();

    await expect(page.getByText(opts.hospital)).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "매칭 신청하기" }).click();
}

const SHARE_MEDICAL = /진료 내용을 보호자에게 전달하는 데 동의합니다/;
const HEALTH_CONSENT =
    /거동·인지 상태.*매칭 전 파트너에게 제공하는 데 동의합니다/;

async function reservationRow(hospital: string) {
    const { data, error } = await localSupabaseAdmin()
        .from("reservations")
        .select(
            "user_consent_mode, user_consent_status, share_medical_info, status",
        )
        .eq("hospital_name", hospital)
        .single();
    if (error) throw error;
    return data;
}

async function partnerSees(browser: Browser, hospital: string) {
    const partnerContext = await browser.newContext();
    const partner = await partnerContext.newPage();
    await loginAsPartner(partner);
    await partner.goto("/partner/requests");
    await expect(
        partner.getByRole("link").filter({ hasText: hospital }),
    ).toBeVisible();
    await partnerContext.close();
}

test("대리 예약 — 보호자 체크만으로 링크·인증 없이 생성되고 매칭으로 진행된다", async ({
    browser,
}) => {
    const runId = Date.now();
    const hospital = `${E2E_HOSPITAL_PREFIX}${runId % 1_000_000}`;
    const { context: userContext, page: user } = await newUserPage(browser);

    await test.step("관계에 따라 보호자 동의 체크 영역만 나타난다", async () => {
        await fillStep1Common(user, "자녀");
        // 이전의 동의 방식·사유·서약 입력은 사라졌다.
        for (const id of [
            "#consentMode",
            "#proxyReasonCode",
            "#proxyReasonDetail",
            "#proxyAuthorityPledge",
        ]) {
            await expect(user.locator(id)).toHaveCount(0);
        }
        await expect(
            user.getByText(
                "이용자 본인의 의사는 담당 파트너 또는 운영자가 별도로 확인할 수 있습니다.",
            ),
        ).toBeVisible();
        await expect(
            user.getByRole("checkbox", { name: SHARE_MEDICAL }),
        ).toBeVisible();
    });

    await test.step("거동·인지 상태 제공 체크가 없으면 넘어가지 않는다", async () => {
        await user.getByRole("button", { name: "다음" }).click();
        await expect(
            user.locator("#agreePreMatchingHealth-error"),
        ).toBeVisible();
        await expect(user.locator("#userName")).toBeVisible();
    });

    await test.step("필수 체크만으로 진행되고 본인 동의 대기 없이 바로 매칭된다", async () => {
        await user.getByRole("checkbox", { name: HEALTH_CONSENT }).check();
        await fillStep2To4AndSubmit(user, {
            hospital,
            date: kstDatePlus(5 + (runId % 50)),
        });
        await expect(user.getByText("파트너를 찾고 있습니다.")).toBeVisible();
        await expect(user.locator("#consent-pending")).toHaveCount(0);
    });

    await test.step("DB: 대기 상태가 아니고 진료 내용 전달은 체크하지 않아 false", async () => {
        const row = await reservationRow(hospital);
        expect(row.user_consent_mode).toBe("GUARDIAN_CHECK");
        expect(row.user_consent_status).toBe("CONFIRMED");
        expect(row.share_medical_info).toBe(false);
    });

    await test.step("파트너: 요청 목록에 바로 보인다", async () => {
        await partnerSees(browser, hospital);
    });
    await userContext.close();
});

test("대리 예약 — 보호자가 진료 내용 전달에 체크하면 share_medical_info 가 true 로 저장된다", async ({
    browser,
}) => {
    const runId = Date.now();
    const hospital = `${E2E_HOSPITAL_PREFIX}${runId % 1_000_000}`;
    const { context: userContext, page: user } = await newUserPage(browser);

    await fillStep1Common(user, "배우자");
    await user.getByRole("checkbox", { name: HEALTH_CONSENT }).check();
    await user.getByRole("checkbox", { name: SHARE_MEDICAL }).check();
    await fillStep2To4AndSubmit(user, {
        hospital,
        date: kstDatePlus(5 + (runId % 50)),
    });
    await expect(user.getByText("파트너를 찾고 있습니다.")).toBeVisible();

    const row = await reservationRow(hospital);
    expect(row.user_consent_mode).toBe("GUARDIAN_CHECK");
    expect(row.user_consent_status).toBe("CONFIRMED");
    expect(row.share_medical_info).toBe(true);
    await userContext.close();
});

test("본인 동의 링크 페이지는 더 이상 존재하지 않는다", async ({ page }) => {
    const res = await page.goto("/consent/dummy-token");
    expect(res?.status()).toBe(404);
});
