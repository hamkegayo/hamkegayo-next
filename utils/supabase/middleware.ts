import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// 로그인 필요 라우트 (역할별). 실제 페이지는 이후 마일스톤에서 추가되며,
// 여기에 프리픽스만 등록하면 미들웨어가 자동으로 가드한다.
const USER_PREFIXES = ["/mypage"];
const PARTNER_PREFIXES = ["/partner"];
const ADMIN_PREFIXES = ["/admin"];
// 관리자 로그인 — /admin 밑이지만 비로그인 상태로 들어와야 한다
const ADMIN_LOGIN = "/admin/login";
// 2단계 인증(aal2) 전에도 열어야 하는 관리자 경로.
// 초기 비밀번호 변경은 인증기 등록보다 먼저라 세션이 aal1 이다 (#287).
// activate 는 스스로 관리자·활성·must_change_password·요청 출처를 검사한다.
const ADMIN_PRE_MFA_PATHS = [ADMIN_LOGIN, "/api/admin/accounts/activate"];
// 관리자 계정이 머무를 수 있는 영역. 관리자 화면이 호출하는 /api/admin 도 포함한다 (#287).
// 각 API 는 자체적으로 관리자 권한(aal2 포함)을 다시 검사한다.
const ADMIN_AREA = ["/admin", "/api/admin"];

/**
 * 관리자 세션의 이동 대상. 그대로 두면 null.
 * 미들웨어 밖에서 테스트할 수 있게 순수 함수로 둔다.
 */
export function adminRedirect(
    pathname: string,
    verified: boolean,
): { to: string; search?: string } | null {
    const preMfa = ADMIN_PRE_MFA_PATHS.includes(pathname);
    // 2단계 인증을 마치기 전에는 관리자 화면 어디에도 들어갈 수 없다.
    // DB 도 is_admin() 에서 aal2 를 요구하므로 여기를 지나도 데이터는 안 보인다.
    if (!verified && !preMfa) return { to: ADMIN_LOGIN };
    if (verified && pathname === ADMIN_LOGIN) return { to: "/admin" };
    // 관리자는 관리자 영역 밖 접근 차단 (관리자 계정으로 예약이 생기지 않도록)
    if (!preMfa && !matches(pathname, ADMIN_AREA))
        return { to: "/admin", search: "?blocked=user" };
    return null;
}
// 로그인이 필요한(비로그인 접근 불가) 라우트 — 역할 무관
const LOGIN_REQUIRED = [
    "/mypage",
    "/partner",
    "/reservation",
    "/review/write",
    "/admin",
];
// 로그인 상태에서 접근 시 홈으로 돌려보낼 라우트
const AUTH_PAGES = ["/login", "/signup"];
const SOCIAL_SIGNUP = "/signup/social";
const INCOMPLETE_ACCOUNT_PAGES = [
    SOCIAL_SIGNUP,
    "/terms",
    "/privacy",
    "/refund-policy",
];

// 광고 링크의 캠페인 파라미터 — 로그인 안내로 돌려보낼 때도 남긴다(#336 최초 유입 경로).
// 여기 적은 것만 이어 붙인다. 다른 쿼리(토큰 등)는 버린다.
const CAMPAIGN_PARAMS = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "fbclid",
    "gclid",
];

/** `?blocked=auth` 뒤에 허용 목록 캠페인 파라미터를 이어 붙인다 */
export function loginRequiredSearch(params: URLSearchParams): string {
    const next = new URLSearchParams({ blocked: "auth" });
    for (const key of CAMPAIGN_PARAMS) {
        const value = params.get(key);
        if (value) next.set(key, value);
    }
    return `?${next.toString()}`;
}

function matches(pathname: string, prefixes: string[]): boolean {
    return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * 매 요청마다 Supabase 세션을 갱신(쿠키 재설정)하고, 역할 기반 라우트 가드를 적용.
 * @supabase/ssr 패턴에 따라 반드시 getUser() 이후의 response 를 반환해야 한다.
 */
export async function updateSession(request: NextRequest) {
    let response = NextResponse.next({ request });

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll();
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) =>
                        request.cookies.set(name, value),
                    );
                    response = NextResponse.next({ request });
                    cookiesToSet.forEach(({ name, value, options }) =>
                        response.cookies.set(name, value, options),
                    );
                },
            },
        },
    );

    // 중요: createServerClient 와 getUser() 사이에 로직을 넣지 말 것 (세션 꼬임 방지)
    const {
        data: { user },
    } = await supabase.auth.getUser();

    const { pathname } = request.nextUrl;
    const role = user?.app_metadata?.role as
        "USER" | "PARTNER" | "ADMIN" | undefined;
    const isAdminLogin = pathname === ADMIN_LOGIN;

    const redirect = (to: string, search = "") => {
        const url = request.nextUrl.clone();
        url.pathname = to;
        url.search = search;
        return NextResponse.redirect(url);
    };

    // 미로그인 상태로 로그인 필요 라우트 접근 → 홈으로(로그인 안내 모달 표시)
    if (!user && matches(pathname, LOGIN_REQUIRED) && !isAdminLogin) {
        // 관리자 영역은 관리자 로그인으로 보낸다. 홈으로 보내면 운영자가 매번 헤맨다.
        // (로그인 화면 자체는 어차피 공개 경로라 이 분기가 더 드러내는 것은 없다)
        if (matches(pathname, ADMIN_PREFIXES)) return redirect(ADMIN_LOGIN);
        return redirect("/", loginRequiredSearch(request.nextUrl.searchParams));
    }

    if (user) {
        const PARTNER_HOME = "/partner";
        const ADMIN_HOME = "/admin";

        // OAuth 인증은 끝났지만 프로필·약관 동의가 없는 계정은 가입 완료 화면만 허용한다.
        if (!role && !matches(pathname, INCOMPLETE_ACCOUNT_PAGES)) {
            return redirect(SOCIAL_SIGNUP);
        }

        // 이미 가입한 사용자가 로그인/회원가입 페이지 접근 → 역할별 홈으로
        if (matches(pathname, AUTH_PAGES) && pathname !== SOCIAL_SIGNUP) {
            if (role === "PARTNER") return redirect(PARTNER_HOME);
            if (role === "ADMIN") return redirect(ADMIN_HOME);
            if (
                pathname === "/login" &&
                request.nextUrl.searchParams.get("next") === "/reservation"
            )
                return redirect("/reservation");
            return redirect("/");
        }

        if (role === "ADMIN") {
            const { data: aal } =
                await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
            const target = adminRedirect(
                pathname,
                aal?.currentLevel === "aal2",
            );
            if (target) return redirect(target.to, target.search);
        } else if (role === "PARTNER") {
            // 파트너는 파트너 영역(/partner) 밖 = 사용자 영역 전체 접근 차단
            if (!matches(pathname, PARTNER_PREFIXES)) {
                return redirect(PARTNER_HOME, "?blocked=user");
            }
        } else {
            // 사용자(또는 역할 미지정)는 파트너·관리자 영역 접근 차단
            if (matches(pathname, PARTNER_PREFIXES)) {
                return redirect("/", "?blocked=partner");
            }
            if (matches(pathname, ADMIN_PREFIXES)) {
                return redirect("/", "?blocked=admin");
            }
            // USER 전용 라우트인데 역할이 USER가 아니면 차단
            if (role !== "USER" && matches(pathname, USER_PREFIXES)) {
                return redirect("/");
            }
        }
    }

    return response;
}
