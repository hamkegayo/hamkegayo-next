# GA4 · Meta Pixel 이벤트 확인 가이드 (#336)

광고 집행 전에 전환 이벤트가 GA4 와 Meta 에 같은 기준으로 들어오는지 확인하는 절차다.
전송 코드는 `lib/analytics.ts`, 유입 경로 저장은 `lib/attribution.ts` 에 있다.

## 이벤트 기준표

| 단계                     | 시점                                 | GA4                                | Meta Pixel                     |
| ------------------------ | ------------------------------------ | ---------------------------------- | ------------------------------ |
| 서비스 소개 조회         | `/service` 진입                      | -                                  | ViewContent                    |
| 예약 시작                | 인트로 모달 "예약 시작하기" 클릭     | begin_checkout                     | InitiateCheckout               |
| 플랜 선택                | 플랜 선택                            | -                                  | AddToCart                      |
| 예약 신청 접수 (결제 전) | 예약 생성 성공 직후                  | generate_lead                      | Schedule + Lead                |
| 선결제 승인 완료         | 결제 후 `/reservation?pay=done` 복귀 | purchase                           | Purchase                       |
| 문의                     | 전화·카카오톡·이메일 링크 클릭       | contact (`method`, `location`)     | Contact (`method`, `location`) |
| 예약하기 CTA             | `/reservation` 으로 가는 버튼 클릭   | reservation_cta_click (`location`) | -                              |
| 회원가입                 | 가입 완료                            | sign_up                            | CompleteRegistration           |

- **적용일 기록**: `begin_checkout` 은 예전에 `/reservation` 진입에서 발생했고, 이제 인트로 클릭에서 발생한다.
  광고 보고서에서 전후를 비교할 때 이 적용일 전후로 기준이 바뀐다는 점을 참고한다.
- `contact` 의 `method` 는 `phone` / `kakao` / `email`, `location` 은 버튼 위치다
  (`home_hero`, `home_cta`, `opening_popup`, `service_faq`, `faq_cta`, `footer`, `phone_modal`, `mypage_support`, `refund_policy`, `review_consent`).
- `reservation_cta_click` 의 `location` 은 `header`, `mobile_nav`, `home_hero`, `home_how_to_use`, `home_cta`,
  `opening_popup`, `service_plans`, `service_faq`, `mypage_empty`, `mypage_coupons`, `mypage_support` 다.
- 이벤트 파라미터에는 개인정보·예약 상세를 넣지 않는다. 채널, 버튼 위치, 상품 코드(basic/plus), 금액 같은 비식별 값만 쓴다.

## 결제 완료 이벤트 (GA4 `purchase` / Pixel `Purchase`)

- **대상**: 예약 선결제(`payments.type = 'BASE'`, `status = 'PAID'`)만. 서버에서 본인 결제를 확인한 뒤 보낸다.
- **금액**: `value` 는 쿠폰·포인트 할인 후 실제 카드 결제액(`gross_amount - discount_amount`), `currency` 는 `KRW`.
- **파라미터**: GA4 는 `transaction_id`(결제 건 ID 의 SHA-256 해시)·`value`·`currency`·`items`, Pixel 은 `value`·`currency`·
  `content_name`·`content_ids`·`content_type` 이고 `eventID` 는 `transaction_id` 와 같은 해시다.
  원본 결제 건 ID 는 브라우저·Google·Meta 로 나가지 않는다. 개인정보·예약 상세는 넣지 않는다.
- **중복 방지**: 도구별로 Local Storage `hamkegayo:purchase-tracked:{gtag|fbq}:{결제 건 ID 해시}` 에 기록한다.
  동의를 거부·철회하면 이 기록을 지운다.
- **대기**: 결제창에서 돌아온 직후 스크립트가 늦으면 최대 8초 기다린다. 동의가 없거나 끝내 로드되지 않으면
  보내지 않고 기록도 남기지 않는다.

### 한계 (보고서를 볼 때 감안)

- 동의 거부·광고 차단, 결제 후 `/reservation` 으로 돌아오기 전 이탈(또는 로그인 세션 만료)로 **일부 누락**될 수 있다.
  복귀 직후 주소의 `pay=done` 이 지워지므로 그때 못 보낸 건은 다시 보내지 않는다.
