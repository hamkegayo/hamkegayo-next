"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import { Section } from "@/app/(user)/_components/home/section";
import { useReservationStore, PLAN_INFO } from "../_store/reservation-store";
import { createReservation } from "../_actions/reservation";
import { resumeReservation } from "../_actions/payment";
import { stepAfterRegistration, totalStepsFor } from "../_lib/flow-branch";
import { newReservationMatchingMode } from "@/lib/direct-assignment";
import { getReservationQuote } from "../_actions/quote";
import type { ReservationQuote } from "../_lib/quote.server";
import { formatMinutes, PAYMENT_DEADLINE_MIN } from "@/lib/pricing";
import { trackReservationComplete } from "@/lib/analytics";
import { readFirstTouchForReservation } from "@/lib/attribution";
import { isSelfRelation } from "@/lib/proxy-consent";
import {
    END_METHOD_LABEL,
    NOTIFY_TARGET_LABEL,
    TRANSPORT_LABEL,
    type EndMethodCode,
    type NotifyTargetCode,
    type TransportCode,
} from "@/lib/handover";
import { StepBand, StepNav } from "./step-band";
import type { OpeningCoupon } from "@/lib/opening-coupon";
import { OPENING_EVENT_CAPACITY } from "@/lib/opening-event";
import { couponDiscountFor, useCouponStatus } from "@/lib/opening-coupon-offer";

/**
 * STEP4 · 신청 내역 확인.
 *
 *  #54 이전에는 이 자리에서 카드 정보를 받았다. 결제는 파트너 선택 뒤(STEP7)로
 *  옮겼으므로 여기서는 **입력 없이 확인만** 한다.
 *  약관 제9조 ④ — 파트너를 고르고 선결제를 마친 시점에 예약이 확정된다.
 *
 *  "다음" 을 누르면 예약이 MATCHING 으로 등록되고 파트너 모집이 시작된다.
 *  이 시점에는 아직 결제가 없다 → 매칭에 실패해도 환불이 발생하지 않는다.
 */

const GENDER_LABEL: Record<string, string> = {
    female: "여성",
    male: "남성",
};

/** 읽기 전용 요약 필드 */
function Readonly({ label, value }: { label: string; value?: string }) {
    return (
        <div>
            <p className="text-foreground mb-2 text-sm font-semibold">
                {label}
            </p>
            <div className="border-border bg-background text-foreground min-h-11 rounded-lg border border-dashed px-3.5 py-2.5 text-sm">
                {value ? (
                    value
                ) : (
                    <span className="text-muted-foreground">-</span>
                )}
            </div>
        </div>
    );
}

/**
 * "쿠폰 적용 시 예상" 줄 (#282). 기존 예상 결제 금액은 그대로 두고 별도로만 보여준다.
 * AVAILABLE 일 때만 보이며 확정이 아니다.
 */
export function CouponEstimateRow({
    status,
    plan,
    amount,
}: {
    status: OpeningCoupon;
    plan: "basic" | "plus" | "";
    amount: number | null;
}) {
    if (status.state !== "AVAILABLE" || amount === null) return null;
    const discount = couponDiscountFor(status, plan);
    if (discount <= 0) return null;
    return (
        <div className="border-brand/30 bg-brand/5 rounded-lg border px-3 py-2.5 text-sm">
            <div className="flex items-center justify-between">
                <span className="text-brand font-semibold">
                    쿠폰 적용 시 예상
                </span>
                <span className="text-brand text-lg font-extrabold">
                    {Math.max(amount - discount, 0).toLocaleString()}원
                </span>
            </div>
            <p className="text-description-foreground mt-1 text-xs leading-relaxed">
                쿠폰 {discount.toLocaleString()}원 적용 가정이며 확정이
                아닙니다. 결제 완료·예약 확정 선착순 {OPENING_EVENT_CAPACITY}
                명에게 적용되고, 결제 단계에서 적용 여부를 선택합니다.
            </p>
        </div>
    );
}

