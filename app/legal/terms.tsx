import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Spacing } from '../../constants/designTokens';
import { AppBar } from '../../lib/components/ui';

/** 본문은 공개 웹 docs/terms.html과 같은 글이다. 한쪽만 고치지 않는다. */
export interface LegalItem { type: 'li' | 'p'; label?: string; text: string }
export interface LegalSection { title: string; items: LegalItem[] }

export const DATES = "공지일 [YYYY년 MM월 DD일 — 사용자 확인] · 시행일 [공지일 + 7일 — 사용자·전문가 확인]";
export const NOTICE = "1.2 개정 안내: 매장 사업주와 운영자 사이의 개인정보 처리위탁 조항(제6조)과 매장 게시판 이용 규칙(제5조의2)을 새로 두고, 서비스 내용(제4조), 이용자의 의무(제5조), 급여·세금 계산 결과의 성격(제8조)을 고쳤습니다.";
export const INTRO = "";

export const SECTIONS: LegalSection[] = [
  {
    title: "제1조 (목적)",
    items: [
      { type: "p", text: "이 약관은 Rattle 운영자(이하 \"운영자\")가 제공하는 매장 손익관리 서비스(이하 \"서비스\")의 이용과 관련하여 운영자와 이용자 간의 권리, 의무 및 책임사항을 정함을 목적으로 합니다." },
    ],
  },
  {
    title: "제2조 (정의)",
    items: [
      { type: "p", text: "\"이용자\"란 이 약관에 따라 운영자가 제공하는 서비스를 이용하는 매장 운영자 및 소속 직원을 말합니다. \"매장\"이란 이용자가 서비스 내에 등록한 사업장 단위를 말합니다. \"매장 사업주\"란 매장의 현재 소유자를, \"구성원\"이란 매장의 승인을 받아 참여한 점장·직원·파트타이머를 말합니다." },
    ],
  },
  {
    title: "제3조 (약관의 효력 및 변경)",
    items: [
      { type: "p", text: "운영자는 이 약관의 내용을 이용자가 쉽게 알 수 있도록 서비스 초기 화면에 게시합니다. 운영자는 관련 법령을 위반하지 않는 범위에서 이 약관을 변경할 수 있으며, 변경된 약관은 적용일자 및 변경사유를 명시하여 최소 7일 전 서비스 내 공지합니다. 이용자에게 불리한 변경은 30일 전에 공지합니다. [전문가 확인 필요]" },
    ],
  },
  {
    title: "제4조 (서비스의 제공)",
    items: [
      { type: "p", text: "운영자는 매출·매입·비용·인건비·재고·레시피, 근무표, QR 출퇴근, 급여 계산, 체크리스트 등 매장 운영에 필요한 정보를 기록·집계·조회할 수 있는 기능을 제공합니다. 운영자는 시스템 점검, 설비 장애 등 부득이한 사유가 있는 경우 서비스 제공을 일시적으로 중단할 수 있습니다." },
    ],
  },
  {
    title: "제5조 (이용자의 의무)",
    items: [
      { type: "p", text: "이용자는 서비스에 등록하는 정보(매출·매입·직원 정보 등)의 정확성에 대한 책임을 집니다. 이용자는 타인의 계정을 도용하거나 서비스를 부정한 목적으로 이용해서는 안 됩니다." },
      { type: "p", text: "이용자는 다른 사람의 휴대폰이나 계정으로 출퇴근을 기록해서는 안 됩니다. 메모와 증빙에는 주민등록번호 등 업무에 필요하지 않은 개인정보를 넣지 않습니다." },
    ],
  },
  {
    title: "제5조의2 (매장 게시판)",
    items: [
      { type: "p", text: "매장 게시판의 글·댓글·사진은 그 매장의 사업주와 현재 구성원만 볼 수 있으며, 신고된 글·댓글은 신고를 처리하기 위해 운영자도 확인합니다. [공개 전 필요: 앱 신고 기능 배포] 이용자는 게시판에 다른 사람을 향한 욕설·비방·차별·괴롭힘, 음란하거나 폭력적인 내용, 다른 사람의 개인정보(주민등록번호·계좌번호·연락처 등)나 권리를 침해하는 내용, 광고·홍보, 법령을 위반하는 내용을 올려서는 안 됩니다." },
      { type: "p", text: "매장 사업주와 점장은 이 조항이나 매장 운영 방침에 맞지 않는 글·댓글을 숨길 수 있습니다. 글쓴이가 매장을 떠났거나 탈퇴한 글·댓글은 매장 사업주가 지울 수 있습니다." },
      { type: "p", text: "이용자는 게시판의 글·댓글을 앱에서 신고할 수 있습니다. 신고하면 매장 사업주·점장과 운영자가 내용을 확인합니다. 운영자는 이 조항을 어긴 글·댓글을 숨기거나 지울 수 있고, 같은 이용자가 반복해서 어기면 그 이용자의 게시판 이용을 제한할 수 있습니다. [공개 전 필요: 앱 신고 기능 배포]" },
      { type: "p", text: "앱으로 신고하기 어렵거나 게시판 이용에 관해 문의할 때는 rattle.support@gmail.com 으로 알려 주세요." },
    ],
  },
  {
    title: "제6조 (매장 정보와 개인정보 처리위탁)",
    items: [
      { type: "p", text: "매장 사업주가 서비스에 입력하거나 구성원이 매장에 제출한 직원·일용근로자 등의 개인정보에 관해 매장 사업주는 개인정보처리자, 운영자는 수탁자의 지위에 있습니다." },
      { type: "p", text: "운영자는 매장 사업주의 서비스 이용 목적 범위에서만 해당 정보를 처리하며, 개인정보처리방침에 적은 안전성 확보 조치를 적용합니다. 운영자는 개인정보처리방침에 적은 수탁자 외에 매장 사업주의 동의 없이 재위탁하지 않습니다." },
      { type: "p", text: "매장 사업주는 직원 정보를 입력하거나 열람 설정으로 공유하기 전에 해당 직원에게 처리 사실을 알리고 필요한 동의를 받아야 합니다." },
      { type: "p", text: "위탁 관계가 끝나면 운영자는 매장 사업주의 요청에 따라 정보를 반환하거나 파기합니다. [전문가 확인 필요: 개인정보 보호법 제26조 위탁 문서 요건을 약관으로 갖출 수 있는지]" },
    ],
  },
  {
    title: "제7조 (계약 해지)",
    items: [
      { type: "p", text: "이용자는 언제든지 서비스 내 회원 탈퇴 기능을 통해 이용계약을 해지할 수 있습니다. 회원이 탈퇴하면 개인 계정 정보를 파기하고 매장 구성원 연결을 해제합니다. 매장 공용 업무 기록(거래·증빙·직원·급여·출퇴근·게시판 글·댓글)은 사업주의 매장 관리를 위해 해당 매장에 남습니다. 개별 기록의 삭제를 원하면 rattle.support@gmail.com 으로 요청해 주세요. 운영자가 요청을 접수하고 해당 사업주와 협의하여 처리합니다. 개인정보의 보관과 파기는 개인정보처리방침을 따릅니다." },
    ],
  },
  {
    title: "제8조 (책임의 제한)",
    items: [
      { type: "p", text: "운영자는 천재지변, 통신 장애 등 운영자의 귀책사유가 없는 사유로 서비스를 제공할 수 없는 경우 책임을 지지 않습니다. 서비스에 기록된 정보를 바탕으로 한 이용자의 경영 판단에 대해서는 운영자가 책임을 지지 않습니다." },
      { type: "p", text: "급여·4대보험·소득세 등 서비스가 보여 주는 계산 결과는 입력한 조건과 서비스가 적용한 요율로 계산한 예상값입니다. 실제 지급·신고 금액은 매장 사업주가 확인해야 합니다. [전문가 확인 필요]" },
    ],
  },
  {
    title: "제9조 (문의처)",
    items: [
      { type: "p", text: "약관에 대한 문의는 rattle.support@gmail.com 으로 접수받습니다." },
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

/** 앱 내 이용약관 화면 */
export default function TermsScreen() {
  return (
    <SafeAreaView style={styles.container}>
      <AppBar title="이용약관" onBack={() => router.back()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.updatedAt}>{DATES}</Text>
        <Text style={styles.notice}>{NOTICE}</Text>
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
