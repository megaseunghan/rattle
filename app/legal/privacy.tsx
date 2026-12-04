import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Spacing } from '../../constants/designTokens';
import { AppBar } from '../../lib/components/ui';

/** 본문은 공개 웹 docs/privacy-policy.html과 같은 글이다. 한쪽만 고치지 않는다. */
export interface LegalItem { type: 'li' | 'p'; label?: string; text: string }
export interface LegalSection { title: string; items: LegalItem[] }

export const DATES = "공지일 [YYYY년 MM월 DD일 — 사용자 확인] · 시행일 [공지일 + 7일 — 사용자·전문가 확인]";
export const NOTICE = "1.2 개정 안내: 일용근로자 명부, 출퇴근 휴대폰 변경 승인, 개인정보 열람 기록, 합류 거절 시 신청 정보 삭제, 레시피 사진을 반영했습니다. 정보를 볼 수 있는 사람, 보유 기간, 처리 위탁과 국외 이전, 안전성 확보 조치, 개인정보 보호책임자를 새로 적었고, 토스플레이스에서 받는 정보를 위탁과 나눠 적었습니다.";
export const INTRO = "Rattle 운영자(이하 \"운영자\")는 「개인정보 보호법」에 따라 이용자의 개인정보를 보호하고 관련 고충을 신속하게 처리하기 위해 이 처리방침을 둡니다. 매장 사업주나 관리자가 직원·일용근로자 정보를 입력하면 그 정보의 처리자는 매장 사업주이고, 운영자는 사업주의 위탁을 받아 서비스를 제공하는 범위에서 처리합니다. [전문가 확인 필요: 처리자·수탁자 지위]";