export function StepReview() {
    const { data, patch, next, prev, goStep } = useReservationStore();
    // 신규 방식(#300)이면 파트너 지원 대기 없이 바로 결제로 간다. 실제 방식은 서버가 정해 응답에 담는다.
    const direct = newReservationMatchingMode() === "admin_direct";
    const totalSteps = totalStepsFor(
        direct ? "admin_direct" : data.matchingMode,
    );
    const router = useRouter();
    const plan = PLAN_INFO[data.plan || "basic"];
    const [agreed, setAgreed] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    // 예상비용 — 공휴일 판정이 서버에서만 가능해 서버 액션으로 받아온다(#46).
    const [quote, setQuote] = useState<ReservationQuote | null>(null);
    const couponStatus = useCouponStatus();
    const { plan: planCode, useDate, duration } = data;

    useEffect(() => {
        if (!useDate || !duration) return;

        let alive = true;
        getReservationQuote({
            plan: planCode || "basic",
            useDate,
            duration,
        }).then((q) => {
            if (alive) setQuote(q);
        });
        return () => {
            alive = false;
        };
    }, [planCode, useDate, duration]);

    const onSubmit = async () => {
        if (submitting) return;
        setSubmitting(true);
        try {
            // 최초 유입 경로(UTM) — 쿠키 동의한 방문자만 값이 있고, 아니면 null (#336)
            const res = await createReservation(
                data,
                readFirstTouchForReservation(),
            );
            if (!res.ok) {
                toast.error(res.message);
                if (res.reason === "auth") {
                    router.push("/login");
                } else if (res.reason === "unpaid") {
                    // 약관 제22조 ③ — 낼 곳으로 데려간다. 막기만 하면
                    // 어디서 결제하는지 알 수 없다.
                    router.push("/mypage");
                }
                return;
            }
            patch({
                reservationCode: res.code,
                reservationId: res.id,
                matchingMode: res.matchingMode,
            });
            // 서버가 성공을 반환한 직후에만 예약 신청 완료 이벤트 전송
            if (data.plan) trackReservationComplete(data.plan, quote?.amount);

            if (res.matchingMode === "admin_direct") {
                // 결제 화면이 쓰는 선결제 금액·포인트 잔액을 서버 값으로 채우고 바로 결제(STEP7)로 간다.
                const state = await resumeReservation(res.id);
                if (!state) {
                    toast.error(
                        "예약은 등록되었으나 결제 화면을 불러오지 못했습니다. 예약 현황에서 결제를 이어 주세요.",
                    );
                    router.push("/mypage");
                    return;
                }
                patch({
                    prepaidAmount: state.prepaidAmount,
                    pointBalance: state.pointBalance,
                    paymentDeadline: state.paymentDeadline,
                });
                goStep(stepAfterRegistration(res.matchingMode));
                return;
            }
            next();
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <>
            <StepBand
                index={4}
                totalSteps={totalSteps}
                title={
                    direct
                        ? "예약 신청을 확인해주세요."
                        : "매칭 신청을 확인해주세요."
                }
                subtitles={
                    direct
                        ? [
                              "신청 내역을 확인해주세요.",
                              "다음 단계에서 결제하시면 동행 파트너 확인이 시작됩니다.",
                          ]
                        : [
                              "신청 내역을 확인해주세요.",
                              "입력하신 정보를 바탕으로 추천된 파트너에게 매칭 요청이 전달됩니다.",
                          ]
                }
            />

            <Section>
                <div className="grid gap-6 lg:grid-cols-2">
                    {/* 좌측: 신청 내역 요약 */}
                    <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                        <h2 className="text-foreground text-lg font-bold">
                            신청 내역을 확인해주세요!
                        </h2>
                        <p className="text-brand mt-3 font-bold">
                            {plan.badge}
                        </p>

                        <p className="text-foreground mt-5 text-sm font-bold">
                            신청 내역
                        </p>
                        <div className="mt-3 grid gap-4 sm:grid-cols-2">
                            <Readonly
                                label="이용자 성함"
                                value={data.userName}
                            />
                            <Readonly
                                label="이용자 생년월일"
                                value={data.userBirth}
                            />
                            <Readonly
                                label="이용자 연락처"
                                value={data.userPhone}
                            />
                            <Readonly
                                label="이용자 성별"
                                value={GENDER_LABEL[data.userGender]}
                            />
                            <Readonly
                                label="예약된 진료/검사"
                                value={data.treatment}
                            />
                            <Readonly label="진료 목적" value={data.purpose} />
                            <Readonly
                                label="거동 상태"
                                value={data.mobilityStatus}
                            />
                            <Readonly
                                label="인지 상태"
                                value={data.cognitiveStatus}
                            />
                        </div>

                        <div className="mt-4">
                            <Readonly
                                label="동행시 주의해야 할 점"
                                value={data.cautions}
                            />
                        </div>

                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                            <Readonly label="이용 날짜" value={data.useDate} />
                            <Readonly
                                label="예상 소요시간"
                                value={data.duration}
                            />
                        </div>

                        <div className="mt-4 space-y-4">
                            <Readonly
                                label="파트너 출발지 도착 희망 시간"
                                value={data.arriveTime}
                            />
                            <Readonly
                                label="병원 진료 예약 시간"
                                value={data.reserveTime}
                            />
                            <Readonly
                                label="출발지 주소"
                                value={data.departAddress}
                            />
                            <Readonly label="병원" value={data.hospitalName} />
                            <Readonly
                                label="병원 주소"
                                value={data.hospitalAddress}
                            />
                            {/*
                              매뉴얼 1장이 업무 시작 조건으로 정한 항목이라
                              확인 화면에서도 빠지면 안 된다 (#77).
                            */}
                            <Readonly
                                label="병원까지 이동"
                                value={
                                    TRANSPORT_LABEL[
                                        data.transportTo as TransportCode
                                    ]
                                }
                            />
                            <Readonly
                                label="귀가수단"
                                value={
                                    TRANSPORT_LABEL[
                                        data.transportHome as TransportCode
                                    ]
                                }
                            />
                            <Readonly
                                label="종료 방식"
                                value={
                                    END_METHOD_LABEL[
                                        data.endMethod as EndMethodCode
                                    ]
                                }
                            />
                            {/* 독립 귀가로 바꿔도 입력값은 남아 있어 종료 방식으로 가린다 (#342) */}
                            {data.endMethod === "ADULT_HANDOVER" && (
                                <>
                                    {data.handoverName && (
                                        <Readonly
                                            label="인계자"
                                            value={`${data.handoverName}${
                                                data.handoverRelation
                                                    ? ` (${data.handoverRelation})`
                                                    : ""
                                            }${
                                                data.handoverPhone
                                                    ? ` · ${data.handoverPhone}`
                                                    : ""
                                            }`}
                                        />
                                    )}
                                    <Readonly
                                        label="인계 장소 및 상세 정보"
                                        value={data.handoverPlace}
                                    />
                                    {data.backupHandoverName && (
                                        <Readonly
                                            label="대체 인계자"
                                            value={`${data.backupHandoverName}${
                                                data.backupHandoverRelation
                                                    ? ` (${data.backupHandoverRelation})`
                                                    : ""
                                            }${
                                                data.backupHandoverPhone
                                                    ? ` · ${data.backupHandoverPhone}`
                                                    : ""
                                            }`}
                                        />
                                    )}
                                </>
                            )}
                            <Readonly
                                label="도착·진행상황 통보"
                                value={
                                    NOTIFY_TARGET_LABEL[
                                        data.notifyTarget as NotifyTargetCode
                                    ]
                                }
                            />
                            {/* 처리방침 제10조 ②·④ — 대리 예약은 보호자 체크로 동의 (#326) */}
                            {!isSelfRelation(data.relation) && (
                                <Readonly
                                    label="거동·인지 상태 제공 (보호자 동의)"
                                    value="동의"
                                />
                            )}
                            <Readonly
                                label="진료정보 보호자 전달"
                                value={
                                    data.shareMedicalInfo ? "동의" : "미동의"
                                }
                            />
                        </div>
                    </div>

                    {/* 우측: 예상 비용 + 안내 */}
                    <div className="space-y-6">
                        <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                            <h2 className="text-foreground text-lg font-bold">
                                예상 결제 금액
                            </h2>
                            <p className="bg-brand/5 text-description-foreground mt-3 rounded-lg px-3 py-2 text-xs leading-relaxed">
                                {direct ? (
                                    <>
                                        다음 단계에서 예상 이용요금을{" "}
                                        <span className="text-brand font-semibold">
                                            선결제
                                        </span>
                                        하시면 동행 파트너 확인이 시작됩니다.
                                    </>
                                ) : (
                                    <>
                                        지금은 결제하지 않습니다. 파트너를
                                        선택한 뒤{" "}
                                        <span className="text-brand font-semibold">
                                            {PAYMENT_DEADLINE_MIN}분 안에 결제
                                        </span>
                                        하시면 예약이 확정됩니다.
                                    </>
                                )}
                            </p>
                            <div className="border-border mt-4 space-y-2.5 border-b pb-4 text-sm">
                                <div className="text-muted-foreground flex items-center justify-between">
                                    <span>
                                        기본 이용요금
                                        {quote
                                            ? ` (${formatMinutes(quote.prepayMinutes)})`
                                            : ""}
                                    </span>
                                    <span className="text-foreground font-semibold">
                                        {quote
                                            ? `${quote.baseAmount.toLocaleString()}원`
                                            : "계산 중…"}
                                    </span>
                                </div>

                                {quote && quote.surchargeAmount > 0 && (
                                    <div className="text-muted-foreground flex items-center justify-between">
                                        <span>
                                            주말·공휴일 할증{" "}
                                            {quote.surchargeRate * 100}%
                                        </span>
                                        <span className="text-foreground font-semibold">
                                            +
                                            {quote.surchargeAmount.toLocaleString()}
                                            원
                                        </span>
                                    </div>
                                )}

                                <div className="flex items-center justify-between pt-1">
                                    <span className="text-foreground font-semibold">
                                        선결제 예상 금액
                                    </span>
                                    <span className="text-foreground text-lg font-extrabold">
                                        {quote
                                            ? `${quote.amount.toLocaleString()}원`
                                            : "-"}
                                    </span>
                                </div>

                                <CouponEstimateRow
                                    status={couponStatus}
                                    plan={data.plan}
                                    amount={quote ? quote.amount : null}
                                />

                                <p className="text-description-foreground text-xs leading-relaxed">
                                    시간당 {plan.price.toLocaleString()}원 ·
                                    최소 2시간분을 먼저 결제합니다. 서비스 종료
                                    후 실제 이용시간으로 정산하여 남으면 환불,
                                    모자라면 추가결제를 안내드립니다.
                                </p>
                            </div>

                            <p className="text-description-foreground mt-4 text-xs leading-relaxed">
                                결제는 카드·간편결제로 진행되며 카드 정보는
                                결제사가 직접 처리합니다. 저희는 카드 정보를
                                저장하지 않습니다.
                            </p>
                        </div>

                        {/* 서비스 안내문 */}
                        <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                            <h3 className="text-foreground font-bold">
                                서비스 안내문
                            </h3>
                            <div className="text-description-foreground mt-4 space-y-3 text-sm leading-relaxed">
                                <p>
                                    예약 확정을 위해 최소 2시간분의 이용요금을
                                    먼저 결제합니다. 서비스 종료 후 실제
                                    이용시간과 주말·공휴일 할증을 반영해 최종
                                    요금을 산정하며, 남는 금액은 환불하고 모자란
                                    금액은 추가결제를 안내드립니다.
                                </p>
                                <p>
                                    택시비와 진료비 등의 부가 비용은 고객님께서
                                    부담해주셔야 합니다.
                                </p>
                                {direct ? (
                                    <p>
                                        결제 후 동행 파트너를 확인해 24시간
                                        이내에 예약 진행 결과를 안내드립니다.
                                        파트너 배정이 완료되면 예약이 최종
                                        확정되며, 배정이 어려운 경우 결제하신
                                        금액은 전액 환불됩니다.
                                    </p>
                                ) : (
                                    <p>
                                        플랫폼 내 전문 인력 스스로 매칭 신청을
                                        검토하므로, 매칭 신청을 하시더라도 최종
                                        매칭에 실패할 가능성이 있음을
                                        알려드립니다. 매칭 전에는 결제가
                                        발생하지 않습니다.
                                    </p>
                                )}
                            </div>
                            <div className="bg-border my-5 h-px" />
                            <label className="flex items-center gap-2">
                                <Checkbox
                                    checked={agreed}
                                    onCheckedChange={(c) =>
                                        setAgreed(c === true)
                                    }
                                />
                                <span className="text-foreground text-sm font-medium">
                                    후불 결제 및 서비스 이용 안내를
                                    확인했습니다.
                                </span>
                            </label>
                        </div>
                    </div>
                </div>

                <StepNav
                    onPrev={prev}
                    nextType="button"
                    onNext={onSubmit}
                    nextLabel={
                        direct
                            ? submitting
                                ? "예약 신청 중…"
                                : "예약 신청하고 결제하기"
                            : submitting
                              ? "매칭 신청 중…"
                              : "매칭 신청하기"
                    }
                    nextDisabled={!agreed || submitting}
                />
            </Section>
        </>
    );
}
