import { trackPurchaseOnce } from "@/lib/analytics";
import { isConsentGranted } from "@/lib/consent";
import { PLAN_INFO, type PlanCode } from "@/lib/reservation";
import { getPurchaseSummary } from "../_actions/payment";

/**
 * 결제 승인 복귀(`?pay=done`) — GA4 purchase / Meta Pixel Purchase 전송 (#336).
 * 서버가 PAID 로 확정한 선결제만 보낸다. 동의가 없으면 서버를 부르지 않고, 실패는 삼킨다.
 */
export async function reportPurchase(reservationId: string): Promise<void> {
    if (!isConsentGranted()) return;
    try {
        const summary = await getPurchaseSummary(reservationId);
        if (!summary) return;
        await trackPurchaseOnce({
            transactionId: summary.transactionId,
            amount: summary.amount,
            plan: Object.hasOwn(PLAN_INFO, summary.plan)
                ? (summary.plan as PlanCode)
                : undefined,
        });
    } catch (e) {
        console.error("[reservation] purchase 이벤트 전송 실패", e);
    }
}