export const SECTIONS: LegalSection[] = [
  {
    title: "1. 처리하는 개인정보 항목",
    items: [
      { type: "li", label: "계정 정보", text: "이메일 또는 카카오·Google·Apple 로그인 계정 식별자, 제공에 동의한 이메일·프로필 이름·프로필 사진 주소, 내 계정 화면에서 입력한 이름·휴대폰 번호" },
      { type: "li", label: "매장 정보", text: "매장명, 주소, 사업자등록번호·대표자 연락처(선택), 급여·세금 계산에 쓰는 매장 설정" },
      { type: "li", label: "토스플레이스에서 받는 정보", text: "토스 POS에서 Rattle을 연결하면 토스플레이스가 보내는 가맹점 정보(가맹점명, 대표자명, 연락처, 주소, 사업자등록번호)와, 연결된 매장의 매출·주문 내역" },
      { type: "li", label: "매장 참여·직원 합류 신청", text: "신청자 이름, 휴대폰 번호, 이메일, 고용 형태, 계약 형태(근로자·프리랜서), 시급 또는 월급, 비과세 금액, 주 근무시간과 주휴수당 포함 여부, 입사일, 은행명, 계좌번호" },
      { type: "li", label: "직원 정보", text: "이름, 연락처, 고용 형태, 계약 형태, 입사일, 급여 조건과 변경 이력, 부양가족 수, 수습 여부·기간·지급 비율, 은행명, 계좌번호" },
      { type: "li", label: "일용근로자 정보(앱 계정이 없는 사람)", text: "매장 사업주·점장이 입력하는 이름, 연락처, 은행명, 계좌번호, 기본 일당, 근무일·일당·추가 수당, 소득세·고용보험 계산값, 지급 기록, 메모" },
      { type: "li", label: "근무·급여", text: "근무표와 근무 변경 신청, 날짜별 근무 시간, 급여·공제 계산 결과와 작성·수정·확인·정산 이력" },
      { type: "li", label: "QR 출퇴근", text: "직원과 매장 식별정보, 출근·퇴근 구분과 시각, 근무일, 입력 방식, 정정 요청·사유·처리 이력" },
      { type: "li", label: "출퇴근 휴대폰과 매장폰", text: "서비스가 만든 기기 등록 번호와 QR 인증용 비밀값, 기기 이름, 등록·승인·해제 시각과 처리한 관리자, 매장폰의 마지막 사용 시각. 휴대폰 자체의 고유번호(IMEI·일련번호·광고 식별자)는 수집하지 않습니다." },
      { type: "li", label: "매장 업무 기록", text: "매출·매입(품목별 또는 금액별)·비용, 재고·레시피와 레시피 완성 사진, 체크리스트 확인 기록(확인한 사람 이름), 앱 안 알림" },
      { type: "li", label: "거래 증빙", text: "매입·비용에 첨부한 사진 또는 PDF, 파일명·형식, 연결된 거래와 매장 정보. 파일 내용에 거래 상대방 등의 개인정보가 포함될 수 있습니다." },
      { type: "li", label: "개인정보 열람 기록", text: "계좌번호 전체 보기, 급여·근무 파일 내려받기, 직원 연락처 화면 열람이 있을 때 열람한 사람·역할·시각·매장·대상(식별 번호와 개수). 계좌번호·연락처 값 자체는 기록하지 않습니다." },
      { type: "li", label: "문의", text: "문의 이메일 주소, 문의 내용과 첨부한 화면" },
      { type: "li", label: "자동으로 생성되는 정보", text: "앱 업데이트를 확인할 때 앱 설치 식별자와 IP 주소, 서버 접속·오류 기록 [확인 필요: 공급업체가 보관하는 범위]" },
      { type: "p", text: "주민등록번호·외국인등록번호와 위치정보(GPS·Wi-Fi·기지국)는 수집하지 않습니다. QR 출퇴근은 매장폰 카메라로 직원 휴대폰의 QR을 읽는 방식입니다. 메모 칸에도 주민등록번호를 적지 마세요. [확인 필요: 예전 버전의 위치 기반 출퇴근 기록(위도·경도·매장과의 거리)을 운영 서버로 옮기지 않거나 지우는지]" },
      { type: "p", text: "카메라는 증빙·레시피 사진 촬영과 QR 읽기에만 씁니다. 사진이나 파일은 기기의 선택 화면에서 이용자가 고른 항목만 첨부합니다. 첨부 전 업무에 필요하지 않은 개인정보는 가려 주세요." },
    ],
  },
  {
    title: "2. 정보의 이용 목적",
    items: [
      { type: "li", text: "회원 식별, 로그인, 매장 참여 신청·승인과 권한 관리" },
      { type: "li", text: "근무표 관리, 등록된 휴대폰의 출퇴근 확인과 정정 처리, 휴대폰 변경 승인(다른 사람의 대리 출퇴근 방지)" },
      { type: "li", text: "근무시간과 급여·공제 계산, 일용근로자 근무·지급 관리" },
      { type: "li", text: "매출·매입·비용과 증빙 대조, 재고·레시피 관리, 매장 손익 집계" },
      { type: "li", text: "POS를 연결한 매장의 Toss Place 가맹점 연결과 매출 조회" },
      { type: "li", text: "개인정보 열람·내려받기 확인과 사고 대응" },
      { type: "li", text: "앱 업데이트 제공, 서비스 개선과 오류 대응" },
    ],
  },
  {
    title: "3. 정보를 볼 수 있는 사람",
    items: [
      { type: "li", text: "직원의 연락처·급여 조건·근무·출퇴근 원자료는 매장 사업주·점장과 본인이 봅니다." },
      { type: "li", text: "계좌번호는 끝 4자리만 보이고, 전체 번호는 매장 사업주와 본인만 볼 수 있습니다. 일용근로자 정보는 매장 사업주·점장만 보며, 전체 계좌번호는 사업주만 볼 수 있습니다." },
      { type: "li", text: "근무표(이름, 정규직·파트타이머 구분, 근무 시간)는 같은 매장 구성원에게 보입니다." },
      { type: "li", text: "매장 사업주가 열람 설정에서 손익 공유를 켜면, 고른 대상(직원만, 또는 직원과 파트타이머)이 손익과 함께 매출·매입·비용 기록과 증빙을 볼 수 있습니다. 근태·급여 공유를 켜면 다른 직원의 출퇴근 시각·처리 상태, 세전 급여·시급이 보입니다. 계좌번호와 공제 내역은 공유하지 않습니다." },
      { type: "li", text: "파트타이머에게는 매입 품목의 단가·금액과 매입 증빙 사진을 보여 주지 않습니다." },
      { type: "li", text: "개인정보 열람 기록은 매장 사업주만 조회할 수 있습니다. 앱에서 보는 화면이 생기기 전에는 rattle.support@gmail.com 으로 요청해 주세요." },
    ],
  },
  {
    title: "4. 정보의 보유 기간과 파기",
    items: [
      { type: "li", label: "회원 계정", text: "탈퇴할 때까지 보관합니다. 탈퇴하면 개인 계정 정보와 출퇴근 휴대폰 등록을 파기하고 매장 구성원 연결을 해제합니다. 외부 로그인 연결 해제가 지연되면 처리에 필요한 식별자를 완료할 때까지 보관합니다." },
      { type: "li", label: "매장 공용 업무 기록", text: "거래·증빙·직원·급여·출퇴근 기록은 사업주의 매장 관리를 위해 회원이 탈퇴해도 해당 매장에 남습니다." },
      { type: "li", label: "거절된 합류 신청", text: "매장이 합류 신청을 거절하면 신청자의 이름·휴대폰 번호·이메일·계좌번호·급여 조건을 바로 삭제합니다. 같은 계정의 재신청을 막기 위해 거절 사실(신청 계정, 매장, 거절한 사람과 시각)만 남깁니다." },
      { type: "li", label: "급여·근무·출퇴근 기록", text: "작성일로부터 최대 5년 보관한 뒤 파기합니다. 그 전에 매장 사업주가 기록을 지우거나 매장을 삭제하면 그때 파기합니다. 법령에 따른 임금대장 등의 보존 의무는 매장 사업주에게 있습니다. [임시 기준 — 노무·세무 전문가 확인 필요]" },
      { type: "li", label: "퇴사한 직원·일용근로자의 연락처·계좌번호", text: "퇴사하거나 마지막으로 근무한 날부터 3년이 지나면 삭제합니다. [임시 기준 — 전문가 확인 필요]" },
      { type: "li", label: "앱 안 알림", text: "만든 날부터 1년이 지나면 삭제합니다. [임시 기준]" },
      { type: "li", label: "개인정보 열람 기록", text: "[보유 기간 확인 필요 — 검토 의견 2년] 동안 보관합니다. 사고 확인을 위해 매장이 삭제되거나 열람한 사람이 탈퇴해도 이 기간에는 남습니다." },
      { type: "li", label: "매장 삭제", text: "업무 자료와 다른 구성원이 없는 빈 매장은 즉시 삭제됩니다. 그 밖의 매장은 삭제 신청 후 7일 안에 소유자가 복구할 수 있습니다. 유예기간 안에 복구하지 않은 매장은 증빙 원본과 미리보기 파일을 파기 대상으로 예약하고, 파일 삭제를 확인한 뒤 매장 기록을 파기합니다. [공개 전 구현 필요: 레시피 사진 파일은 아직 매장 파기 대상에 들어 있지 않습니다]" },
      { type: "li", label: "토스플레이스에서 받은 가맹점 정보", text: "Rattle 매장과 연결되면 가맹점 식별번호만 남깁니다. 연결되지 않은 가맹점 정보는 [보유 기간 정해야 함 — 공개 전 기간과 삭제 장치 필요] 동안 보관한 뒤 파기합니다." },
      { type: "li", label: "기기 안 임시 저장", text: "매입 등록 중 임시 저장한 내용은 서버에 보내지 않고 기기 안에 매장마다 최대 5건 보관합니다. 30일이 지나면 정리하고, 로그아웃하면 삭제합니다." },
      { type: "p", text: "[자동 삭제 준비 중: 급여·근무·출퇴근, 퇴사자 연락처·계좌번호, 알림, 열람 기록, 연결되지 않은 토스 가맹점 정보를 기간이 지나면 지우는 장치는 아직 없습니다 — 공개 전 구현하거나 문장을 고쳐야 합니다]" },
      { type: "p", text: "보유 기간이 끝나거나 처리 목적을 달성한 개인정보는 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 삭제합니다. 관계 법령에 따라 보존할 필요가 있으면 다른 정보와 분리해 그 기간 동안 보관합니다." },
      { type: "p", text: "개별 기록의 열람·정정·삭제는 rattle.support@gmail.com 으로 요청할 수 있습니다. 운영자가 요청을 접수하고 해당 매장 사업주와 협의하여 처리합니다." },
    ],
  },
  {
    title: "5. 처리 위탁과 국외 이전",
    items: [
      { type: "li", label: "Supabase Inc.", text: "회원 인증, 데이터베이스, 증빙·레시피 사진 비공개 저장, 서버 기능 운영. 데이터베이스는 대한민국(서울) 리전에 보관합니다. 기술 지원과 운영 기록 처리 과정에서 국외(미국 등)에서 처리될 수 있습니다. [확인 필요: 국외 처리 범위·연락처]" },
      { type: "li", label: "650 Industries, Inc.(Expo, 미국)", text: "앱 업데이트 배포. 앱이 업데이트를 확인할 때 앱 설치 식별자와 IP 주소가 네트워크로 전송되며, 보관 기간은 Expo의 정책을 따릅니다. [확인 필요]" },
      { type: "li", label: "Kakao·Google·Apple", text: "소셜 로그인 인증. Google은 문의 이메일 수신(Gmail)도 처리합니다." },
      { type: "p", text: "국외 이전을 원하지 않으면 회원 탈퇴를 요청할 수 있습니다. 이 경우 서비스를 이용할 수 없습니다. 각 서비스의 개인정보 처리 조건은 해당 회사의 개인정보처리방침에서도 확인할 수 있습니다. [전문가 확인 필요: 국외 이전 고지 항목]" },
      { type: "p", text: "운영자는 이용자의 동의나 법령상 근거 없이 위 목적을 벗어나 개인정보를 제3자에게 제공하지 않습니다." },
    ],
  },
  {
    title: "6. 이용자의 권리",
    items: [
      { type: "li", text: "더보기 맨 아래 '회원 탈퇴'에서 계정 삭제를 요청할 수 있습니다. 아직 매장이 없거나 참여 승인을 기다리는 중이면 매장 선택 화면의 '회원 탈퇴'를 이용해 주세요." },
      { type: "li", text: "매장 소유자는 먼저 더보기 → 매장 관리 → 멤버 관리에서 소유권을 넘기거나, 매장 정보에서 매장을 삭제해야 합니다. 매장을 삭제했다면 7일 복구 기간이 끝나 완전히 삭제된 뒤에 탈퇴할 수 있습니다. Apple 로그인 계정은 본인 확인을 위한 재인증이 필요할 수 있습니다." },
      { type: "li", text: "본인의 이름·휴대폰 번호는 더보기 → 내 계정에서 고칠 수 있습니다. 급여 조건·계좌번호 등 직원 정보는 매장 관리자가 고치며, 본인 계좌번호 전체 확인도 매장 사업주나 문의 이메일로 요청할 수 있습니다." },
      { type: "li", text: "열람·정정·삭제·처리정지는 rattle.support@gmail.com 으로 요청할 수 있습니다. 매장이 입력한 직원 정보는 해당 매장 사업주에게 먼저 요청할 수 있고, 운영자는 사업주와 협의해 처리합니다. 앱을 이용하기 어려우면 같은 이메일로 삭제를 요청할 수 있으며, 본인 확인 후 처리합니다." },
      { type: "li", text: "서비스는 만 14세 미만 아동을 대상으로 하지 않으며, 만 14세 미만의 개인정보를 알고 수집하지 않습니다." },
    ],
  },
  {
    title: "7. 안전성 확보 조치",
    items: [
      { type: "li", text: "계좌번호를 암호화해 저장하고, 전체 번호는 권한을 확인한 뒤에만 보여 줍니다." },
      { type: "li", text: "매장과 역할에 따라 볼 수 있는 자료를 데이터베이스에서 나눠 막습니다." },
      { type: "li", text: "앱과 서버는 암호화된 연결(HTTPS)로만 주고받습니다." },
      { type: "li", text: "증빙과 레시피 사진은 비공개 저장소에 두고, 열람 권한을 확인한 뒤 짧은 시간만 유효한 링크(증빙 5분, 레시피 사진 1시간)로 보여 줍니다." },
      { type: "li", text: "로그인 정보와 출퇴근 휴대폰 비밀값은 휴대폰의 안전 저장소에 보관합니다." },
      { type: "li", text: "계좌번호 전체 보기, 급여·근무 파일 내려받기, 직원 연락처 열람을 기록합니다." },
      { type: "p", text: "[전문가 확인 필요: 내부 관리계획, 접속기록 점검 주기 등 필요한 조치 범위]" },
    ],
  },
  {
    title: "8. 기기에 저장하는 정보",
    items: [
      { type: "p", text: "앱은 쿠키를 쓰지 않습니다. 로그인 유지, 마지막으로 고른 매장, 출퇴근 휴대폰 등록 값, 매장폰 등록 값, 매입 임시 저장, 매장 만들기 중 임시 저장(매장명·주소, 완료하면 정리)을 기기에 저장합니다. 앱을 지우면 함께 지워지지만, iPhone 안전 저장소(키체인)의 값은 기기 설정에 따라 남을 수 있습니다. [확인 필요]" },
    ],
  },
  {
    title: "9. 개인정보 보호책임자와 문의",
    items: [
      { type: "li", label: "개인정보 보호책임자", text: "[성명 — 사용자 확인] (Rattle 운영자)" },
      { type: "li", label: "이메일", text: "rattle.support@gmail.com" },
      { type: "p", text: "비밀번호·인증번호·주민등록번호·전체 계좌번호는 이메일로 보내지 마세요." },
    ],
  },
  {
    title: "10. 권익침해 구제",
    items: [
      { type: "p", text: "개인정보분쟁조정위원회(1833-6972), 개인정보침해신고센터(118), 대검찰청(1301), 경찰청(182)에 분쟁 해결이나 상담을 신청할 수 있습니다. [연락처 최신 여부 확인 필요]" },
    ],
  },
  {
    title: "11. 처리방침의 변경",
    items: [
      { type: "p", text: "이 처리방침을 바꾸면 시행 7일 전에, 이용자에게 중요한 변경은 30일 전에 앱과 이 페이지에 알립니다. [전문가 확인 필요]" },
    ],
  },
];

