import { kstDateTime } from "@/lib/format";

/**
 * 관리자 예약 상세 — 최초 유입 경로 (#336).
 *
 *  예약을 만든 방문자가 쿠키 배너에서 동의했을 때만 값이 있다(개인정보처리방침 제2조·제8조 ②).
 *  동의하지 않았거나 광고·캠페인 링크로 들어오지 않은 예약은 "기록 없음" 이다.
 *
 *  독립 컴포넌트다 — admin_get_direct_reservation 이 예약 JSON 에 합쳐 돌려주는
 *  reservation_attributions 의 first_touch_* 값만 읽는다. 상세 화면(direct-detail-view)·조회 모듈과 결합하지 않는다.
 */

type Row = [label: string, value: string | null];

function text(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value : null;
}

/** 표시할 행을 만든다. 값이 하나도 없으면 null (순수 함수 — 단위 테스트 대상) */
export function attributionRows(
    reservation: Record<string, unknown>,
): Row[] | null {
    const seen = text(reservation.first_touch_seen_at);
    const rows: Row[] = [
        ["utm_source", text(reservation.first_touch_utm_source)],
        ["utm_medium", text(reservation.first_touch_utm_medium)],
        ["utm_campaign", text(reservation.first_touch_utm_campaign)],
        ["utm_content", text(reservation.first_touch_utm_content)],
        ["utm_term", text(reservation.first_touch_utm_term)],
        ["fbclid", text(reservation.first_touch_fbclid)],
        ["gclid", text(reservation.first_touch_gclid)],
        ["최초 랜딩 경로", text(reservation.first_touch_landing_path)],
        ["최초 방문 시각", seen ? kstDateTime(seen) || seen : null],
    ];
    return rows.some(([, v]) => v !== null) ? rows : null;
}

export function AttributionSection({
    reservation,
}: {
    reservation: Record<string, unknown>;
}) {
    const rows = attributionRows(reservation);
    return (
        <section className="border-border bg-background mt-5 rounded-2xl border p-5 md:p-6">
            <h2 className="text-foreground text-lg font-bold">
                최초 유입 경로
            </h2>
            {rows ? (
                <dl className="divide-border mt-3 divide-y">
                    {rows.map(([label, value]) => (
                        <div
                            key={label}
                            className="grid gap-1 py-2.5 sm:grid-cols-[150px_1fr] sm:gap-4"
                        >
                            <dt className="text-muted-foreground text-sm font-semibold">
                                {label}
                            </dt>
                            <dd className="text-foreground text-sm font-bold break-all">
                                {value ?? "-"}
                            </dd>
                        </div>
                    ))}
                </dl>
            ) : (
                <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                    기록 없음 — 쿠키에 동의하지 않았거나 광고·캠페인 링크로
                    들어온 예약이 아닙니다.
                </p>
            )}
        </section>
    );
}
