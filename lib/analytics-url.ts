/**
 * 분석 도구(GA4 · Meta Pixel)로 보내는 URL 에서 내부 식별자를 지운다 (#349).
 *
 *  지울 목록만 관리한다(그 밖의 쿼리는 보존). `utm_*` · `fbclid` · `gclid` 같은 광고
 *  파라미터가 남아야 유입 분석이 되기 때문이다. 내부 식별자를 쿼리에 새로 싣게 되면
 *  여기에 추가한다.
 */
const INTERNAL_PARAMS = new Set([
    // 예약·결제
    "rid",
    "code", // /pay/result 는 예약번호, /auth/callback 은 OAuth 코드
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

/** 쿼리("?" 유무 무관)에서 내부 파라미터를 뺀다. 뺄 것이 없으면 원문 그대로 둔다 */
function sanitizeQuery(query: string): string {
    const raw = query.startsWith("?") ? query.slice(1) : query;
    const next = new URLSearchParams();
    let changed = false;
    for (const [key, value] of new URLSearchParams(raw)) {
        if (INTERNAL_PARAMS.has(key.toLowerCase())) {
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
    if (at < 0) return withoutHash;
    const query = sanitizeQuery(withoutHash.slice(at + 1));
    const pathname = withoutHash.slice(0, at);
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

/** 전체 URL(referrer 등) 정제. 읽을 수 없으면 빈 문자열 */
export function sanitizeUrl(url: string): string {
    try {
        const { origin, pathname, search } = new URL(url);
        return `${origin}${sanitizePath(`${pathname}${search}`)}`;
    } catch {
        return "";
    }
}

/** 쿼리에 지워야 할 값이 있는지 */
export function hasInternalQuery(search: string): boolean {
    const raw = search.startsWith("?") ? search.slice(1) : search;
    return sanitizeQuery(raw) !== raw;
}
