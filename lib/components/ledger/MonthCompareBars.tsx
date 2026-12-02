/**
 * 세 달 비교 세로 막대(S06 v2, 홈 손익 칸과 같은 모양). 고른 달만 파랑, 지난 두 달은 회색.
 * 막대 위에 짧은 금액, 아래에 달 이름. 지난 두 달 막대를 누르면 그 달로 간다. 모르는 값은 얇은 회색 줄.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { Type } from '../../../constants/designTokens';
import { formatCompactWon, formatWon } from '../../calendar/monthGrid';
import type { MonthBar } from '../../ledger/spendMonth';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';

export const COMPARE_TRACK = 92;
const MIN_FILL = 3;
const SKELETON_RATIOS = [0.6, 0.8, 0.7];

export function MonthCompareBars({ bars, onSelect }: { bars: readonly MonthBar[]; onSelect: (month: string) => void }) {
  const max = Math.max(1, ...bars.map(bar => bar.value ?? 0));
  return <View style={s.row} accessibilityRole="list" accessibilityLabel="세 달 비교">
    {bars.map(bar => {
      const label = `${bar.label} ${bar.value === null ? '모름' : formatWon(bar.value)}${bar.selected ? '' : ', 이 달 보기'}`;
      return <Pressable key={bar.month} onPress={() => onSelect(bar.month)} disabled={bar.selected}
        accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: bar.selected }} style={s.bar}>
        <NumericText style={[s.value, bar.selected && s.valueOn]} numberOfLines={1}>{bar.value === null ? '' : formatCompactWon(bar.value)}</NumericText>
        <View style={s.track}>
          {bar.value === null ? <View style={s.unknown} />
            : <View style={[s.fill, { height: Math.max(MIN_FILL, bar.value / max * COMPARE_TRACK) }, bar.selected && s.fillOn]} />}
        </View>
        <Text style={[s.label, bar.selected && s.labelOn]}>{bar.label}</Text>
      </Pressable>;
    })}
  </View>;
}

export function MonthCompareBarsSkeleton() {
  return <SkeletonGroup label="세 달 비교 불러오는 중" style={s.row}>
    {SKELETON_RATIOS.map((ratio, index) => <View key={index} style={s.bar}>
      <View style={s.valueSpace} />
      <View style={s.track}><Skeleton height={COMPARE_TRACK * ratio} radius={6} /></View>
      <View style={s.labelSpace} />
    </View>)}
  </SkeletonGroup>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 18, marginTop: 16, paddingHorizontal: 12 },
  bar: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'stretch', gap: 4 },
  value: { height: 16, fontSize: Type.xs, fontWeight: '500', textAlign: 'center', color: Colors.gray500 },
  valueOn: { fontWeight: '600', color: Colors.black },
  valueSpace: { height: 16 },
  track: { height: COMPARE_TRACK, justifyContent: 'flex-end', alignItems: 'center' },
  fill: { width: '100%', maxWidth: 44, backgroundColor: Colors.gray200, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  fillOn: { backgroundColor: Colors.action },
  unknown: { width: '100%', maxWidth: 44, height: 4, borderRadius: 2, backgroundColor: Colors.gray100 },
  label: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 18, textAlign: 'center', color: Colors.gray500 },
  labelOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  labelSpace: { height: 18 },
});
