/**
 * S27 'n월 손익계산서' 시트: 지금 앱 항목 그대로(매출 → 매입 → 매출이익 → 인건비 → 비용 → 영업이익), '예상' 표시·사업주 부담 설명.
 * CSV 내려받기는 사용자 결정(12-02)으로 나중이라 두지 않는다.
 */
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import type { ProfitLossDetail } from '../../types/profitLossDetail';
import { NumericText } from '../ui/NumericText';
import { TitledSheet } from '../ui/TitledSheet';
import { employerOf, laborWithEmployer, monthValue, wonText } from './plModel';

interface Props { visible: boolean; onClose: () => void; month: string; periodName: string; data: ProfitLossDetail | undefined }

export function PlStatementSheet({ visible, onClose, month, periodName, data }: Props) {
  return <TitledSheet visible={visible} title={`${Number(month.slice(5, 7))}월 손익계산서`} onClose={onClose}>
    <Text style={styles.sub}>{periodName} · 인건비 일부와 카드 수수료는 예상 금액이에요</Text>
    {data ? <Statement data={data} /> : <Text style={styles.note}>이 달 손익을 아직 불러오지 못했어요.</Text>}
  </TitledSheet>;
}

function Statement({ data }: { data: ProfitLossDetail }) {
  const revenue = monthValue(data, 'revenue');
  const employer = employerOf(data);
  const cats = data.purchaseByCategory ?? {};
  const gross = revenue.amount == null ? revenue : { amount: data.grossProfit, missing: null };
  const missingStaff = data.missingWageEmployeeIds?.length ?? 0;
  return <View style={styles.body}>
    <Group label="1. 매출" value={wonText(revenue)}>
      {data.cardRevenue - data.manualRevenue.cardRevenue !== 0 && <Sub label="카드" value={wonText(data.cardRevenue - data.manualRevenue.cardRevenue)} />}
      {data.cashRevenue - data.manualRevenue.cashRevenue !== 0 && <Sub label="현금·계좌이체" value={wonText(data.cashRevenue - data.manualRevenue.cashRevenue)} />}
      {data.manualRevenue.total !== 0 && <Sub label="직접 입력" value={wonText(data.manualRevenue.total)} />}
    </Group>
    <Group label="2. 매입" value={wonText(data.purchaseCost)}>
      {Object.entries(cats).filter(([, amount]) => (amount ?? 0) !== 0).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
        .map(([category, amount]) => <Sub key={category} label={category} value={wonText(amount ?? 0)} />)}
      <View style={styles.total}><Text style={styles.totalLabel}>매출이익</Text><NumericText style={styles.totalValue}>{wonText(gross)}</NumericText></View>
    </Group>
    <Group label="3. 인건비" value={wonText(laborWithEmployer(data))}>
      {(data.regularGross ?? 0) > 0 && <>
        <Sub label={data.regularHeadcount ? `직원 ${data.regularHeadcount}명` : '직원'} value={wonText(data.regularGross)} />
        <Sub label="  그중 직원 공제(예상)" value={wonText(data.regularWithholding)} />
      </>}
      {data.partTimeGross > 0 && <>
        <Sub label={data.partTimeHeadcount ? `파트타이머 ${data.partTimeHeadcount}명` : '파트타이머'} value={wonText(data.partTimeGross)} />
        <Sub label="  그중 파트타이머 공제(예상)" value={wonText(data.partTimeWithholding)} />
      </>}
      {data.employerInsurance !== undefined && <Sub label="사업주 부담 4대보험 (예상)" value={wonText(employer)} />}
      {(data.dailyLaborGross ?? 0) > 0 && <Sub label="일용근로자" value={wonText(data.dailyLaborGross ?? 0)} />}
      <Text style={styles.note}>{employerNote(data, missingStaff)}</Text>
    </Group>
    <Group label="4. 비용" value={wonText(data.fixedExpense + data.variableExpense)}>
      {data.fixedExpense > 0 && <Sub label="고정비" value={wonText(data.fixedExpense)} />}
      {data.utilitiesExpense > 0 && <Sub label="공과금" value={wonText(data.utilitiesExpense)} />}
      {data.maintenanceExpense > 0 && <Sub label="시설보수" value={wonText(data.maintenanceExpense)} />}
      {data.marketingExpense > 0 && <Sub label="마케팅" value={wonText(data.marketingExpense)} />}
      {data.otherExpense > 0 && <Sub label="기타" value={wonText(data.otherExpense)} />}
      {data.cardFeeExpense > 0 && <Sub label="카드 수수료 (예상)" value={wonText(data.cardFeeExpense)} />}
    </Group>
    <View style={styles.result} accessible accessibilityLabel={`영업이익 ${wonText(monthValue(data, 'profit'))}`}>
      <Text style={styles.resultLabel}>5. 영업이익</Text>
      <NumericText style={[styles.resultValue, (data.operatingProfit ?? 0) < 0 && data.hasRevenueRecords && styles.negative]}>{wonText(monthValue(data, 'profit'))}</NumericText>
    </View>
  </View>;
}

function employerNote(data: ProfitLossDetail, missingStaff: number): string {
  if (data.laborCost == null) return `급여 명세나 적용 조건이 없는 직원이 ${missingStaff}명 있어요. 확인하기 전에는 합계와 이익을 보여 주지 않아요.`;
  if (data.employerInsurance === null) return '이 달 사업주 부담 요율을 아직 확인하지 못해 인건비 합계와 영업이익을 계산하지 않았어요.';
  const missing = data.employerInsuranceMissingSlips ? ` 급여 명세를 아직 쓰지 않은 직원 ${data.employerInsuranceMissingSlips}명은 빠졌어요.` : '';
  const accident = data.employerInsuranceIncludesAccident ? '' : ' 산재보험은 매장 업종을 고르면 들어가요.';
  return `사업주 부담 4대보험은 작성한 급여 명세와 일용 기록으로 낸 예상이에요.${missing}${accident}`;
}

function Group({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return <View style={styles.group}>
    <View style={styles.groupRow} accessible accessibilityLabel={`${label.slice(3)} ${value}`}>
      <Text style={styles.groupLabel}>{label}</Text><NumericText style={styles.groupValue}>{value}</NumericText>
    </View>
    {children}
  </View>;
}

function Sub({ label, value }: { label: string; value: string }) {
  return <View style={styles.subRow} accessible accessibilityLabel={`${label.trim()} ${value}`}>
    <Text style={styles.subLabel}>{label}</Text><NumericText style={styles.subValue}>{value}</NumericText>
  </View>;
}

const styles = StyleSheet.create({
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: Colors.hairline },
  body: { paddingBottom: 12 },
  group: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.hairline, gap: 6 },
  groupRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 32 },
  groupLabel: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  groupValue: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  subRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 30, paddingLeft: 12 },
  subLabel: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  subValue: { fontSize: Type.base, fontWeight: '500', color: Colors.gray700 },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, paddingHorizontal: 12, marginTop: 4, borderRadius: 12, backgroundColor: Colors.homeCanvas },
  totalLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.gray800 },
  totalValue: { fontSize: Type.md, fontWeight: '600', color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: 12, lineHeight: 18, color: Colors.gray500, paddingLeft: 12, paddingTop: 4 },
  result: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, paddingHorizontal: 12, marginTop: 12, borderRadius: 14, backgroundColor: Colors.homeCanvas },
  resultLabel: { fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  resultValue: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  negative: { color: Colors.negative },
});