- **취소·환불은 차감하지 않는다.** 광고 보고서의 전환 금액은 실제 매출과 다르다. 매출은 결제 원장을 기준으로 한다.
- **추가결제(`EXTENSION`, `/pay/result`)는 제외**한다.
- **적용일 비교 주의**: 이 이벤트가 운영에 배포되기 전 기간에는 `purchase` / `Purchase` 가 없다.
  전환 수·ROAS 는 적용일 이후 구간끼리 비교한다.

## 이벤트가 나가는 조건

아래를 **모두** 만족해야 전송된다. 하나라도 빠지면 아무것도 나가지 않는다(정상 동작).

1. **운영 도메인**: `hamkegayo.kr` 또는 `www.hamkegayo.kr`. 프리뷰·`*.vercel.app` 에서는 스크립트를 로드하지 않는다.
   로컬·프리뷰에서만 `.env.local` 에 `NEXT_PUBLIC_ANALYTICS_DEBUG=true` 를 넣어 검증하고, 확인 후 되돌린다.
2. **쿠키 배너에서 "동의"**: 거부하거나 선택하지 않으면 GA4·Pixel 스크립트도, 이벤트도, 유입 경로 저장도 없다.
3. `NEXT_PUBLIC_GA_MEASUREMENT_ID` · `NEXT_PUBLIC_META_PIXEL_ID` 환경 변수가 설정돼 있다.
4. **Meta Pixel 만 해당**: 주소에 내부 식별자가 없다. `rid` 같은 쿼리나 `/pay/[token]` ·
   `/mypage/reservations/[id]` 같은 경로, `/pay/result?code=` 에서는 Pixel 을 로드·전송하지 않는다(정상 동작).
   GA4 는 식별자를 지우거나 가린 주소로 전송한다. 기준은 `lib/analytics-url.ts` 에 있다.

## 내부 식별자 제거 확인

1. 동의한 창에서 `/faq?utm_source=meta&rid=test` 를 연다.
2. 개발자 도구 → Network 에서 GA4 `collect` 요청의 `dl` 에 `rid` 가 없고 `utm_source` 는 남아 있는지 확인한다.
3. 같은 화면에서 Meta 로 가는 `tr` 요청이 없어야 한다. `/faq?utm_source=meta` 를 열면 `PageView` 가 1회 나간다.
4. 그 창에서 메뉴로 다른 페이지(`/service` 등)로 이동하면 `PageView` 가 1회 더 나간다.

## Meta 이벤트 관리자 Test events 로 확인

1. Meta 이벤트 관리자 → 데이터 소스에서 Pixel 선택 → **Test events** 탭을 연다.
   "웹사이트에서 이벤트 테스트"의 URL 칸에 `https://hamkegayo.kr` 를 넣고 열면 테스트 코드가 붙은 창이 열린다
   (또는 일반 창에서 Test events 화면을 켜 둔 채 사이트를 연다).
2. 열린 사이트에서 **쿠키 배너의 "동의"** 를 누른다. 동의 전에는 이벤트가 보이지 않는다.
3. 아래 동작을 하고 Test events 에 이벤트가 뜨는지 본다.
    - 서비스 소개 페이지 열기 → `ViewContent`
    - 예약 화면에서 "예약 시작하기" → `InitiateCheckout`
    - 헤더·푸터·FAQ 의 전화·카카오톡·이메일 클릭 → `Contact` (이벤트 상세의 커스텀 파라미터에 `method`, `location`)
    - 예약 선결제 완료 → `Purchase` (`value` 가 카드 결제액과 같고 `currency` 가 `KRW`). 운영 도메인에서는 실제
      청구가 일어나므로 확인 후 환불하거나, 결제 테스트 키를 쓰는 로컬·프리뷰에서 디버그 모드로 확인한다.
      완료 화면을 새로고침해도 다시 뜨지 않아야 한다.
4. **Meta Pixel Helper** (Chrome 확장)로도 같은 이벤트가 보이는지 확인한다. 이벤트 ID(`eventID`)는 `Purchase` 만 결제 건 ID 의 SHA-256 해시로 고정이고, 나머지는 매번 달라야 한다.
5. 광고 차단 확장이 켜져 있으면 Test events 에 안 뜬다. 끄고 확인한다.

## GA4 DebugView 로 확인

