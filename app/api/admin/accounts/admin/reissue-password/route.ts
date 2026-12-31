import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { createAdminClient } from "@/utils/supabase/admin";
import { createClient } from "@/utils/supabase/server";
import { manageError, readManageRequest } from "../_lib/manage";

export async function POST(request: NextRequest) {
    const parsed = await readManageRequest(request);
    if (parsed.error) return parsed.error;
    const { targetId, reason } = parsed;

    const supabase = await createClient();
    const { error: authorizationError } = await supabase.rpc(
        "admin_authorize_password_reissue",
        { p_target: targetId, p_reason: reason },
    );
    if (authorizationError) return manageError(authorizationError);

    const temporaryPassword = `Hkg!${randomBytes(18).toString("base64url")}`;
    const admin = createAdminClient();
    const { data: target, error: readError } =
        await admin.auth.admin.getUserById(targetId);
    if (readError || !target.user) {
        return NextResponse.json(
            { message: "임시 비밀번호 재발급에 실패했습니다." },
            { status: 500 },
        );
    }
    const { error: updateError } = await admin.auth.admin.updateUserById(
        targetId,
        {
            password: temporaryPassword,
            app_metadata: {
                ...target.user.app_metadata,
                must_change_password: true,
            },
        },
    );
    if (updateError) {
        return NextResponse.json(
            { message: "임시 비밀번호 재발급에 실패했습니다." },
            { status: 500 },
        );
    }

    return NextResponse.json(
        { temporaryPassword },
        { headers: { "Cache-Control": "no-store" } },
    );
}
