import { trackPurchaseOnce } from "@/lib/analytics";
import { PLAN_INFO, type PlanCode } from "@/lib/reservation";
import { getPurchaseSummary } from "../_actions/payment";

/**
 * 결제 승인 복귀(`?pay=done`) — GA4 purchase / Meta Pixel Purchase 전송 (#336).
 * 서버가 PAID 로 확정한 선결제만 보낸다. 실패해도 화면 복원에 영향을 주지 않는다.
 */
export async function reportPurchase(reservationId: string): Promise<void> {
    try {
        const summary = await getPurchaseSummary(reservationId);
        if (!summary) return;
        await trackPurchaseOnce({
            paymentId: summary.paymentId,
            amount: summary.amount,
            plan: Object.hasOwn(PLAN_INFO, summary.plan)
                ? (summary.plan as PlanCode)
                : undefined,
        });
    } catch (e) {
        console.error("[reservation] purchase 이벤트 전송 실패", e);
    }
}
