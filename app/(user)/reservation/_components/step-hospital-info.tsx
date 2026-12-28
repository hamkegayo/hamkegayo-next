"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Search } from "lucide-react";
import {
    joinSelectedAddress,
    splitSelectedAddress,
} from "@/lib/selected-address";
import { zodResolver } from "@hookform/resolvers/zod";

import { Input } from "@/components/ui/input";
import { formatPhoneNumber, kstToday } from "@/lib/format";
import { maxAdvanceReservationDate } from "@/lib/reservation-window";
import { isAtLeastAgeOnDate, MIN_SERVICE_AGE_MESSAGE } from "@/lib/service-age";
import { SERVICE_HOURS_LABEL, isServiceBooking } from "@/lib/service-hours";
import { parseDurationMinutes } from "@/lib/pricing";
import { Section } from "@/app/(user)/_components/home/section";
import { useReservationStore } from "../_store/reservation-store";
import { step2Form, type Step2Values } from "../_lib/schema";
import { DURATION_OPTIONS, timeOptionsFor } from "../_lib/options";
import {
    END_METHOD_OPTIONS,
    HANDOVER_FAIL_WAIT_MIN,
    NO_SHOW_WAIT_MIN,
    TRANSPORT_OPTIONS,
} from "@/lib/handover";
import { RELATION_OPTIONS } from "../_lib/options";
import { StepBand, StepNav } from "./step-band";
import { UrgentCallNotice } from "./urgent-call-notice";
import { newReservationMatchingMode } from "@/lib/direct-assignment";
import { totalStepsFor } from "../_lib/flow-branch";
import {
    FieldError,
    FieldLabel,
    NativeSelect,
    focusFieldById,
    focusFirstErrorField,
} from "./fields";

const STEP2_FIELD_ORDER = [
    "useDate",
    "arriveTime",
    "reserveTime",
    "duration",
    "departAddress",
    "hospitalName",
    "hospitalAddress",
    "transportTo",
    "transportHome",
    "endMethod",
    "handoverName",
    "handoverRelation",
    "handoverPhone",
    "handoverPlace",
] as const;
import { AddressSearchModal } from "./address-search-modal";
import { addressSearchEnabled } from "../_actions/address";
import type { SignedAddressResult } from "../_actions/address";

type AddressTarget = "depart" | "hospital";

