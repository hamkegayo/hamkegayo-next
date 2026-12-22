import { COMPANY } from "@/lib/legal/company";
import { ContactLink } from "@/components/contact/contact-link";

export default function PartnerEvidenceNoticePage() {
    return (
        <main className="mx-auto max-w-3xl space-y-5 px-6 py-12">
            <h1 className="text-2xl font-bold">
                파트너 자격·경력 증빙 수집 안내
            </h1>
            <p>
                자격 및 의료기관·병원동행 근무 경력을 심사하고 허위 등록을
                방지하기 위해 제출 정보를 처리합니다.
            </p>
            <p>
                수집 항목: 자격 종류·자격/면허번호·취득일·발급기관, 경력
                유형·기관·직무·근무기간·재직 여부, 증빙 파일과 파일명·크기.
                파트너 생년월일은 새로 수집하지 않습니다.
            </p>
            <p>
                비공개 증빙 원본은 파트너 본인과 권한 있는 심사/전체 관리자만
                열람합니다. 고객에게 원본을 공개하지 않습니다. 검증된 자격·경력
                메타정보는 별도 선택 공개 동의와 예약 관계 조건에 따릅니다.
            </p>
            <p>
                증빙 원본은 심사 중 보관하고 최초 심사 결과 통지 후 30일간
                이의신청 처리를 위해 보관합니다. 기간이 끝나면 파기하며, 기간 내
                접수한 이의신청이 진행 중인 경우 필요한 자료만 처리 종료까지
                보관한 후 파기합니다. 인증된 자격·경력 정보와 인증 상태는 원본
                파기와 별도로 파트너 활동 중 필요한 기간 유지합니다.
            </p>
            <p>
                이의신청은 My 프로필의 해당 자료에서 접수하거나 아래 문의처로
                연락해 주세요. 자료 또는 계정 삭제 시 파일은 파기 대기 목록에
                등록하며, 저장에 연결되지 않은 파일은 하루 뒤 파기 대상입니다.
                이의신청과 열람·정정·삭제·동의 철회 요청은 이메일{" "}
                <ContactLink
                    href={`mailto:${COMPANY.email}`}
                    location="partner_evidence_notice"
                    className="underline"
                >
                    {COMPANY.email}
                </ContactLink>{" "}
                또는{" "}
                <ContactLink
                    href={COMPANY.kakaoUrl}
                    location="partner_evidence_notice"
                    className="underline"
                >
                    카카오톡 채널({COMPANY.kakao})
                </ContactLink>
                로 접수할 수 있습니다.
            </p>
            <p>
                주민등록번호 뒷자리·주소는 가리고 환자·이용자 정보를 제출하지
                마세요. 증빙 없이는 해당 자격·경력을 인증 완료로 표시하지
                않습니다. 고객 공개 동의를 거부해도 예약 수락 기능은 유지됩니다.
            </p>
        </main>
    );
}
