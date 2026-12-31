import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/utils/supabase/server";
import { manageError, readManageRequest } from "../_lib/manage";

/** 관리자 권한 말소 (#353). 기존 세션은 같은 RPC 트랜잭션에서 끊긴다. */
export async function POST(request: NextRequest) {
    const parsed = await readManageRequest(request);
    if (parsed.error) return parsed.error;

    const supabase = await createClient();
    const { error } = await supabase.rpc("admin_revoke_role", {
        p_target: parsed.targetId,
        p_reason: parsed.reason,
    });
    if (error) return manageError(error);
    return NextResponse.json({ ok: true });
}
