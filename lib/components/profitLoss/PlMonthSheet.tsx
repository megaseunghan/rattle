/* S27 '달 바꾸기' 시트: 연도 ‹ ›, 달마다 매출·이익(매출 기록 없음·확인 필요 구분). 누르면 그 달로 바꾸고 닫는다. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { useProfitLossYear } from '../../hooks/useProfitLossYear';
import { getErrorMessage } from '../../utils/error';
import { ErrorMessage } from '../ErrorMessage';
import { SkeletonRows } from '../skeleton';
import { NumericText } from '../ui/NumericText';
import { TitledSheet } from '../ui/TitledSheet';
import { monthValue, wonText } from './plModel';

interface Props {
  visible: boolean;
  onClose: () => void;
  /** 지금 고른 달(YYYY-MM) */
  selected: string;
  currentMonth: string;
  minYear: number;
  onPick: (month: string) => void;
}

export function PlMonthSheet({ visible, onClose, selected, currentMonth, minYear, onPick }: Props) {
  const currentYear = Number(currentMonth.slice(0, 4));
  const [year, setYear] = useState(Number(selected.slice(0, 4)));
  useEffect(() => { if (visible) setYear(Number(selected.slice(0, 4))); }, [visible, selected]);
  const data = useProfitLossYear(year, visible, currentYear);
  const rows = [...(data.rows ?? [])].sort((a, b) => b.month - a.month);
  return <TitledSheet visible={visible} title="달 바꾸기" onClose={onClose}>
    <View style={styles.yearRow}>
      <Pressable onPress={() => setYear(value => value - 1)} disabled={year <= minYear} accessibilityRole="button"
        accessibilityLabel="이전 연도" accessibilityState={{ disabled: year <= minYear }} style={styles.arrow}>
        <AppIcon name="chevron-back" size={20} color={year <= minYear ? Colors.gray300 : Colors.gray700} />
      </Pressable>
      <NumericText style={styles.year} accessibilityRole="header">{year}년</NumericText>
      <Pressable onPress={() => setYear(value => value + 1)} disabled={year >= currentYear} accessibilityRole="button"
        accessibilityLabel="다음 연도" accessibilityState={{ disabled: year >= currentYear }} style={styles.arrow}>
        <AppIcon name="chevron-forward" size={20} color={year >= currentYear ? Colors.gray300 : Colors.gray700} />
      </Pressable>
    </View>
    {data.loading && <SkeletonRows count={6} avatar={false} label="달별 손익 불러오는 중" />}
    {!data.loading && data.error && <ErrorMessage message={getErrorMessage(data.error, '달별 손익을 불러오지 못했어요.')} onRetry={() => { void data.refetch(); }} />}
    {!data.loading && !data.error && rows.map(row => {
      const month = `${year}-${String(row.month).padStart(2, '0')}`;
      const on = month === selected;
      const revenue = monthValue(row.data, 'revenue'), profit = monthValue(row.data, 'profit');
      return <Pressable key={row.month} onPress={() => { onPick(month); onClose(); }} accessibilityRole="button" accessibilityState={{ selected: on }}
        accessibilityLabel={`${row.month}월 손익 보기, 매출 ${revenue.amount == null ? '기록 없음' : wonText(revenue)}, 이익 ${wonText(profit)}`}
        style={({ pressed }) => [styles.row, on && styles.rowOn, pressed && styles.pressed]}>
        <NumericText style={[styles.month, on && styles.monthOn]}>{row.month}월</NumericText>
        <View style={styles.values}>
          <View style={styles.valueRow}><Text style={styles.key}>매출</Text>
            <NumericText style={[styles.value, revenue.amount == null && styles.missing]}>{revenue.amount == null ? '기록 없음' : wonText(revenue)}</NumericText></View>
          <View style={styles.valueRow}><Text style={styles.key}>이익</Text>
            <NumericText style={[styles.value, profit.amount == null && styles.missing, profit.amount != null && profit.amount < 0 && styles.negative]}>{profit.missing === 'norev' ? '기록 없음' : wonText(profit)}</NumericText></View>
        </View>
      </Pressable>;
    })}
    {!data.loading && !data.error && data.rows && !rows.length && <Text style={styles.empty}>{year}년에는 기록이 없어요</Text>}
  </TitledSheet>;
}

const styles = StyleSheet.create({
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, marginBottom: 8 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  year: { fontSize: Type.lg, fontWeight: '700', color: Colors.black, minWidth: 72, textAlign: 'center' },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, borderRadius: 16 },
  rowOn: { backgroundColor: Colors.bg },
  month: { fontSize: Type.lg, fontWeight: '600', color: Colors.black },
  monthOn: { color: Colors.action },
  values: { alignItems: 'flex-end', gap: 2 },
  valueRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  key: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  value: { fontSize: Type.md, fontWeight: '600', color: Colors.black, minWidth: 110, textAlign: 'right' },
  missing: { color: Colors.gray500, fontWeight: '500' },
  negative: { color: Colors.negative },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', paddingVertical: 24 },
  pressed: { opacity: 0.65 },
});
