/* S27 아래 '월별' 목록(12-02 이름 확정): 고른 해의 달을 최근부터 4개 + 'n개 더 보기', 고른 항목 금액, 누르면 그 달로. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { PlCardHeader } from './PlBreakdownCard';
import { monthValue, PL_LABELS, wonText, type PlMetric, type PlMonthRow } from './plModel';

const FIRST_ROWS = 4;

interface Props {
  year: number;
  rows: readonly PlMonthRow[];
  metric: PlMetric;
  selectedMonth: number;
  onPick: (month: number) => void;
}

export function PlMonthListCard({ year, rows, metric, selectedMonth, onPick }: Props) {
  const [more, setMore] = useState(false);
  const ordered = [...rows].sort((a, b) => b.month - a.month);
  const shown = more ? ordered : ordered.slice(0, FIRST_ROWS);
  const hidden = ordered.length - shown.length;
  return <View style={styles.card} testID="pl-months">
    <PlCardHeader title="월별" side={`${year}년`} />
    {shown.map((row, index) => {
      const value = monthValue(row.data, metric);
      const on = row.month === selectedMonth;
      const faded = !more && hidden > 0 && index === shown.length - 1;
      return <Pressable key={row.month} onPress={() => onPick(row.month)} accessibilityRole="button" accessibilityState={{ selected: on }}
        accessibilityLabel={`${row.month}월 ${PL_LABELS[metric]} ${wonText(value)}, 이 달 보기`}
        style={({ pressed }) => [styles.row, on && styles.rowOn, faded && styles.faded, pressed && styles.pressed]}>
        <NumericText style={[styles.month, on && styles.monthOn]}>{row.month}월</NumericText>
        <NumericText style={[styles.amount, value.amount == null && styles.missing, value.amount != null && value.amount < 0 && styles.negative]}>{wonText(value)}</NumericText>
      </Pressable>;
    })}
    {hidden > 0 && <Pressable onPress={() => setMore(true)} accessibilityRole="button" style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
      <Text style={styles.moreText}>{hidden}개 더 보기</Text>
      <AppIcon name="chevron-down" size={16} color={Colors.gray600} accessible={false} />
    </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 10 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 14 },
  rowOn: { backgroundColor: Colors.bg },
  faded: { opacity: 0.5 },
  month: { fontSize: Type.md, fontWeight: '500', color: Colors.gray800 },
  monthOn: { fontWeight: '700', color: Colors.action },
  amount: { fontSize: Type.md, fontWeight: '600', color: Colors.black },
  missing: { color: Colors.gray500 },
  negative: { color: Colors.negative },
  more: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  moreText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray600 },
  pressed: { opacity: 0.65 },
});
