/* S27 막대 칸: 기간 이름·항목, 일·주·월, 큰 금액, 비교 한 줄, 고른 항목 한 줄 막대(점선 없음). 홈 손익 칸(S04)을 키운 모양. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';
import type { Comparison } from '../home/profit/profitPeriods';
import {
  barRatios, missingText, PERIOD_LABELS, PL_LABELS, shortAmount, wonText,
  type PlBar, type PlMetric, type PlPeriod, type PlValue,
} from './plModel';

const BAR_TRACK = 120;
const NONE_BOX = 36;
const SKELETON_HEIGHTS = [0.55, 0.75, 0.66, 0.48, 0.7, 0.8];
const PERIODS: readonly PlPeriod[] = ['day', 'week', 'month'];

interface Props {
  metric: PlMetric;
  period: PlPeriod;
  monthOnly: boolean;
  onPeriod: (period: PlPeriod) => void;
  title: string;
  value: PlValue | null;
  share: number | null;
  comparison: Comparison | null;
  comparisonLabel: string | null;
  comparisonLoading: boolean;
  comparisonHidden: boolean;
  /** 막대가 하나도 없을 때(일별 자료 실패·권한 없음 등) 안내 */
  emptyText: string;
  bars: readonly PlBar[];
  selected: number;
  onSelectBar: (index: number) => void;
  loading: boolean;
}

export function PlHeroCard(props: Props) {
  const { metric, period, monthOnly, onPeriod, title, value, share, loading, bars, selected, onSelectBar } = props;
  return <View style={styles.card} testID="pl-hero">
    <View style={styles.top}>
      <Text style={styles.title} numberOfLines={2}>{title} {PL_LABELS[metric]}{share != null ? ` · 매출의 ${share}%` : ''}</Text>
      <View style={styles.segment} accessibilityRole="tablist" accessibilityLabel="기간 단위">
        {PERIODS.map(item => {
          const on = (monthOnly ? 'month' : period) === item;
          const disabled = monthOnly && item !== 'month';
          return <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: on, disabled }} disabled={disabled}
            accessibilityLabel={disabled ? `${PERIOD_LABELS[item]}, ${PL_LABELS[metric]}은 월로만 봐요` : PERIOD_LABELS[item]}
            hitSlop={{ top: 8, bottom: 8 }} onPress={() => onPeriod(item)} style={[styles.segmentItem, on && styles.segmentOn]}>
            <Text style={[styles.segmentText, on && styles.segmentTextOn, disabled && styles.segmentDisabled]}>{PERIOD_LABELS[item]}</Text>
          </Pressable>;
        })}
      </View>
    </View>
    {!loading && !value ? <Text style={styles.empty} testID="pl-hero-empty">{props.emptyText}</Text>
      : loading || !value ? <><Skeleton width="58%" height={30} style={styles.gapTop} /><Skeleton width="46%" height={14} style={styles.gapCompare} /></>
      : value.amount == null ? <Text style={styles.missing} accessibilityLiveRegion="polite">{missingText(value)}</Text>
      : <>
        <NumericText style={styles.amount} accessibilityLiveRegion="polite">
          {metric === 'profit' && value.amount > 0 ? '+' : value.amount < 0 ? '−' : ''}{Math.abs(Math.round(value.amount)).toLocaleString('ko-KR')}<Text style={styles.won}>원</Text>
        </NumericText>
        <ComparisonLine {...props} />
      </>}
    {loading && !bars.length ? <BarsSkeleton count={period === 'day' ? 7 : period === 'week' ? 5 : 6} />
      : <View style={styles.bars} accessibilityRole="list" accessibilityLabel={`${PL_LABELS[metric]} 기간별 막대`}>
        {bars.map((bar, index) => <BarItem key={bar.key} bar={bar} on={index === selected} metric={metric}
          ratio={barRatios(bars.map(item => item.value.amount))[index]} onPress={() => onSelectBar(index)} />)}
      </View>}
    {monthOnly && <Text style={styles.hint}>{PL_LABELS[metric]}은 달 단위로 계산해서 월로만 봐요</Text>}
  </View>;
}

