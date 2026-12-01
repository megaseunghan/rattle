/**
 * 직원 급여 요약 카드(시안 WORK A안 · S05 직원 본인 A안): 오늘까지 세전 + 월말 예상, 정규직은 n/말일 막대,
 * '12월 예상 명세 보기' → 아래 시트(공제 '예상' 펼침 + 올해 받은 급여). 알 수 없는 금액은 0원으로 보이지 않는다.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { WorkSheet } from '../WorkSheet';
import { durationText, PayEstimate, won } from '../../../work/payEstimate';
import { useMyPayslipEstimate } from '../../../hooks/useMyWork';
import { deductionMode } from '../../../payroll';
import type { Employee } from '../../../../types';

export interface PayCardProps {
  employee: Employee;
  month: string;
  estimate: PayEstimate | null;
  loading: boolean;
  /** 급여 자료를 불러오지 못했거나 급여 정보가 없어 계산할 수 없다 */
  unavailable: 'error' | 'no_wage' | 'changed' | null;
  onRetry: () => void;
}

export function PayCard({ employee, month, estimate, loading, unavailable, onRetry }: PayCardProps) {
  const [open, setOpen] = useState(false);
  const monthNumber = Number(month.slice(5));
  return <View style={s.card} testID="my-work-pay">
    <View style={s.head}>
      <Text style={s.title} accessibilityRole="header">{monthNumber}월 내 급여</Text>
      <Text style={s.caption}>세전 · 예상</Text>
    </View>
    {loading ? <SkeletonGroup label="급여 불러오는 중" style={s.skeleton}>
      <Skeleton width={60} height={13} /><Skeleton width="56%" height={34} /><Skeleton width="80%" height={13} />
    </SkeletonGroup> : unavailable ? <View style={s.failure}>
      <Text style={s.muted}>{unavailable === 'error' ? '급여를 불러오지 못했어요' : unavailable === 'changed' ? '이번 달 중간에 급여가 바뀌어서 예상 금액을 보여드리기 어려워요. 급여 명세에서 확인해 주세요' : '급여 정보가 아직 없어요. 사장님에게 확인해 주세요'}</Text>
      {unavailable === 'error' && <Pressable accessibilityRole="button" onPress={onRetry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>}
    </View> : estimate && <>
      <Text style={s.caption}>오늘까지</Text>
      <View style={s.amountRow}>
        <NumericText style={s.amount}>{estimate.toDateGross.toLocaleString('ko-KR')}</NumericText>
        <Text style={s.unit}>원</Text>
      </View>
      {estimate.kind === 'part_time' ? <Text style={s.detail} lineBreakStrategyIOS="hangul-word">
        {estimate.toDateMinutes > 0 ? `근무 ${durationText(estimate.toDateMinutes)}${estimate.hourlyWage != null ? ` × 시급 ${won(estimate.hourlyWage)}` : ''}`
          : `아직 이번 달 근무가 없어요${estimate.hourlyWage != null ? ` · 시급 ${won(estimate.hourlyWage)}` : ''}`}
        {estimate.monthEndGross != null ? <> · 남은 근무까지 하면 약 <Text style={s.strong}>{won(estimate.monthEndGross)}</Text></> : ' · 월말 예상은 시급이 등록되면 보여요'}
      </Text> : <>
        <View style={s.track} accessibilityLabel={`${estimate.totalDays}일 중 ${estimate.elapsedDays}일`}>
          <View style={[s.fill, { width: `${Math.round(estimate.elapsedDays / estimate.totalDays * 100)}%` }]} />
        </View>
        <Text style={s.detail}>{estimate.elapsedDays}/{estimate.totalDays}일 · 이번 달 월급 <Text style={s.strong}>{won(estimate.monthEndGross)}</Text></Text>
      </>}
    </>}
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={({ pressed }) => [s.linkRow, pressed && s.pressed]}>
      <Text style={s.linkTitle}>{monthNumber}월 예상 명세 보기</Text>
      <Text style={s.caption}>공제 포함</Text>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray500} />
    </Pressable>
    <PayslipSheet open={open} onClose={() => setOpen(false)} employee={employee} month={month} monthEndGross={estimate?.monthEndGross ?? null} />
  </View>;
}

type DeductionKey = 'national_pension' | 'health_insurance' | 'long_term_care' | 'employment_insurance' | 'income_tax' | 'local_income_tax' | 'withholding_tax';
const DEDUCTION_LABELS: [DeductionKey, string][] = [
  ['national_pension', '국민연금'], ['health_insurance', '건강보험'], ['long_term_care', '장기요양보험'],
  ['employment_insurance', '고용보험'], ['income_tax', '소득세'], ['local_income_tax', '지방소득세'], ['withholding_tax', '3.3% 원천징수'],
];

