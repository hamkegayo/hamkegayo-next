import { NextResponse, type NextRequest } from "next/server";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 기존 관리자를 바꾸는 요청의 공통 검사 — 요청 출처·대상·사유(5~500자) */
export async function readManageRequest(request: NextRequest) {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
        return { error: reply("잘못된 요청입니다.", 403) };
    }
    const body = (await request.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
        return { error: reply("입력값을 확인해 주세요.", 400) };
    }
    const input = body as Record<string, unknown>;
    const targetId =
        typeof input.targetId === "string" ? input.targetId.trim() : "";
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (
        !UUID_PATTERN.test(targetId) ||
        reason.length < 5 ||
        reason.length > 500
    ) {
        return { error: reply("사유를 5~500자로 입력해 주세요.", 400) };
    }
    return { targetId, reason, input };
}

/** 권한·보호 가드는 DB RPC 가 판정한다. 그 거절 코드를 화면 안내로 바꾼다. */
export function manageError(error: { code?: string; message?: string }) {
    if (error.message?.includes("last_root_admin")) {
        return reply("마지막 루트 관리자는 정지·말소할 수 없습니다.", 409);
    }
    if (error.message?.includes("self_")) {
        return reply("본인 계정은 변경할 수 없습니다.", 403);
    }
    if (error.code === "42501") {
        return reply("루트 관리자 권한이 없습니다.", 403);
    }
    if (error.code === "P0002") {
        return reply("대상 관리자 계정을 찾을 수 없습니다.", 404);
    }
    return reply("처리에 실패했습니다.", 500);
}

export function reply(message: string, status: number) {
    return NextResponse.json({ message }, { status });
}