1. GA4 → 관리 → DebugView 를 연다. 디버그 모드는 브라우저에 **Google Analytics Debugger** 확장을 켜면 된다.
2. 운영 도메인에서 동의 후 같은 동작을 한다. `begin_checkout`, `contact`(`method`/`location`),
   `reservation_cta_click`(`location`)를 확인한다.
   선결제를 마치면 `purchase` 가 1건 들어오고 `transaction_id`·`value`·`currency`·`items` 가 채워져야 한다.
3. 맞춤 측정기준으로 `method`·`location` 을 등록해야 보고서에서 필터할 수 있다
   (이벤트 범위 맞춤 측정기준, 이름은 그대로 `method` / `location`).

## 동의 거부 확인

1. 시크릿 창에서 운영 도메인을 열고 배너에서 **거부**한다.
2. Pixel Helper 에 Pixel 이 감지되지 않고, DebugView·Test events 에 아무 이벤트도 뜨지 않아야 한다.
3. 개발자 도구 → Application → Local Storage 에 `hamkegayo:first-touch` 키가 없어야 한다.

## 최초 유입 경로(UTM) 확인

1. 시크릿 창에서 `https://hamkegayo.kr/service?utm_source=meta&utm_medium=cpc&utm_campaign=test` 를 열고 **동의**한다.
   (이미 동의한 창이면 바로 열어도 된다. 배너에서 나중에 동의해도 URL 에 값이 남아 있으면 저장된다.)
2. Local Storage 의 `hamkegayo:first-touch` 에 `utm_*`, `fbclid`/`gclid`(있을 때), 랜딩 경로, 시각이 저장돼 있어야 한다.
3. 다른 페이지(`/faq` 등)를 거치거나 다른 UTM 링크를 열어도 값이 바뀌지 않아야 한다(first-touch, 브라우저 최대 90일).
4. 이 창에서 예약을 생성하면 관리자 → 예약 상세의 "최초 유입 경로" 에 같은 값이 표시된다.
   동의하지 않았거나 캠페인 링크로 들어오지 않은 예약은 "기록 없음" 이다.
   관리자 상세 화면은 신규 배정 방식(`admin_direct`) 예약에만 있다.
5. 캠페인 신호(`utm_*` · `fbclid` · `gclid`)가 있는 방문만 저장한다. 신호 없는 방문은 저장하지 않는다.
6. 예약에 연동한 값은 예약 생성 후 1년이 지나면 매일 크론(`reservation-attribution-purge`)이 비운다.
7. 비로그인 상태로 `/reservation?utm_...` 광고 링크에 들어오면 `/?blocked=auth` 로 돌려보내며 캠페인
   파라미터(`utm_*` 5종 · `fbclid` · `gclid`)는 유지한다. 이 경우 **랜딩 경로는 `/` 로 기록된다.**
8. 의도된 한계: 동의 전에는 아무것도 저장하지 않는다. 배너에 답하지 않고 다른 페이지로 이동한 뒤
   (또는 로그인 안내 창을 닫아 주소의 값이 사라진 뒤) 동의하면 최초 URL 의 UTM 은 저장되지 않는다.

## 동의 철회 시 삭제 확인

1. 위 절차로 값을 저장하고 예약을 만든 **로그인 상태**의 창에서 푸터의 "쿠키 설정" → **거부**를 누른다.
2. 페이지가 새로고침되고 Local Storage 의 `hamkegayo:first-touch` 키가 없어야 한다.
   `hamkegayo:purchase-tracked:` 로 시작하는 결제 전환 기록 키도 모두 없어야 한다.
3. 관리자 예약 상세의 "최초 유입 경로" 가 "기록 없음" 이어야 한다. 그 회원의 다른 예약도 마찬가지다.
4. 다른 회원의 예약 값은 그대로여야 한다.
5. **로그아웃 상태에서 거부하면 브라우저 저장분만 바로 지워진다.** Local Storage 에
   `hamkegayo:first-touch-clear-pending` 표시가 남고, 같은 브라우저에서 로그인해 페이지를 열거나 옮기면
   예약 값을 지우고 표시도 사라진다.
6. 삭제 요청이 실패하거나 3초를 넘기면 안내 토스트가 뜨고 같은 방식으로 다시 시도한다
   (개발자 도구에서 `clear_my_reservation_attribution` 요청을 차단해 확인할 수 있다).
