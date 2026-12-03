/**
 * S16 내 급여명세 본문(시안 WP-v1, 확정 2026-12-03). 내 근무 탭 '예상 명세' 시트와 같은 줄 구성:
 * 맨 위 실수령액 카드 → 받는 돈 → 빼는 돈(0원 줄은 숨김) → 회색 안내.
 * 저장된 명세 값만 보여 주고, 빠진 값은 현재 조건이나 0원으로 채우지 않는다('확인 필요').
 */
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import type { Payroll } from '../../../../types';
import { NumericText } from '../../ui/NumericText';
import { Chip, InfoNote } from '../../payroll/payrollUi';
import { durationText } from '../../../work/payEstimate';

type DeductionKey = 'national_pension' | 'health_insurance' | 'long_term_care' | 'employment_insurance' | 'income_tax' | 'local_income_tax' | 'withholding_tax';
/** 원천징수는 세율을 추정하지 않으려고 '3.3%'를 붙이지 않는다(과거 명세 보존). */
const DEDUCTIONS: [DeductionKey, string][] = [
  ['national_pension', '국민연금'], ['health_insurance', '건강보험'], ['long_term_care', '장기요양보험'],
  ['employment_insurance', '고용보험'], ['income_tax', '소득세'], ['local_income_tax', '지방소득세'], ['withholding_tax', '원천징수'],
];

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;

function Line({ label, value, sub = false, total = false }: { label: string; value: string | null; sub?: boolean; total?: boolean }) {
  return <View style={[s.line, sub && s.subLine, total && s.totalLine]}>
    <Text style={[s.lineLabel, sub && s.subLabel, total && s.totalLabel]}>{label}</Text>
    {value == null
      ? <Text style={s.unknown}>확인 필요</Text>
      : <NumericText style={[s.lineValue, sub && s.subValue, total && s.totalValue]}>{value}</NumericText>}
  </View>;
}

export function PayslipView({ payroll, month }: { payroll: Payroll; month: number }) {
  const deductions = DEDUCTIONS.map(([key, label]) => ({ key, label, value: Number(payroll[key] ?? 0) })).filter(item => item.value !== 0);
  const deductionTotal = payroll.gross - payroll.net_pay;
  const settled = payroll.is_settled;
  const suffix = settled ? '' : '(예상)';
  return <View style={s.root}>
    <View style={s.card}>
      <View style={s.heroTop}>
        <Text style={s.heroLabel}>{month}월 {settled ? '실수령액' : '예상 실수령액'}</Text>
        <Chip label={settled ? '정산 끝' : '정산 전'} tone={settled ? 'green' : 'blue'} />
      </View>
      <NumericText style={s.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{won(payroll.net_pay)}</NumericText>
      <Text style={s.heroCaption}>세전 <NumericText style={s.heroNum}>{won(payroll.gross)}</NumericText>에서 <NumericText style={s.heroNum}>{won(deductionTotal)}</NumericText>을 뺐어요</Text>
    </View>

    <Text style={s.section} accessibilityRole="header">받는 돈</Text>
    <View style={s.listCard}>
      <Line label={`세전 합계${suffix}`} value={won(payroll.gross)} />
      {payroll.worked_minutes != null && <Line sub label="근무" value={durationText(Number(payroll.worked_minutes))} />}
      {payroll.applied_hourly_wage != null && <Line sub label="시급" value={won(Number(payroll.applied_hourly_wage))} />}
      {/* 저장된 과세 기준이 0원이면(3.3% 원천징수·세전 0원 명세) 의미 없는 '0원' 줄을 보이지 않는다. 값이 빠진 명세만 '확인 필요'. */}
      {(payroll.taxable_base == null || Number(payroll.taxable_base) > 0) && <Line sub label="세금 계산 기준" value={payroll.taxable_base == null ? null : won(payroll.taxable_base)} />}
    </View>

    <Text style={s.section} accessibilityRole="header">빼는 돈</Text>
    <View style={s.listCard}>
      {deductions.length === 0 && <Text style={s.none}>빼는 돈이 없어요</Text>}
      {deductions.map(item => <Line key={item.key} sub label={item.label} value={`−${won(item.value)}`} />)}
      <Line total label={`빼는 돈 합계${suffix}`} value={deductionTotal === 0 ? '0원' : `−${won(deductionTotal)}`} />
    </View>

    <InfoNote>{settled
      ? '사장님이 정산한 금액이에요. 궁금한 점은 사장님께 물어봐 주세요.'
      : '세금·보험은 예상 금액이에요. 확정 금액은 급여 마감 뒤 사장님께 확인해 주세요.'}</InfoNote>
  </View>;
}

const s = StyleSheet.create({
  root: { gap: 12 },
  card: { ...CardStyle, padding: 20 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroLabel: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray600 },
  amount: { fontFamily: Fonts.geistBold, fontSize: 32, color: Colors.black, marginTop: 6, letterSpacing: -0.5 },
  heroCaption: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginTop: 4 },
  heroNum: { fontFamily: Fonts.geistMedium, color: Colors.gray600 },
  section: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray600, paddingHorizontal: 4, marginTop: 4 },
  listCard: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  subLine: { minHeight: 36 },
  totalLine: { minHeight: 60, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline, marginTop: 4 },
  lineLabel: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray700 },
  subLabel: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  totalLabel: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  lineValue: { fontFamily: Fonts.geistSemiBold, fontSize: Type.md, color: Colors.black },
  subValue: { fontFamily: Fonts.geistMedium, fontSize: Type.base, color: Colors.gray700 },
  totalValue: { fontFamily: Fonts.geistBold, fontSize: Type.xl },
  unknown: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  none: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, paddingVertical: 10 },
});
