import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/utils/supabase/server", () => ({
    createClient: async () => ({ rpc }),
}));

import { POST as reissue } from "../reissue-password/route";
import { POST as revoke } from "../revoke/route";
import { POST as status } from "../status/route";

const ORIGIN = "http://localhost";
const TARGET = "00000353-0000-4000-8000-000000000002";

function request(body: unknown, origin = ORIGIN) {
    return new NextRequest(`${ORIGIN}/api/admin/accounts/admin/status`, {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

const valid = { targetId: TARGET, reason: "업무 종료 처리" };

beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ error: null });
});

describe("관리자 정지·말소 API", () => {
    it("다른 출처의 요청은 DB 를 부르지 않는다", async () => {
        const res = await revoke(request(valid, "http://evil.example"));
        expect(res.status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    it.each([
        { ...valid, reason: "짧음" },
        { ...valid, reason: "가".repeat(501) },
        { ...valid, targetId: "not-a-uuid" },
    ])("잘못된 입력은 400", async (body) => {
        expect((await revoke(request(body))).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it.each([
        [{ code: "42501", message: "forbidden" }, 403],
        [{ code: "42501", message: "self_reissue_forbidden" }, 403],
        [{ code: "P0002", message: "not_an_admin" }, 404],
        [{ code: "XX000", message: "boom" }, 500],
    ])("재발급의 DB 거절 %o 는 %i 로 답한다", async (error, expected) => {
        rpc.mockResolvedValue({ error });
        expect((await reissue(request(valid))).status).toBe(expected);
    });

    it("정지·해제 외의 상태는 거절한다", async () => {
        const res = await status(request({ ...valid, status: "WITHDRAWN" }));
        expect(res.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it("정지는 사유와 함께 RPC 로 넘긴다", async () => {
        const res = await status(request({ ...valid, status: "SUSPENDED" }));
        expect(res.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith("admin_set_account_status", {
            p_target: TARGET,
            p_status: "SUSPENDED",
            p_reason: valid.reason,
        });
    });

    it.each([
        [{ code: "42501", message: "forbidden" }, 403],
        [{ code: "42501", message: "self_revoke_forbidden" }, 403],
        [{ code: "23514", message: "last_root_admin" }, 409],
        [{ code: "P0002", message: "not_an_admin" }, 404],
        [{ code: "XX000", message: "boom" }, 500],
    ])("DB 거절 %o 는 %i 로 답한다", async (error, expected) => {
        rpc.mockResolvedValue({ error });
        expect((await revoke(request(valid))).status).toBe(expected);
    });
});
