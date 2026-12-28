/**
 * 분석 도구(GA4 · Meta Pixel)로 보내는 URL 에서 내부 식별자를 지운다 (#349).
 *
 *  쿼리는 지우고, 경로에 든 식별자는 자리표시자로 바꾼다.
 *  지울 목록만 관리한다(그 밖의 쿼리는 보존). `utm_*` · `fbclid` · `gclid` 같은 광고
 *  파라미터가 남아야 유입 분석이 되기 때문이다. 내부 식별자를 쿼리에 새로 싣게 되면
 *  여기에 추가한다. 식별자를 쓰는 동적 경로를 새로 만들면 `DYNAMIC_PATHS` 에 추가한다.
 */
const INTERNAL_PARAMS = new Set([
    // 예약·결제
    "rid",
    "token",
    "orderid",
    "paymentid",
    "paymentkey",
    "reservationid",
    "tid",
    // 인증
    "token_hash",
    "access_token",
    "refresh_token",
    // 운영자 화면의 내부 ID·검색어(이름 등이 들어갈 수 있다)
    "incident",
    "batch",
    "partner",
    "q",
]);

/**
 * `code` 가 식별자인 경로 — /pay/result 는 예약번호, /auth/callback 은 OAuth 코드.
 * 그 밖(/reservation?pay=fail&code=)에서는 비식별 오류 코드라 남긴다.
 */
const CODE_IS_INTERNAL = new Set(["/pay/result", "/auth/callback"]);

/** 식별자가 경로에 실리는 곳. 앞에서부터 처음 맞는 규칙 하나만 적용한다 */
const DYNAMIC_PATHS: [RegExp, string][] = [
    // 추가결제 링크 토큰 — 토큰만으로 비로그인 조회가 된다
    [/^\/pay\/(?!result(?:\/|$))[^/]+/, "/pay/[token]"],
    [/^(\/mypage\/reservations)\/[^/]+/, "$1/[id]"],
    [/^(\/partner\/(?:management|reports|requests))\/[^/]+/, "$1/[id]"],
    [/^(\/admin\/reservations)\/[^/]+/, "$1/[id]"],
    [
        /^\/review\/(?!(?:write|publication-consent)(?:\/|$))[^/]+/,
        "/review/[id]",
    ],
];

function sanitizePathname(pathname: string): string {
    const rule = DYNAMIC_PATHS.find(([pattern]) => pattern.test(pathname));
    return rule ? pathname.replace(rule[0], rule[1]) : pathname;
}

/** 쿼리("?" 유무 무관)에서 내부 파라미터를 뺀다. 뺄 것이 없으면 원문 그대로 둔다 */
function sanitizeQuery(pathname: string, query: string): string {
    const raw = query.startsWith("?") ? query.slice(1) : query;
    const next = new URLSearchParams();
    let changed = false;
    for (const [key, value] of new URLSearchParams(raw)) {
        const name = key.toLowerCase();
        if (
            INTERNAL_PARAMS.has(name) ||
            (name === "code" && CODE_IS_INTERNAL.has(pathname))
        ) {
            changed = true;
            continue;
        }
        // 로그인 안내의 `next` 는 내부 경로라 그 안의 쿼리도 같은 기준으로 거른다.
        const safe = key === "next" ? sanitizePath(value) : value;
        if (safe !== value) changed = true;
        next.append(key, safe);
    }
    return changed ? next.toString() : raw;
}

/** `경로?쿼리` 를 정제한다. 해시는 버린다 */
export function sanitizePath(path: string): string {
    const [withoutHash] = path.split("#", 1);
    const at = withoutHash.indexOf("?");
    if (at < 0) return sanitizePathname(withoutHash);
    const rawPathname = withoutHash.slice(0, at);
    const pathname = sanitizePathname(rawPathname);
    const query = sanitizeQuery(rawPathname, withoutHash.slice(at + 1));
    return query ? `${pathname}?${query}` : pathname;
}

/** 분석 도구에 넘길 page_path · page_location */
export function sanitizePageUrl(
    origin: string,
    path: string,
): { page_path: string; page_location: string } {
    const page_path = sanitizePath(path);
    return { page_path, page_location: `${origin}${page_path}` };
}

/**
 * 전체 URL(referrer 등) 정제. 읽을 수 없으면 빈 문자열.
 * `android-app://` 처럼 origin 이 "null" 인 스킴이 있어 protocol · host 로 조립한다.
 */
export function sanitizeUrl(url: string): string {
    try {
        const { protocol, host, pathname, search } = new URL(url);
        return `${protocol}//${host}${sanitizePath(`${pathname}${search}`)}`;
    } catch {
        return "";
    }
}

/** 이 주소에 지우거나 가려야 할 식별자가 있는지 */
export function hasInternalUrl(pathname: string, search: string): boolean {
    const raw = search.startsWith("?") ? search.slice(1) : search;
    return (
        sanitizePathname(pathname) !== pathname ||
        sanitizeQuery(pathname, raw) !== raw
    );
}
