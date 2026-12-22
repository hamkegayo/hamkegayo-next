# GA4 · Meta Pixel 이벤트 확인 가이드 (#336)

광고 집행 전에 전환 이벤트가 GA4 와 Meta 에 같은 기준으로 들어오는지 확인하는 절차다.
전송 코드는 `lib/analytics.ts` 에 있다.

## 이벤트 기준표

| 단계                     | 시점                               | GA4                                | Meta Pixel                     |
| ------------------------ | ---------------------------------- | ---------------------------------- | ------------------------------ |
| 서비스 소개 조회         | `/service` 진입                    | -                                  | ViewContent                    |
| 예약 시작                | 인트로 모달 "예약 시작하기" 클릭   | begin_checkout                     | InitiateCheckout               |
| 플랜 선택                | 플랜 선택                          | -                                  | AddToCart                      |
| 예약 신청 접수 (결제 전) | 예약 생성 성공 직후                | generate_lead                      | Schedule + Lead                |
| 문의                     | 전화·카카오톡·이메일 링크 클릭     | contact (`method`, `location`)     | Contact (`method`, `location`) |
| 예약하기 CTA             | `/reservation` 으로 가는 버튼 클릭 | reservation_cta_click (`location`) | -                              |
| 회원가입                 | 가입 완료                          | sign_up                            | CompleteRegistration           |

- **적용일 기록**: `begin_checkout` 은 예전에 `/reservation` 진입에서 발생했고, 이제 인트로 클릭에서 발생한다.
  광고 보고서에서 전후를 비교할 때 이 적용일 전후로 기준이 바뀐다는 점을 참고한다.
- `contact` 의 `method` 는 `phone` / `kakao` / `email`, `location` 은 버튼 위치다
  (`home_hero`, `home_cta`, `opening_popup`, `service_faq`, `faq_cta`, `footer`, `phone_modal`, `mypage_support`, `refund_policy`, `review_consent`).
- `reservation_cta_click` 의 `location` 은 `header`, `mobile_nav`, `home_hero`, `home_how_to_use`, `home_cta`,
  `opening_popup`, `service_plans`, `service_faq`, `mypage_empty`, `mypage_coupons`, `mypage_support` 다.
- 이벤트 파라미터에는 개인정보·예약 상세를 넣지 않는다. 채널, 버튼 위치, 상품 코드(basic/plus), 금액 같은 비식별 값만 쓴다.

## 아직 도입하지 않은 항목 (보류)

아래는 이 코드에 **없다.** 확인 대상이 아니며, 도입 시 이 문서를 함께 갱신한다.

- **결제 완료 이벤트** (GA4 `purchase` / Pixel `Purchase`): 보류. 지금은 결제 완료 시점에 보내는 전환 이벤트가 없다.
- **최초 유입 경로(UTM·`fbclid`·`gclid`) 저장**: 개인정보처리방침 개정 후 별도로 진행한다. 지금은 저장하지 않는다.

## 이벤트가 나가는 조건

아래를 **모두** 만족해야 전송된다. 하나라도 빠지면 아무것도 나가지 않는다(정상 동작).

1. **운영 도메인**: `hamkegayo.kr` 또는 `www.hamkegayo.kr`. 프리뷰·`*.vercel.app` 에서는 스크립트를 로드하지 않는다.
   로컬·프리뷰에서만 `.env.local` 에 `NEXT_PUBLIC_ANALYTICS_DEBUG=true` 를 넣어 검증하고, 확인 후 되돌린다.
2. **쿠키 배너에서 "동의"**: 거부하거나 선택하지 않으면 GA4·Pixel 스크립트도, 이벤트도 없다.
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
4. **Meta Pixel Helper** (Chrome 확장)로도 같은 이벤트가 보이는지 확인한다. 이벤트 ID(`eventID`)가 매번 달라야 한다.
5. 광고 차단 확장이 켜져 있으면 Test events 에 안 뜬다. 끄고 확인한다.

## GA4 DebugView 로 확인

1. GA4 → 관리 → DebugView 를 연다. 디버그 모드는 브라우저에 **Google Analytics Debugger** 확장을 켜면 된다.
2. 운영 도메인에서 동의 후 같은 동작을 한다. `begin_checkout`, `contact`(`method`/`location`),
   `reservation_cta_click`(`location`)를 확인한다.
3. 맞춤 측정기준으로 `method`·`location` 을 등록해야 보고서에서 필터할 수 있다
   (이벤트 범위 맞춤 측정기준, 이름은 그대로 `method` / `location`).

## 동의 거부 확인

1. 시크릿 창에서 운영 도메인을 열고 배너에서 **거부**한다.
2. Pixel Helper 에 Pixel 이 감지되지 않고, DebugView·Test events 에 아무 이벤트도 뜨지 않아야 한다.