export function StepHospitalInfo() {
    const { data, patch, next, prev } = useReservationStore();
    const totalSteps = totalStepsFor(
        data.matchingMode === "admin_direct"
            ? "admin_direct"
            : newReservationMatchingMode(),
    );

    const {
        register,
        handleSubmit,
        clearErrors,
        control,
        setError,
        setValue,
        getValues,
        formState: { errors },
    } = useForm<Step2Values>({
        resolver: zodResolver(step2Form),
        mode: "onSubmit",
        reValidateMode: "onSubmit",
        shouldFocusError: false,
        defaultValues: {
            useDate: data.useDate,
            arriveTime: data.arriveTime,
            reserveTime: data.reserveTime,
            duration: data.duration,
            departAddress: data.departAddress,
            departRegionCode: data.departRegionCode,
            departRegionToken: data.departRegionToken,
            departRegionBase: data.departRegionBase,
            hospitalName: data.hospitalName,
            hospitalAddress: data.hospitalAddress,
            hospitalRegionCode: data.hospitalRegionCode,
            hospitalRegionToken: data.hospitalRegionToken,
            hospitalRegionBase: data.hospitalRegionBase,
            transportTo: data.transportTo as never,
            transportHome: data.transportHome as never,
            endMethod: data.endMethod as never,
            handoverName: data.handoverName,
            handoverRelation: data.handoverRelation,
            handoverPhone: data.handoverPhone,
            handoverPlace: data.handoverPlace,
            backupHandoverName: data.backupHandoverName,
            backupHandoverRelation: data.backupHandoverRelation,
            backupHandoverPhone: data.backupHandoverPhone,
        },
    });

    // 종료방식이 성인 인계일 때만 인계자 입력을 띄운다. 독립 귀가를 고르면
    // 입력 6개가 통째로 사라져 폼이 짧아진다.
    const endMethod = useWatch({ control, name: "endMethod" });

    /*
     * 지난 시각은 아예 고를 수 없게 한다.
     *
     *  고를 수 있게 두면 예약이 만들어지고 화면은 "매칭 진행 중" 을
     *  보여주는데, 정기 배치가 곧바로 취소한다. 파트너 목록을 여는
     *  순간에도 만료 정리가 돌아서 파트너에게는 아무것도 보이지 않는다.
     */
    const useDate = useWatch({ control, name: "useDate" });
    const arriveTime = useWatch({ control, name: "arriveTime" });
    const reserveTime = useWatch({ control, name: "reserveTime" });
    const duration = useWatch({ control, name: "duration" });
    const timeOptions = timeOptionsFor(useDate ?? "");
    const noSlotToday =
        Boolean(useDate) &&
        !timeOptions.some((time) =>
            isServiceBooking(time, parseDurationMinutes(duration ?? "") ?? 120),
        );
    const needsHandover = endMethod === "ADULT_HANDOVER";

    // 검색 기본 주소는 읽기 전용이며 상세주소만 별도로 편집한다 (#278).
    const [searchEnabled, setSearchEnabled] = useState<boolean | null>(null);
    const [searchTarget, setSearchTarget] = useState<AddressTarget | null>(
        null,
    );
    const [addresses, setAddresses] = useState(() => ({
        depart: splitSelectedAddress(data.departAddress, data.departRegionBase),
        hospital: splitSelectedAddress(
            data.hospitalAddress,
            data.hospitalRegionBase,
        ),
    }));
    useEffect(() => {
        let alive = true;
        addressSearchEnabled()
            .then((on) => {
                if (alive) setSearchEnabled(on);
            })
            .catch(() => {
                if (alive) setSearchEnabled(false);
            });
        return () => {
            alive = false;
        };
    }, []);

    const codeField = {
        depart: "departRegionCode",
        hospital: "hospitalRegionCode",
    } as const;
    // 서버 서명과 서명한 기준 주소. 예약 저장 때 서버가 이것으로 주소·코드 결합을 검증한다 (#232 리뷰).
    const tokenField = {
        depart: "departRegionToken",
        hospital: "hospitalRegionToken",
    } as const;
    const baseField = {
        depart: "departRegionBase",
        hospital: "hospitalRegionBase",
    } as const;
    const addressField = {
        depart: "departAddress",
        hospital: "hospitalAddress",
    } as const;

    const applyAddress = (target: AddressTarget, a: SignedAddressResult) => {
        setAddresses((previous) => ({
            ...previous,
            [target]: { base: a.roadAddr, detail: "" },
        }));
        setValue(addressField[target], a.roadAddr);
        setValue(codeField[target], a.token ? a.regionCode : "");
        setValue(tokenField[target], a.token ?? "");
        setValue(baseField[target], a.token ? a.roadAddr : "");
        clearErrors(addressField[target]);
        if (
            target === "hospital" &&
            a.buildingName &&
            !getValues("hospitalName")?.trim()
        ) {
            setValue("hospitalName", a.buildingName);
            clearErrors("hospitalName");
        }
        setSearchTarget(null);
        setTimeout(
            () => document.getElementById(`${target}AddressDetail`)?.focus(),
            0,
        );
    };

    const searchButton = (target: AddressTarget) => {
        const field = addressField[target];
        return (
            <button
                id={`${target}AddressSearch`}
                type="button"
                disabled={!searchEnabled}
                onClick={() => setSearchTarget(target)}
                aria-describedby={errors[field] ? `${field}-error` : undefined}
                className="border-brand bg-background text-brand hover:bg-brand/5 inline-flex h-11 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-3.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            >
                <Search className="size-4" />
                주소 검색
            </button>
        );
    };
    const addressInput = (target: AddressTarget) => {
        const field = addressField[target];
        const errorId = `${field}-error`;
        const hasError = !!errors[field];
        return (
            <>
                <div className="flex gap-2">
                    <Input
                        id={field}
                        value={addresses[target].base}
                        readOnly
                        placeholder="주소 검색으로 선택해 주세요"
                        aria-invalid={hasError}
                        aria-describedby={hasError ? errorId : undefined}
                        className="bg-muted"
                    />
                    {searchButton(target)}
                </div>
                <input type="hidden" {...register(field)} />
                <FieldError id={errorId}>{errors[field]?.message}</FieldError>
                {/* 다른 항목과 같은 라벨·간격 규칙을 쓴다 (라벨 아래 8px, 항목 사이 안내 6px). */}
                <div className="mt-4">
                    <FieldLabel htmlFor={`${target}AddressDetail`}>
                        상세주소 (선택)
                    </FieldLabel>
                    <Input
                        id={`${target}AddressDetail`}
                        value={addresses[target].detail}
                        disabled={!addresses[target].base}
                        maxLength={200}
                        placeholder="동·호수, 층, 만남 장소 등"
                        onChange={(event) => {
                            const detail = event.target.value;
                            setAddresses((previous) => ({
                                ...previous,
                                [target]: { ...previous[target], detail },
                            }));
                            setValue(
                                field,
                                joinSelectedAddress(
                                    addresses[target].base,
                                    detail,
                                ),
                            );
                            clearErrors(field);
                        }}
                    />
                </div>
                <p className="text-description-foreground mt-1.5 text-xs leading-relaxed">
                    기본 주소는 검색으로만 변경할 수 있습니다. 동·호수는
                    상세주소에 입력해 주세요.
                </p>
                {searchEnabled === false && (
                    <p
                        role="alert"
                        className="text-destructive mt-1.5 text-sm leading-relaxed"
                    >
                        주소 검색을 이용할 수 없습니다. 잠시 후 다시 시도하거나
                        고객센터로 문의해 주세요.
                    </p>
                )}
            </>
        );
    };

    const onSubmit = (v: Step2Values) => {
        for (const target of ["depart", "hospital"] as const) {
            if (!v[baseField[target]] || !v[tokenField[target]]) {
                setError(addressField[target], {
                    type: "validate",
                    message: "주소 검색으로 기본 주소를 선택해 주세요.",
                });
                focusFieldById(
                    searchEnabled
                        ? `${target}AddressSearch`
                        : addressField[target],
                );
                return;
            }
        }
        if (!isAtLeastAgeOnDate(data.userBirth, v.useDate)) {
            setError("useDate", {
                type: "validate",
                message: MIN_SERVICE_AGE_MESSAGE,
            });
            focusFieldById("useDate");
            return;
        }

        patch(v);
        next();
    };

    return (
        <>
            <StepBand
                index={2}
                totalSteps={totalSteps}
                title="병원 정보를 입력해주세요."
                subtitles={[
                    "방문하실 병원 정보를 입력해주세요.",
                    "입력한 정보를 바탕으로 적합한 파트너를 추천해드립니다.",
                ]}
            />

            <Section>
                <form
                    onSubmit={handleSubmit(onSubmit, (errs) =>
                        focusFirstErrorField(
                            STEP2_FIELD_ORDER,
                            errs,
                            searchEnabled
                                ? {
                                      departAddress: "departAddressSearch",
                                      hospitalAddress: "hospitalAddressSearch",
                                  }
                                : undefined,
                        ),
                    )}
                    noValidate
                    className="mx-auto max-w-3xl space-y-6"
                >
                    <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                        <h2 className="text-foreground text-lg font-bold">
                            병원 및 일정 정보
                        </h2>
                        <p className="text-description-foreground mt-2 text-sm leading-relaxed">
                            서비스 제공시간: {SERVICE_HOURS_LABEL}
                            <br />
                            예상 종료는 19시 이내여야 합니다. 2시간 예약의
                            마지막 도착 시간은 17시입니다.
                        </p>

                        <div className="mt-5 space-y-5">
                            <div>
                                <FieldLabel htmlFor="useDate" required>
                                    이용 날짜
                                </FieldLabel>
                                <Input
                                    id="useDate"
                                    type="date"
                                    min={kstToday()}
                                    max={maxAdvanceReservationDate()}
                                    className="cursor-pointer"
                                    onClick={(e) =>
                                        e.currentTarget.showPicker?.()
                                    }
                                    aria-invalid={!!errors.useDate}
                                    aria-describedby={
                                        errors.useDate
                                            ? "useDate-error"
                                            : undefined
                                    }
                                    {...register("useDate", {
                                        onChange: () =>
                                            errors.useDate &&
                                            clearErrors("useDate"),
                                    })}
                                />
                                <FieldError id="useDate-error">
                                    {errors.useDate?.message}
                                </FieldError>
                                <p className="text-description-foreground mt-1.5 text-xs leading-relaxed">
                                    PG사 기준에 따라 오늘을 1일째로 계산해 60일
                                    이내 날짜만 예약할 수 있습니다.
                                </p>
                                {noSlotToday && (
                                    <p className="text-description-foreground mt-1.5 text-xs leading-relaxed">
                                        오늘은 예약 가능한 시간이 지났습니다.
                                        다른 날짜를 선택해 주세요.
                                    </p>
                                )}
                            </div>

                            <div>
                                <FieldLabel htmlFor="arriveTime" required>
                                    파트너의 출발지 도착 희망 시간
                                </FieldLabel>
                                <NativeSelect
                                    id="arriveTime"
                                    aria-invalid={!!errors.arriveTime}
                                    aria-describedby={
                                        errors.arriveTime
                                            ? "arriveTime-error"
                                            : undefined
                                    }
                                    {...register("arriveTime", {
                                        onChange: () =>
                                            errors.arriveTime &&
                                            clearErrors("arriveTime"),
                                    })}
                                >
                                    <option value="">시간을 선택하세요</option>
                                    {timeOptions.map((t) => (
                                        <option
                                            key={t}
                                            value={t}
                                            disabled={
                                                !isServiceBooking(
                                                    t,
                                                    parseDurationMinutes(
                                                        duration ?? "",
                                                    ) ?? 120,
                                                )
                                            }
                                        >
                                            {t}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="arriveTime-error">
                                    {errors.arriveTime?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="reserveTime" required>
                                    병원 진료 예약 시간
                                </FieldLabel>
                                <NativeSelect
                                    id="reserveTime"
                                    aria-invalid={!!errors.reserveTime}
                                    aria-describedby={
                                        errors.reserveTime
                                            ? "reserveTime-error"
                                            : undefined
                                    }
                                    {...register("reserveTime", {
                                        onChange: () =>
                                            errors.reserveTime &&
                                            clearErrors("reserveTime"),
                                    })}
                                >
                                    <option value="">시간을 선택하세요</option>
                                    {timeOptions.map((t) => (
                                        <option key={t} value={t}>
                                            {t}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="reserveTime-error">
                                    {errors.reserveTime?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="duration" required>
                                    예상 소요 시간
                                </FieldLabel>
                                <NativeSelect
                                    id="duration"
                                    aria-invalid={!!errors.duration}
                                    aria-describedby={
                                        errors.duration
                                            ? "duration-error"
                                            : undefined
                                    }
                                    {...register("duration", {
                                        onChange: () =>
                                            errors.duration &&
                                            clearErrors("duration"),
                                    })}
                                >
                                    <option value="">시간을 선택하세요</option>
                                    {DURATION_OPTIONS.map((d) => (
                                        <option
                                            key={d}
                                            value={d}
                                            disabled={
                                                Boolean(arriveTime) &&
                                                !isServiceBooking(
                                                    arriveTime ?? "",
                                                    parseDurationMinutes(d) ??
                                                        0,
                                                )
                                            }
                                        >
                                            {d}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="duration-error">
                                    {errors.duration?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="departAddress" required>
                                    출발지 주소 (자택, 터미널, 지하철 역 등)
                                </FieldLabel>
                                {addressInput("depart")}
                            </div>

                            <div>
                                {/* 병원명은 매칭 전 파트너에게 제공된다 (처리방침 제5조 ②) */}
                                <FieldLabel htmlFor="hospitalName" required>
                                    병원 이름
                                </FieldLabel>
                                <Input
                                    id="hospitalName"
                                    placeholder="세브란스병원"
                                    aria-invalid={!!errors.hospitalName}
                                    aria-describedby={
                                        errors.hospitalName
                                            ? "hospitalName-error"
                                            : undefined
                                    }
                                    {...register("hospitalName", {
                                        onChange: () =>
                                            errors.hospitalName &&
                                            clearErrors("hospitalName"),
                                    })}
                                />
                                <FieldError id="hospitalName-error">
                                    {errors.hospitalName?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="hospitalAddress" required>
                                    병원 주소
                                </FieldLabel>
                                {addressInput("hospital")}
                            </div>
                        </div>
                    </div>

                    {/*
                      이동·귀가·종료방식 — 매뉴얼 1장이 업무 시작 조건으로
                      정한 항목이다. 이 셋이 비어 있으면 파트너는 업무를
                      시작하지 않는다.
                    */}
                    <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                        <h2 className="text-foreground text-lg font-bold">
                            이동 및 귀가
                        </h2>
                        <p className="text-description-foreground mt-1.5 text-sm">
                            파트너는 개인 차량으로 이용자를 모시거나
                            이용자·보호자 차량을 대신 운전하지 않습니다.
                        </p>

                        <div className="mt-5 space-y-5">
                            <div>
                                <FieldLabel htmlFor="transportTo" required>
                                    병원까지 이동수단
                                </FieldLabel>
                                <NativeSelect
                                    id="transportTo"
                                    aria-invalid={!!errors.transportTo}
                                    aria-describedby={
                                        errors.transportTo
                                            ? "transportTo-error"
                                            : undefined
                                    }
                                    {...register("transportTo", {
                                        onChange: () =>
                                            errors.transportTo &&
                                            clearErrors("transportTo"),
                                    })}
                                >
                                    <option value="">선택하세요</option>
                                    {TRANSPORT_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>
                                            {o.label}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="transportTo-error">
                                    {errors.transportTo?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="transportHome" required>
                                    귀가수단
                                </FieldLabel>
                                <NativeSelect
                                    id="transportHome"
                                    aria-invalid={!!errors.transportHome}
                                    aria-describedby={
                                        errors.transportHome
                                            ? "transportHome-error"
                                            : undefined
                                    }
                                    {...register("transportHome", {
                                        onChange: () =>
                                            errors.transportHome &&
                                            clearErrors("transportHome"),
                                    })}
                                >
                                    <option value="">선택하세요</option>
                                    {TRANSPORT_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>
                                            {o.label}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="transportHome-error">
                                    {errors.transportHome?.message}
                                </FieldError>
                            </div>

                            <div>
                                <FieldLabel htmlFor="endMethod" required>
                                    종료 방식
                                </FieldLabel>
                                <NativeSelect
                                    id="endMethod"
                                    aria-invalid={!!errors.endMethod}
                                    aria-describedby={
                                        errors.endMethod
                                            ? "endMethod-error"
                                            : undefined
                                    }
                                    {...register("endMethod", {
                                        onChange: (e) => {
                                            if (errors.endMethod) {
                                                clearErrors("endMethod");
                                            }
                                            if (
                                                e.target.value ===
                                                "ADULT_HANDOVER"
                                            ) {
                                                setTimeout(
                                                    () =>
                                                        focusFieldById(
                                                            "handoverName",
                                                        ),
                                                    0,
                                                );
                                            }
                                        },
                                    })}
                                >
                                    <option value="">선택하세요</option>
                                    {END_METHOD_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>
                                            {o.label}
                                        </option>
                                    ))}
                                </NativeSelect>
                                <FieldError id="endMethod-error">
                                    {errors.endMethod?.message}
                                </FieldError>
                            </div>
                        </div>
                    </div>

                    {needsHandover && (
                        <div className="bg-panel-muted rounded-2xl p-6 md:p-8">
                            <h2 className="text-foreground text-lg font-bold">
                                인계자 정보
                            </h2>
                            <p className="text-description-foreground mt-1.5 text-sm">
                                파트너가 이용자를 직접 인계할 분입니다. 현장에서
                                성함·관계·연락처를 대조한 뒤 인계합니다.
                            </p>

                            <div className="mt-5 grid gap-5 md:grid-cols-2">
                                <div>
                                    <FieldLabel htmlFor="handoverName" required>
                                        인계자 성함
                                    </FieldLabel>
                                    <Input
                                        id="handoverName"
                                        placeholder="홍길동"
                                        aria-invalid={!!errors.handoverName}
                                        aria-describedby={
                                            errors.handoverName
                                                ? "handoverName-error"
                                                : undefined
                                        }
                                        {...register("handoverName", {
                                            onChange: () =>
                                                errors.handoverName &&
                                                clearErrors("handoverName"),
                                        })}
                                    />
                                    <FieldError id="handoverName-error">
                                        {errors.handoverName?.message}
                                    </FieldError>
                                </div>

                                <div>
                                    <FieldLabel
                                        htmlFor="handoverRelation"
                                        required
                                    >
                                        이용자와의 관계
                                    </FieldLabel>
                                    <NativeSelect
                                        id="handoverRelation"
                                        aria-invalid={!!errors.handoverRelation}
                                        aria-describedby={
                                            errors.handoverRelation
                                                ? "handoverRelation-error"
                                                : undefined
                                        }
                                        {...register("handoverRelation", {
                                            onChange: () =>
                                                errors.handoverRelation &&
                                                clearErrors("handoverRelation"),
                                        })}
                                    >
                                        <option value="">선택하세요</option>
                                        {RELATION_OPTIONS.map((r) => (
                                            <option key={r} value={r}>
                                                {r}
                                            </option>
                                        ))}
                                    </NativeSelect>
                                    <FieldError id="handoverRelation-error">
                                        {errors.handoverRelation?.message}
                                    </FieldError>
                                </div>

                                <div className="md:col-span-2">
                                    <FieldLabel
                                        htmlFor="handoverPhone"
                                        required
                                    >
                                        인계자 연락처
                                    </FieldLabel>
                                    <Input
                                        id="handoverPhone"
                                        inputMode="numeric"
                                        placeholder="010-1234-5678"
                                        aria-invalid={!!errors.handoverPhone}
                                        aria-describedby={
                                            errors.handoverPhone
                                                ? "handoverPhone-error"
                                                : undefined
                                        }
                                        {...register("handoverPhone", {
                                            onChange: (e) => {
                                                setValue(
                                                    "handoverPhone",
                                                    formatPhoneNumber(
                                                        e.target.value,
                                                    ),
                                                );
                                                if (errors.handoverPhone)
                                                    clearErrors(
                                                        "handoverPhone",
                                                    );
                                            },
                                        })}
                                    />
                                    <FieldError id="handoverPhone-error">
                                        {errors.handoverPhone?.message}
                                    </FieldError>
                                </div>

                                <div className="md:col-span-2">
                                    <FieldLabel
                                        htmlFor="handoverPlace"
                                        required
                                    >
                                        인계 장소 및 상세 정보
                                    </FieldLabel>
                                    <Input
                                        id="handoverPlace"
                                        maxLength={300}
                                        placeholder="자택 101동 1층 현관 앞"
                                        aria-invalid={!!errors.handoverPlace}
                                        aria-describedby={
                                            errors.handoverPlace
                                                ? "handoverPlace-error"
                                                : undefined
                                        }
                                        {...register("handoverPlace", {
                                            onChange: () =>
                                                errors.handoverPlace &&
                                                clearErrors("handoverPlace"),
                                        })}
                                    />
                                    <FieldError id="handoverPlace-error">
                                        {errors.handoverPlace?.message}
                                    </FieldError>
                                </div>
                            </div>

                            {/*
                              대응카드 18 — 인계자가 오지 않으면 등록된 대체
                              인계자에게 순서대로 연락한다. "등록되어 있으면"
                              이라 조건부로 쓰고 있어 선택 입력이다.
                            */}
                            <div className="border-border mt-6 border-t pt-6">
                                <p className="text-foreground text-sm font-semibold">
                                    대체 인계자{" "}
                                    <span className="text-muted-foreground font-normal">
                                        (선택)
                                    </span>
                                </p>
                                <p className="text-description-foreground mt-1 text-sm">
                                    인계자와 연락이 닿지 않을 때 다음으로
                                    연락드립니다.
                                </p>

                                <div className="mt-4 grid gap-5 md:grid-cols-2">
                                    <div>
                                        <FieldLabel htmlFor="backupHandoverName">
                                            성함
                                        </FieldLabel>
                                        <Input
                                            id="backupHandoverName"
                                            placeholder="홍길순"
                                            {...register("backupHandoverName")}
                                        />
                                    </div>

                                    <div>
                                        <FieldLabel htmlFor="backupHandoverRelation">
                                            이용자와의 관계
                                        </FieldLabel>
                                        <NativeSelect
                                            id="backupHandoverRelation"
                                            {...register(
                                                "backupHandoverRelation",
                                            )}
                                        >
                                            <option value="">선택하세요</option>
                                            {RELATION_OPTIONS.map((r) => (
                                                <option key={r} value={r}>
                                                    {r}
                                                </option>
                                            ))}
                                        </NativeSelect>
                                    </div>

                                    <div className="md:col-span-2">
                                        <FieldLabel htmlFor="backupHandoverPhone">
                                            연락처
                                        </FieldLabel>
                                        <Input
                                            id="backupHandoverPhone"
                                            inputMode="numeric"
                                            placeholder="010-1234-5678"
                                            {...register(
                                                "backupHandoverPhone",
                                                {
                                                    onChange: (e) =>
                                                        setValue(
                                                            "backupHandoverPhone",
                                                            formatPhoneNumber(
                                                                e.target.value,
                                                            ),
                                                        ),
                                                },
                                            )}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/*
                              대기 기준은 예약별로 받지 않는다 —
                              미도착은 약관 제15조 ③④ 가, 인계 실패는 회사 정책이
                              정한다. 고객이 알아야 하므로 표시만 한다.
                            */}
                            <p className="text-description-foreground mt-6 text-xs leading-relaxed">
                                인계자가 오지 않으면 파트너는{" "}
                                {HANDOVER_FAIL_WAIT_MIN}분간 이용자 곁에서
                                기다린 뒤 종료합니다. 이용자가 약속 장소에
                                나오지 않는 경우에는 예약시각부터{" "}
                                {NO_SHOW_WAIT_MIN}분간 기다립니다.
                            </p>
                        </div>
                    )}

                    {/* 급한 예약 전화 상담 안내 (#300) — 24시간 미만이면 강조하되 입력·결제는 막지 않는다 */}
                    {newReservationMatchingMode() === "admin_direct" && (
                        <div className="mt-6">
                            <UrgentCallNotice
                                useDate={useDate ?? ""}
                                time={arriveTime || reserveTime || ""}
                            />
                        </div>
                    )}

                    <StepNav onPrev={prev} />
                    {searchTarget && (
                        <AddressSearchModal
                            title={
                                searchTarget === "depart"
                                    ? "출발지 주소 검색"
                                    : "병원 주소 검색"
                            }
                            onClose={() => setSearchTarget(null)}
                            onSelect={(a) => applyAddress(searchTarget, a)}
                        />
                    )}
                </form>
            </Section>
        </>
    );
}
