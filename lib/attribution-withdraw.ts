/**
 * 동의 거부·철회 시 최초 유입 경로 삭제 (#336).
 *
 *  개인정보처리방침 제8조 ②(동의한 경우에만 사용) · 제12조 ①②(동의철회에 필요한 조치).
 *  브라우저 저장분을 지우고, 로그인 회원이면 본인 예약에 기록된 값도 지운다(마이그레이션 124 RPC —
 *  대상은 DB 가 auth.uid() 로 정한다).
 *
 *  DB 삭제가 끝나지 않으면(비로그인·실패·지연) 미완료 표시를 남기고, 다음 페이지 로드·이동 때
 *  로그인 상태면 다시 시도한다. 성공해야 표시를 지운다. 거부 자체는 막지 않는다.
 */
import { toast } from "sonner";

import { clearFirstTouch } from "@/lib/attribution";
import { createClient } from "@/utils/supabase/client";

/** 동의 철회 뒤의 새로고침을 붙잡아 두는 최대 시간 */
export const WITHDRAW_TIMEOUT_MS = 3000;

/** 삭제 미완료 표시. 값은 삭제를 요청한 회원 id, 모르면(비로그인) ANONYMOUS */
export const PENDING_CLEAR_KEY = "hamkegayo:first-touch-clear-pending";
const ANONYMOUS = "anonymous";

function readPending(): string | null {
    try {
        return localStorage.getItem(PENDING_CLEAR_KEY);
    } catch {
        return null;
    }
}

function writePending(value: string | null): void {
    try {
        if (value === null) localStorage.removeItem(PENDING_CLEAR_KEY);
        else localStorage.setItem(PENDING_CLEAR_KEY, value);
    } catch {
        // localStorage 접근 불가 시 재시도 없이 이번 요청만 한다
    }
}

async function clearReservationAttribution(): Promise<boolean> {
    try {
        const supabase = createClient();
        const {
            data: { session },
        } = await supabase.auth.getSession();
        if (!session) return true; // 지금은 할 수 없다 — 표시를 남긴 채 조용히 넘어간다

        const pending = readPending();
        // 다른 회원의 미완료 요청은 그 회원이 다시 로그인할 때까지 둔다
        if (pending && pending !== ANONYMOUS && pending !== session.user.id)
            return true;
        if (pending) writePending(session.user.id);

        const { error } = await supabase.rpc(
            "clear_my_reservation_attribution",
        );
        if (error) {
            console.error("[attribution] 예약 유입 경로 삭제 실패", error);
            return false;
        }
        writePending(null);
        return true;
    } catch (e) {
        console.error("[attribution] 예약 유입 경로 삭제 실패", e);
        return false;
    }
}

/** 실패·지연해도 던지지 않는다. 그때는 안내를 띄운다 */
async function clearWithNotice(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ok = await Promise.race([
        clearReservationAttribution(),
        new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), WITHDRAW_TIMEOUT_MS);
        }),
    ]);
    clearTimeout(timer);
    if (!ok) {
        toast.error(
            "예약에 저장된 유입 경로를 아직 삭제하지 못했습니다. 다음에 접속할 때 다시 시도합니다.",
            { id: "attribution-clear-failed" },
        );
    }
}

/** 동의 거부·철회 — 브라우저 저장분을 지우고 예약 값 삭제를 요청한다 */
export async function clearAttributionOnWithdrawal(): Promise<void> {
    clearFirstTouch();
    // 요청 전에 남긴다 — 요청 중에 창을 닫거나 새로고침해도 다시 시도한다
    writePending(ANONYMOUS);
    await clearWithNotice();
}

/** 지우지 못한 요청이 남아 있으면 다시 시도한다 (페이지 로드·이동 시) */
export async function retryPendingAttributionClear(): Promise<void> {
    if (!readPending()) return;
    await clearWithNotice();
}