function Section({ title, items }: LegalSection) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {items.map((item, index) => (
        <Text key={index} style={styles.sectionBody}>
          {item.type === 'li' ? '• ' : ''}
          {item.label ? <Text style={styles.itemLabel}>{item.label}: </Text> : null}
          {item.text}
        </Text>
      ))}
    </View>
  );
}

/** 앱 내 개인정보처리방침 화면 */
export default function PrivacyPolicyScreen() {
  return (
    <SafeAreaView style={styles.container}>
      <AppBar title="개인정보처리방침" onBack={() => router.back()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.updatedAt}>{DATES}</Text>
        <Text style={styles.notice}>{NOTICE}</Text>
        <Text style={styles.sectionBody}>{INTRO}</Text>
        {SECTIONS.map(section => <Section key={section.title} {...section} />)}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.gray50 },
  scroll: { padding: Spacing.screenX, paddingBottom: 40, gap: 20 },
  updatedAt: { fontSize: 12, fontWeight: '500', color: Colors.gray400 },
  notice: { fontSize: 13, fontWeight: '500', color: Colors.gray600, lineHeight: 20 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: Colors.black },
  sectionBody: { fontSize: 13, fontWeight: '400', color: Colors.gray600, lineHeight: 20 },
  itemLabel: { fontWeight: '600', color: Colors.gray800 },
});
