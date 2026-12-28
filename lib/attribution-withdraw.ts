/**
 * 동의 거부·철회 시 최초 유입 경로 삭제 (#336).
 *
 *  개인정보처리방침 제8조 ②(동의한 경우에만 사용) · 제12조 ①②(동의철회에 필요한 조치).
 *  브라우저 저장분을 지우고, 로그인 회원이면 본인 예약에 기록된 값도 지운다(마이그레이션 124 RPC —
 *  대상은 DB 가 auth.uid() 로 정한다). 비로그인은 조용히 건너뛴다.
 */
import { clearFirstTouch } from "@/lib/attribution";
import { createClient } from "@/utils/supabase/client";

/** 동의 철회 뒤의 새로고침을 붙잡아 두는 최대 시간 */
export const WITHDRAW_TIMEOUT_MS = 3000;

async function clearReservationAttribution(): Promise<void> {
    try {
        const supabase = createClient();
        const {
            data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
        const { error } = await supabase.rpc(
            "clear_my_reservation_attribution",
        );
        if (error)
            console.error("[attribution] 예약 유입 경로 삭제 실패", error);
    } catch (e) {
        console.error("[attribution] 예약 유입 경로 삭제 실패", e);
    }
}

/** 실패·지연해도 던지지 않는다 — 동의 거부 자체는 항상 끝나야 한다 */
export async function clearAttributionOnWithdrawal(): Promise<void> {
    clearFirstTouch();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
        clearReservationAttribution(),
        new Promise<void>((resolve) => {
            timer = setTimeout(resolve, WITHDRAW_TIMEOUT_MS);
        }),
    ]);
    clearTimeout(timer);
}
