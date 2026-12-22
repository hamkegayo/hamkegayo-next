# GA4 · Meta Pixel 이벤트 확인 가이드 (#336)

광고 집행 전에 전환 이벤트가 GA4 와 Meta 에 같은 기준으로 들어오는지 확인하는 절차다.
전송 코드는 `lib/analytics.ts`, 유입 경로 저장은 `lib/attribution.ts` 에 있다.

## 이벤트 기준표

| 단계                     | 시점                                         | GA4                                | Meta Pixel                     |
| ------------------------ | -------------------------------------------- | ---------------------------------- | ------------------------------ |
| 서비스 소개 조회         | `/service` 진입                              | -                                  | ViewContent                    |
| 예약 시작                | 인트로 모달 "예약 시작하기" 클릭             | begin_checkout                     | InitiateCheckout               |
| 플랜 선택                | 플랜 선택                                    | -                                  | AddToCart                      |
| 예약 신청 접수 (결제 전) | 예약 생성 성공 직후                          | generate_lead                      | Schedule + Lead                |
| 결제 완료                | NICEPAY 승인 후 예약 화면 복귀 (`?pay=done`) | purchase                           | Purchase                       |
| 문의                     | 전화·카카오톡·이메일 링크 클릭               | contact (`method`, `location`)     | Contact (`method`, `location`) |
| 예약하기 CTA             | `/reservation` 으로 가는 버튼 클릭           | reservation_cta_click (`location`) | -                              |
| 회원가입                 | 가입 완료                                    | sign_up                            | CompleteRegistration           |

- **적용일 기록**: `begin_checkout` 은 예전에 `/reservation` 진입에서 발생했고, 이제 인트로 클릭에서 발생한다.
  Purchase 는 이번에 새로 생겼다. 광고 보고서에서 전후를 비교할 때 이 적용일 전후로 기준이 바뀐다는 점을 참고한다.
- `contact` 의 `method` 는 `phone` / `kakao` / `email`, `location` 은 버튼 위치다
  (`home_hero`, `home_cta`, `opening_popup`, `service_faq`, `faq_cta`, `footer`, `phone_modal`, `mypage_support`, `refund_policy`, `review_consent`).
- `reservation_cta_click` 의 `location` 은 `header`, `mobile_nav`, `home_hero`, `home_how_to_use`, `home_cta`,
  `opening_popup`, `service_plans`, `service_faq`, `mypage_empty`, `mypage_coupons`, `mypage_support` 다.
- `purchase` / `Purchase` 의 금액은 PG 승인 금액(포인트·쿠폰 할인 후)이고, 결제 건당 1회만 나간다.
  새로고침·재방문으로 다시 나가지 않는다(브라우저 localStorage 의 전송 기록으로 막는다).
- 이벤트 파라미터에는 개인정보·예약 상세를 넣지 않는다. 채널, 버튼 위치, 상품 코드(basic/plus), 금액, 결제 건 ID 만 쓴다.

## 이벤트가 나가는 조건

아래를 **모두** 만족해야 전송된다. 하나라도 빠지면 아무것도 나가지 않는다(정상 동작).

1. **운영 도메인**: `hamkegayo.kr` 또는 `www.hamkegayo.kr`. 프리뷰·`*.vercel.app` 에서는 스크립트를 로드하지 않는다.
   로컬·프리뷰에서만 `.env.local` 에 `NEXT_PUBLIC_ANALYTICS_DEBUG=true` 를 넣어 검증하고, 확인 후 되돌린다.
2. **쿠키 배너에서 "동의"**: 거부하거나 선택하지 않으면 GA4·Pixel 스크립트도, 이벤트도, 유입 경로 저장도 없다.
3. `NEXT_PUBLIC_GA_MEASUREMENT_ID` · `NEXT_PUBLIC_META_PIXEL_ID` 환경 변수가 설정돼 있다.

## Meta 이벤트 관리자 Test events 로 확인

1. Meta 이벤트 관리자 → 데이터 소스에서 Pixel 선택 → **Test events** 탭을 연다.
   "웹사이트에서 이벤트 테스트"의 URL 칸에 `https://hamkegayo.kr` 를 넣고 열면 테스트 코드가 붙은 창이 열린다
   (또는 일반 창에서 Test events 화면을 켜 둔 채 사이트를 연다).
2. 열린 사이트에서 **쿠키 배너의 "동의"** 를 누른다. 동의 전에는 이벤트가 보이지 않는다.
3. 아래 동작을 하고 Test events 에 이벤트가 뜨는지 본다.
    - 서비스 소개 페이지 열기 → `ViewContent`
    - 예약 화면에서 "예약 시작하기" → `InitiateCheckout`
    - 헤더·푸터·FAQ 의 전화·카카오톡·이메일 클릭 → `Contact` (이벤트 상세의 커스텀 파라미터에 `method`, `location`)
    - 결제 후 복귀 → `Purchase` (`value` 가 실제 결제 금액, `currency` 가 `KRW`)
4. **Meta Pixel Helper** (Chrome 확장)로도 같은 이벤트가 보이는지 확인한다. 이벤트 ID(`eventID`)가 매번 달라야 한다.
5. 광고 차단 확장이 켜져 있으면 Test events 에 안 뜬다. 끄고 확인한다.

## GA4 DebugView 로 확인

1. GA4 → 관리 → DebugView 를 연다. 디버그 모드는 브라우저에 **Google Analytics Debugger** 확장을 켜면 된다.
2. 운영 도메인에서 동의 후 같은 동작을 한다. `begin_checkout`, `contact`(`method`/`location`),
   `reservation_cta_click`(`location`), `purchase`(`transaction_id`, `value`, `currency`)를 확인한다.
3. 맞춤 측정기준으로 `method`·`location` 을 등록해야 보고서에서 필터할 수 있다
   (이벤트 범위 맞춤 측정기준, 이름은 그대로 `method` / `location`).

## 동의 거부 확인

1. 시크릿 창에서 운영 도메인을 열고 배너에서 **거부**한다.
2. Pixel Helper 에 Pixel 이 감지되지 않고, DebugView·Test events 에 아무 이벤트도 뜨지 않아야 한다.
3. 개발자 도구 → Application → Local Storage 에 `hamkegayo:first-touch` 키가 없어야 한다.
   이미 동의한 상태에서 "쿠키 설정"으로 거부로 바꾸면 이 키도 함께 지워진다.

## 최초 유입 경로(UTM) 확인

1. 시크릿 창에서 `https://hamkegayo.kr/service?utm_source=meta&utm_medium=cpc&utm_campaign=test` 를 열고 **동의**한다.
   (이미 동의한 창이면 바로 열어도 된다. 배너에서 나중에 동의해도 URL 에 값이 남아 있으면 저장된다.)
2. Local Storage 의 `hamkegayo:first-touch` 에 `utm_*`, `fbclid`/`gclid`(있을 때), 랜딩 경로, 시각이 저장돼 있어야 한다.
3. 다른 페이지(`/faq` 등)를 거치거나 다른 UTM 링크를 열어도 값이 바뀌지 않아야 한다(first-touch, 90일 유지).
4. 이 창에서 예약을 생성하면 관리자 → 예약 상세의 "최초 유입 경로" 에 같은 값이 표시된다.
   동의하지 않았거나 캠페인 링크로 들어오지 않은 예약은 "기록 없음" 이다.
5. UTM 은 캠페인 신호(`utm_*` · `fbclid` · `gclid`)가 있는 방문만 저장한다. 신호 없는 방문은 저장하지 않는다.