function ComparisonLine({ value, comparison, comparisonLabel, comparisonLoading, comparisonHidden }: Props) {
  if (!value || value.amount == null || comparisonHidden) return null;
  if (comparisonLoading && comparisonLabel) return <Skeleton width="46%" height={14} style={styles.gapCompare} />;
  if (!comparison || !comparisonLabel) return <Text style={[styles.caption, styles.gapCompare]}>{comparisonLabel ? '비교할 자료가 없어요' : '비교할 앞 기간이 없어요'}</Text>;
  const up = comparison.delta >= 0;
  return <View style={[styles.compare, styles.gapCompare]}>
    <NumericText style={[styles.delta, comparison.favorable ? styles.good : styles.bad]}>
      {up ? '+' : '−'}{Math.abs(Math.round(comparison.delta)).toLocaleString('ko-KR')}원</NumericText>
    <Text style={styles.caption}>{comparisonLabel}</Text>
  </View>;
}

function BarItem({ bar, on, metric, ratio, onPress }: { bar: PlBar; on: boolean; metric: PlMetric; ratio: number | null; onPress: () => void }) {
  const amount = bar.value.amount;
  const color = metric === 'profit' ? (amount != null && amount < 0 ? Colors.negative : Colors.positive) : (amount != null && amount < 0 ? Colors.negative : Colors.action);
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={styles.bar}
    accessibilityLabel={`${bar.name} ${PL_LABELS[metric]} ${wonText(bar.value)}`}>
    <NumericText style={styles.value} numberOfLines={1}>{on ? shortAmount(amount) : ''}</NumericText>
    <View style={styles.track}>
      {bar.value.missing === 'norev' ? <View style={styles.noneBox} />
        : ratio == null ? <View style={styles.unknown} />
        : <View style={[styles.fill, { height: BAR_TRACK * ratio, backgroundColor: on ? color : Colors.gray200 }]} />}
    </View>
    <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>{bar.label}</Text>
  </Pressable>;
}

function BarsSkeleton({ count }: { count: number }) {
  return <SkeletonGroup label="막대를 불러오는 중이에요" style={styles.bars}>
    {Array.from({ length: count }, (_, index) => <View key={index} style={styles.bar}>
      <View style={styles.valueSpace} />
      <View style={styles.track}><Skeleton height={BAR_TRACK * SKELETON_HEIGHTS[index % SKELETON_HEIGHTS.length]} radius={6} /></View>
      <View style={styles.valueSpace} />
    </View>)}
  </SkeletonGroup>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 16 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, paddingTop: 6, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 20, color: Colors.gray500 },
  segment: { flexDirection: 'row', gap: 2, padding: 3, borderRadius: 999, backgroundColor: Colors.gray100 },
  segmentItem: { minHeight: 30, minWidth: 40, paddingHorizontal: 10, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: Colors.white },
  segmentText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray600 },
  segmentTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  segmentDisabled: { color: Colors.gray300 },
  amount: { marginTop: 4, fontSize: 30, fontWeight: '600', lineHeight: 38, letterSpacing: -0.8, color: Colors.black },
  won: { fontFamily: Fonts.wantedMedium, fontSize: Type.lg },
  missing: { marginTop: 6, fontFamily: Fonts.wantedSemiBold, fontSize: 24, lineHeight: 34, color: Colors.gray500 },
  compare: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  delta: { fontSize: Type.sm, fontWeight: '600' },
  good: { color: Colors.positive }, bad: { color: Colors.negative },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  gapTop: { marginTop: 8 }, gapCompare: { marginTop: 6 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 16 },
  bar: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'stretch', gap: 4 },
  value: { height: 16, fontSize: Type.xs, fontWeight: '600', textAlign: 'center', color: Colors.black },
  valueSpace: { height: 16 },
  track: { height: BAR_TRACK, justifyContent: 'flex-end' },
  fill: { borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  unknown: { height: 4, borderRadius: 2, backgroundColor: Colors.gray100 },
  noneBox: { height: NONE_BOX, borderRadius: 6, borderWidth: 1.5, borderColor: Colors.gray200 },
  label: { fontFamily: Fonts.wantedRegular, fontSize: 12, lineHeight: 16, textAlign: 'center', color: Colors.gray500 },
  labelOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  empty: { marginTop: 8, fontFamily: Fonts.wantedMedium, fontSize: Type.md, lineHeight: 24, color: Colors.gray500 },
  hint: { marginTop: 10, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
});
