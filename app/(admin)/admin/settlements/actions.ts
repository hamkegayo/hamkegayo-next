"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/utils/supabase/server";

export type SettlementActionResult =
    { ok: true; count: number } | { ok: false; message: string };

export type TransferBatchActionResult =
    | {
          ok: true;
          id: string;
          code: string;
          settlementCount: number;
          partnerCount: number;
          totalNet: number;
      }
    | { ok: false; message: string };

async function run(
    rpc:
        | "admin_approve_settlements"
        | "admin_hold_settlements"
        | "admin_release_settlements",
    ids: string[],
    reason: string,
): Promise<SettlementActionResult> {
    const normalized = [...new Set(ids)].slice(0, 200);
    const memo = reason.trim();
    if (normalized.length === 0)
        return { ok: false, message: "정산 건을 선택해 주세요." };
    if (memo.length < 5 || memo.length > 500)
        return { ok: false, message: "처리 사유를 5~500자로 입력해 주세요." };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc(rpc, {
        p_ids: normalized,
        p_reason: memo,
    });
    if (error) {
        return {
            ok: false,
            message:
                error.code === "23514"
                    ? "현재 상태, 결제 또는 정산계좌를 확인해 주세요."
                    : "정산 상태 변경에 실패했습니다.",
        };
    }
    revalidatePath("/admin");
    revalidatePath("/admin/settlements");
    return { ok: true, count: Number(data ?? normalized.length) };
}

export async function approveSettlements(ids: string[], reason: string) {
    return run("admin_approve_settlements", ids, reason);
}

export async function holdSettlements(ids: string[], reason: string) {
    return run("admin_hold_settlements", ids, reason);
}

export async function releaseSettlements(ids: string[], reason: string) {
    return run("admin_release_settlements", ids, reason);
}

export async function createTransferBatch(
    ids: string[],
    reason: string,
): Promise<TransferBatchActionResult> {
    const normalized = [...new Set(ids)].slice(0, 200);
    const memo = reason.trim();
    if (normalized.length === 0)
        return { ok: false, message: "승인된 정산 건을 선택해 주세요." };
    if (memo.length < 5 || memo.length > 500)
        return { ok: false, message: "생성 사유를 5~500자로 입력해 주세요." };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_create_transfer_batch", {
        p_ids: normalized,
        p_reason: memo,
    });
    if (error) {
        return {
            ok: false,
            message:
                error.code === "23514"
                    ? "승인 상태, 중복 편입 여부와 파트너별 지급액을 확인해 주세요."
                    : "이체 배치를 만들지 못했습니다.",
        };
    }

    const result = data as {
        id: string;
        code: string;
        settlementCount: number;
        partnerCount: number;
        totalNet: number;
    };
    revalidatePath("/admin/settlements");
    revalidatePath("/admin/settlements/batches");
    return { ok: true, ...result };
}

export async function recordTransferResult(
    batchId: string,
    status: "COMPLETED" | "CANCELLED",
    reference: string,
    reason: string,
): Promise<{ ok: boolean; message: string }> {
    const supabase = await createClient();
    const { error } = await supabase.rpc("admin_record_transfer_result", {
        p_batch_id: batchId,
        p_status: status,
        p_reference: reference.trim(),
        p_reason: reason.trim(),
    });
    if (error)
        return {
            ok: false,
            message: error.message.includes("independent_approver_required")
                ? "승인 이력이 확인된 정산만 지급 완료로 기록할 수 있습니다. 운영 담당자는 자신이 승인한 정산을 처리할 수 없습니다."
                : "결과를 기록하지 못했습니다. 권한·배치 상태·정산 금액과 입력 내용을 확인해 주세요.",
        };
    revalidatePath("/admin");
    revalidatePath("/admin/settlements");
    revalidatePath("/admin/settlements/batches");
    return {
        ok: true,
        message:
            "결과를 기록하고 배치의 계좌번호 원문을 파기했습니다. 다운로드한 CSV도 파기해 주세요.",
    };
}