function PayslipSheet({ open, onClose, employee, month, monthEndGross }: { open: boolean; onClose: () => void; employee: Employee; month: string; monthEndGross: number | null }) {
  const [expanded, setExpanded] = useState(true);
  const { estimate, settled } = useMyPayslipEstimate(employee, month, monthEndGross, open);
  const monthNumber = Number(month.slice(5));
  const year = month.slice(0, 4);
  const row = estimate.data;
  const deductions = row ? DEDUCTION_LABELS.map(([key, label]) => ({ label, value: Number(row[key] ?? 0) })).filter(item => item.value > 0) : [];
  const deductionTotal = deductions.reduce((sum, item) => sum + item.value, 0);
  const needsHours = deductionMode(employee) === 'needs_hours';
  const settledRows = settled.data ?? [];
  const settledGross = settledRows.reduce((sum, item) => sum + Number(item.gross), 0);
  const settledNet = settledRows.reduce((sum, item) => sum + Number(item.net_pay), 0);
  return <WorkSheet visible={open} title={`${monthNumber}월 예상 명세 · 월말까지`} onClose={onClose}>
    {monthEndGross == null ? <Text style={s.muted}>월말 예상 금액을 계산할 수 없어 명세를 만들지 않았어요</Text>
      : estimate.isPending ? <SkeletonGroup label="예상 명세 불러오는 중" style={s.skeleton}><Skeleton width="100%" height={18} /><Skeleton width="100%" height={18} /><Skeleton width="60%" height={26} /></SkeletonGroup>
      : estimate.isError || !row ? <View style={s.failure}>
        <Text style={s.muted}>예상 명세를 계산하지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={() => { void estimate.refetch(); }} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View> : <View>
        <View style={s.sheetRow}><Text style={s.sheetLabel}>세전 합계(예상)</Text><NumericText style={s.sheetValue}>{won(row.gross)}</NumericText></View>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={s.sheetRow}>
          <Text style={s.sheetLabel}>공제 합계(예상)</Text>
          <NumericText style={[s.sheetValue, needsHours && s.unknownValue]}>{needsHours ? '확인 필요' : deductionTotal ? `−${won(deductionTotal)}` : '0원'}</NumericText>
          {deductions.length > 0 && <AppIcon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray500} />}
        </Pressable>
        {expanded && deductions.map(item => <View key={item.label} style={s.subRow}>
          <Text style={s.subLabel}>{item.label}</Text><NumericText style={s.subValue}>−{won(item.value)}</NumericText>
        </View>)}
        {needsHours && <Text style={s.note}>주 근무시간이 정해지면 공제를 계산해요</Text>}
        <View style={[s.sheetRow, s.totalRow]}><Text style={s.totalLabel}>예상 실수령액</Text><NumericText style={[s.totalValue, needsHours && s.unknownValue]}>{needsHours ? '확인 필요' : won(row.net_pay)}</NumericText></View>
        <Text style={s.note}>세금·보험은 예상 금액이에요. 확정 금액은 급여 마감 뒤 사장님께 확인해 주세요.</Text>
      </View>}
    <View style={s.divider} />
    <View style={s.head}><Text style={s.title}>{year}년 받은 급여</Text><Text style={s.caption}>세전</Text></View>
    {settled.isPending ? <SkeletonGroup label="받은 급여 불러오는 중" style={s.skeleton}><Skeleton width="50%" height={30} /><Skeleton width="100%" height={40} /></SkeletonGroup>
      : settled.isError ? <View style={s.failure}>
        <Text style={s.muted}>받은 급여를 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={() => { void settled.refetch(); }} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View> : !settledRows.length ? <Text style={s.muted}>올해 정산한 명세가 아직 없어요</Text> : <View>
        <View style={s.amountRow}><NumericText style={s.amount}>{settledGross.toLocaleString('ko-KR')}</NumericText><Text style={s.unit}>원</Text></View>
        <Text style={s.detail}>명세 {settledRows.length}개월 합계 · 실수령 {won(settledNet)}</Text>
        {settledRows.map(item => <Pressable key={item.id} accessibilityRole="button" onPress={() => { onClose(); router.push({ pathname: '/mypage/payslip', params: { month: item.year_month } }); }} style={s.monthRow}>
          <View style={s.flex}><NumericText style={s.monthTitle}>{Number(item.year_month.slice(5))}월</NumericText><NumericText style={s.sub}>실수령 {won(Number(item.net_pay))}</NumericText></View>
          <NumericText style={s.monthValue}>{won(Number(item.gross))}</NumericText>
          <AppIcon name="chevron-forward" size={18} color={Colors.gray500} />
        </Pressable>)}
      </View>}
  </WorkSheet>;
}

const s = StyleSheet.create({
  unknownValue: { fontSize: Type.md, fontWeight: '600', color: Colors.gray500 },
  card: { ...CardStyle, padding: 20, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  skeleton: { gap: 10, paddingVertical: 6 },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  amount: { fontSize: 32, fontWeight: '700', lineHeight: 40, color: Colors.black },
  unit: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  detail: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500 },
  strong: { fontFamily: Fonts.wantedBold, color: Colors.gray700 },
  track: { height: 8, borderRadius: 4, backgroundColor: Colors.gray100, overflow: 'hidden', marginVertical: 4 },
  fill: { height: 8, borderRadius: 4, backgroundColor: Colors.action },
  failure: { paddingVertical: 8, gap: 2 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, paddingVertical: 8 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.action },
  linkRow: { marginTop: 10, minHeight: 56, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder, flexDirection: 'row', alignItems: 'center', gap: 8 },
  linkTitle: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  pressed: { opacity: 0.7 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  sheetLabel: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  sheetValue: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
  subRow: { flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingLeft: 12 },
  subLabel: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  subValue: { fontSize: Type.base, fontWeight: '600', color: Colors.gray700 },
  totalRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder, marginTop: 6, minHeight: 60 },
  totalLabel: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  totalValue: { fontSize: 24, fontWeight: '700', color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500, marginTop: 4 },
  divider: { height: 10, backgroundColor: Colors.homeCanvas, marginVertical: 18, marginHorizontal: -20 },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  flex: { flex: 1 },
  monthTitle: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
  sub: { fontSize: Type.sm, color: Colors.gray500, marginTop: 2 },
  monthValue: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
});
