import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/utils/supabase/server";
import { manageError, readManageRequest, reply } from "../_lib/manage";

/** 관리자 정지·해제 (#353). 정지 시 기존 세션은 같은 RPC 트랜잭션에서 끊긴다. */
export async function POST(request: NextRequest) {
    const parsed = await readManageRequest(request);
    if (parsed.error) return parsed.error;
    const { status } = parsed.input;
    if (status !== "ACTIVE" && status !== "SUSPENDED") {
        return reply("변경할 상태를 확인해 주세요.", 400);
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("admin_set_account_status", {
        p_target: parsed.targetId,
        p_status: status,
        p_reason: parsed.reason,
    });
    if (error) return manageError(error);
    return NextResponse.json({ ok: true });
}
